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
// Піксель і токен: спершу з команди /pixel у боті (зберігаються в сховищі), інакше — зі змінних Netlify
export async function metaCreds() {
  const c = (await getJSON("meta")) || {};
  return { pixel: c.pixel || env("META_PIXEL_ID"), token: c.token || env("META_CAPI_TOKEN"), fromBot: !!c.pixel };
}

export async function sendLead({ userId, click, time }) {
  return sendEvent({ name: "Lead", id: "lead_" + userId, userId, click, time });
}

// Вступ ліда в канал → окрема подія (за замовч. Subscribe / «Підписка»), щоб оптимізувати рекламу на підписників
export const JOIN_EVENT = () => env("JOIN_EVENT", "Subscribe");
export async function sendJoin({ userId, click, time }) {
  return sendEvent({ name: JOIN_EVENT(), id: "join_" + userId, userId, click, time });
}

export async function sendEvent({ name, id, userId, click, time, test = true }) {
  const { pixel, token } = await metaCreds();
  if (!pixel || !token) return false;
  const user_data = { external_id: [await sha256(String(userId))] };
  if (click?.fbc) user_data.fbc = click.fbc;          // лише якщо був справжній fbclid
  if (click?.ip) user_data.client_ip_address = click.ip;
  if (click?.ua) user_data.client_user_agent = click.ua;
  const event = {
    event_name: name,
    event_time: Math.floor(time / 1000),
    event_id: id,
    action_source: env("META_ACTION_SOURCE", "chat"), // дія відбулася в Telegram
    user_data,
  };
  if (event.action_source === "website" && click?.page) event.event_source_url = click.page;
  const body = { data: [event] };
  if (test && env("META_TEST_EVENT_CODE")) body.test_event_code = env("META_TEST_EVENT_CODE");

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

// ---------- CRM ----------
export const STATUSES = {
  started: "Лід (натиснув Start)",
  wrote: "Написав",
  client: "Клієнт",
  lost: "Втрачено",
};

export async function getCfg() { return (await getJSON("cfg")) || { admins: [] }; }
export async function saveCfg(c) { await setJSON("cfg", c); }

export function isAdminReq(req) {
  const k = new URL(req.url).searchParams.get("key") || req.headers.get("x-admin-key");
  return !!env("ADMIN_KEY") && k === env("ADMIN_KEY");
}

export function device(ua = "") {
  if (!ua) return "";
  if (/iPhone|iPad|iPod/i.test(ua)) return "iPhone";
  if (/Android/i.test(ua)) return "Android";
  return "Комп'ютер";
}
export function app(ua = "") {
  if (!ua) return "";
  if (/Instagram/i.test(ua)) return "Instagram";
  if (/FBAN|FBAV|FB_IAB|FBIOS|FB4A/i.test(ua)) return "Facebook";
  return "Браузер";
}
export const kyivDate = (ts = Date.now()) => new Date(ts).toLocaleDateString("sv-SE", { timeZone: "Europe/Kiev" });
export function fmtTime(ts) {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("uk-UA", { timeZone: "Europe/Kiev", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}
export function userLink(u) {
  const name = esc(u?.name || ("Клієнт id " + (u?.id || "?")));
  return u?.username ? `<a href="https://t.me/${esc(u.username)}">${name}</a> (@${esc(u.username)})` : `<a href="tg://user?id=${u?.id}">${name}</a>`;
}
export function sourceText(l) {
  if (l.direct) return "напряму в бота (без кліку з реклами)";
  const p = ["Facebook"];
  if (l.g) p.push("група " + l.g);
  if (l.cmp) p.push("кампанія «" + l.cmp + "»");
  if (l.ad) p.push("оголошення " + l.ad);
  if (l.device) p.push(l.device + " · " + l.app);
  return p.join(" · ");
}
export async function notifyAdmins(text) {
  const cfg = await getCfg();
  await Promise.allSettled(cfg.admins.map((id) =>
    tg("sendMessage", { chat_id: id, text, parse_mode: "HTML", disable_web_page_preview: true })));
}

// Надсилає адмінам «картку» ліда, на яку можна відповісти — відповідь піде ліду в бот
export async function sendLeadCard(lead, adminIds) {
  const cfg = await getCfg();
  const ids = adminIds || cfg.admins;
  const text =
    `✍️ <b>Лід</b> · ${fmtTime(lead.t)}\n\n👤 ${userLink(lead.user)}\n📣 ${esc(sourceText(lead))}` +
    (lead.aT ? `\n↩️ Ви вже писали: ${fmtTime(lead.aT)}` : "") +
    (lead.wT ? `\n💬 Клієнт писав: ${fmtTime(lead.wT)}` : "") +
    (lead.note ? `\n📝 ${esc(lead.note)}` : "") +
    `\n\n<i>Натисніть «Відповісти» на цьому повідомленні й напишіть текст — він піде клієнту в бот.</i>`;
  await Promise.allSettled(ids.map(async (adminId) => {
    const sent = await tg("sendMessage", { chat_id: adminId, text, parse_mode: "HTML", disable_web_page_preview: true });
    await setJSON(`f/${adminId}/${sent.message_id}`, { userId: lead.id });
  }));
}

// Усі ліди. Найперші ліди (до появи CRM) зберігались без імені та id — відновлюємо id з ключа.
export async function loadLeads() {
  const { blobs } = await store().list({ prefix: "l/" });
  const list = await Promise.all(blobs.map(async (b) => {
    const l = await getJSON(b.key);
    if (!l) return null;
    const uid = Number(b.key.slice(2));
    if (!l.id) l.id = uid;
    if (!l.user) l.user = { id: uid, username: "", name: "" };
    if (!l.status) l.status = "started";
    return l;
  }));
  return list.filter(Boolean);
}

// Ваше посилання в канал (CHANNEL_URL). Рахуються і схвалюються лише заявки за ним.
// Telegram приховує кінець чужого посилання («https://t.me/+0SrICBF64…»), тому порівнюємо початок.
export const channelUrl = () => env("CHANNEL_URL", "https://t.me/+0SrICBF64RIxZTIy");
export function isOurLink(link) {
  if (!link?.invite_link) return false;
  const norm = (u) => String(u).replace(/^https?:\/\//, "").replace(/^telegram\.me\//, "t.me/").replace(/(…|\.\.\.)$/, "");
  const got = norm(link.invite_link), ours = norm(channelUrl());
  return got.length >= 10 && ours.startsWith(got);
}

// Кнопки «Канал» і «Менеджер» (канал — першим, як головна дія)
export function channelButtons(chLink, mgLink) {
  const channel = chLink ?? env("CHANNEL_URL", "https://t.me/+0SrICBF64RIxZTIy");
  const manager = mgLink ?? env("MANAGER_URL", "https://t.me/victor_oliynik");
  const b = [];
  if (channel) b.push([{ text: env("CHANNEL_BUTTON", "📢 ПІДПИСАТИСЯ НА КАНАЛ"), url: channel }]);
  if (manager) b.push([{ text: env("MANAGER_BUTTON", "💬 Зв’язатись з менеджером"), url: manager }]);
  return b;
}
// Лід уже в каналі (подав заявку або вступив і не вийшов)
// Вступив у канал за вашим посиланням (навіть якщо потім вийшов) — так рахують і бот, і CRM
export const joined = (l) => !!((l.reqT || l.jT || l.chT) && l.viaBot !== false);
export const inChannel = (l) => !!((l.reqT || l.jT || l.chT) && !l.left);

// ---------- Нагадування «підпишіться на канал» тим, хто натиснув Start, але не вступив ----------
// Без розкладу (кредити Netlify): перевірка запускається попутно — при кожному оновленні від Telegram
// і при відкритті CRM, не частіше ніж раз на 2 хв. REMIND=0 — вимкнути; REMIND_AFTER_MIN — через скільки хвилин.
export async function addPending(id, t) {
  const p = (await getJSON("pend")) || [];
  if (!p.some((x) => x.id === id)) { p.push({ id, t }); await setJSON("pend", p); }
}
export async function remindPending() {
  if (env("REMIND", "1") !== "1") return;
  const now = Date.now();
  const last = (await getJSON("rem/last")) || 0;
  if (now - last < 120e3) return;
  await setJSON("rem/last", now);
  const cfg = await getCfg();
  if (!cfg.channel) return; // без бота в каналі не знаємо, хто вже підписався
  const after = (parseFloat(env("REMIND_AFTER_MIN", "30")) || 30) * 60e3;
  let p = (await getJSON("pend")) || [];
  const due = p.filter((x) => now - x.t >= after).slice(0, 20);
  if (!due.length) return;
  const text = env("REMIND_TEXT",
    "👋 Ви ще не підписалися на наш канал!\n\n📢 Там розцінки, як ми працюємо і відгуки клієнтів — підпишіться, щоб не загубити нас 👇")
    .replace(/\\n/g, "\n");
  for (const x of due) {
    const lead = await getJSON("l/" + x.id);
    if (lead && !inChannel(lead) && !lead.blocked && !lead.remindT && now - x.t < 3 * 864e5) {
      try {
        await tg("sendMessage", { chat_id: x.id, text, parse_mode: "HTML", reply_markup: { inline_keyboard: channelButtons() } });
        lead.remindT = now;
      } catch (e) {
        if (/blocked|deactivated|chat not found/i.test(e.message)) lead.blocked = true;
        else console.error("remind", x.id, e.message);
      }
      await setJSON("l/" + x.id, lead);
    }
  }
  const done = new Set(due.map((x) => x.id));
  p = ((await getJSON("pend")) || []).filter((x) => !done.has(x.id) && now - x.t < 3 * 864e5);
  await setJSON("pend", p);
}
