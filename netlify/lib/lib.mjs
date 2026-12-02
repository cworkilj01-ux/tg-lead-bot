// Спільні функції: сховище, Telegram API, Meta Conversions API
import { getStore } from "@netlify/blobs";

export const env = (k, d = "") => process.env[k] || d;

export function store() {
  return globalThis.__TEST_STORE || getStore({ name: "tglead", consistency: "strong" });
}
export const getJSON = (k) => store().get(k, { type: "json" });
export const setJSON = (k, v) => store().setJSON(k, v);

export async function tg(method, params = {}) {
  const r = await fetch(`https://api.telegram.org/bot${env("TELEGRAM_BOT_TOKEN")}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
  });
  const d = await r.json();
  if (!d.ok) throw new Error(`${method}: ${d.description}`);
  return d.result;
}

// Ім'я бота (кешуємо, щоб не питати Telegram щоразу)
export async function botUsername() {
  const cached = await getJSON("bot");
  if (cached?.username) return cached.username;
  const me = await tg("getMe");
  await setJSON("bot", { username: me.username, name: me.first_name || "" });
  return me.username;
}

export function randomCode(len = 10) {
  const a = "abcdefghijkmnpqrstuvwxyz23456789";
  return [...crypto.getRandomValues(new Uint8Array(len))].map((b) => a[b % a.length]).join("");
}

async function sha256(t) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// Відправляє Lead у Meta. event_id сталий (lead_<telegram id>) — Meta не рахує повтори як нові ліди.
export async function sendLead({ userId, click, time }) {
  const pixel = env("META_PIXEL_ID"), token = env("META_CAPI_TOKEN");
  if (!pixel || !token) return false;
  const user_data = { external_id: [await sha256(String(userId))] };
  if (click?.fbc) user_data.fbc = click.fbc;          // лише якщо був справжній fbclid
  if (click?.ip) user_data.client_ip_address = click.ip;
  if (click?.ua) user_data.client_user_agent = click.ua;
  const event = {
    event_name: "Lead",
    event_time: Math.floor(time / 1000),
    event_id: "lead_" + userId,
    action_source: env("META_ACTION_SOURCE", "chat"), // дія відбулася в Telegram
    user_data,
  };
  if (event.action_source === "website" && click?.page) event.event_source_url = click.page;
  const body = { data: [event] };
  if (env("META_TEST_EVENT_CODE")) body.test_event_code = env("META_TEST_EVENT_CODE");

  const url = `https://graph.facebook.com/${env("META_API_VERSION", "v25.0")}/${pixel}/events?access_token=${encodeURIComponent(token)}`;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (r.ok) return true;
      console.error("Meta CAPI", r.status, await r.text());
      if (r.status < 500 && r.status !== 429) return false;
    } catch (e) { console.error("Meta CAPI", e); }
    await new Promise((res) => setTimeout(res, 500 * (i + 1) ** 2));
  }
  return false;
}

export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
