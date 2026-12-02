// Telegram webhook: https://ваш-домен/telegram/webhook
// Лід = ПЕРШЕ натискання Start людиною. Повторний /start, повторна доставка вебхука
// і повторна відправка в Meta не створюють дублів.
import { getJSON, setJSON, tg, sendLead, env } from "../lib/lib.mjs";

export default async (req) => {
  if (req.headers.get("x-telegram-bot-api-secret-token") !== env("TELEGRAM_WEBHOOK_SECRET")) {
    return new Response("forbidden", { status: 403 });
  }
  let u = {};
  try { u = await req.json(); } catch {}

  // Повторна доставка того самого оновлення — ігноруємо
  if (u.update_id != null) {
    if (await getJSON("u/" + u.update_id)) return new Response("ok");
    await setJSON("u/" + u.update_id, 1);
  }

  const m = u.message;
  if (m?.chat?.type === "private" && typeof m.text === "string" && m.text.startsWith("/start")) {
    try { await onStart(m); } catch (e) { console.error(e); }
  }
  return new Response("ok");
};

async function onStart(m) {
  const userId = m.from.id;
  const code = (m.text.split(/\s+/)[1] || "").slice(0, 64);
  const click = /^[a-z0-9]{6,20}$/.test(code) ? await getJSON("c/" + code) : null;

  // Привітання (показуємо щоразу)
  const channel = env("CHANNEL_URL");
  const buttons = [];
  if (env("MANAGER_URL")) buttons.push([{ text: "✍️ Написати юристу", url: env("MANAGER_URL") }]);
  if (channel) buttons.push([{ text: "📢 Наш канал", url: channel }]);
  await tg("sendMessage", {
    chat_id: m.chat.id,
    text: env("WELCOME_TEXT",
      "Вітаємо! 👋\n\nМи — юристи з військового права: відстрочка, ВЛК, ТЦК, права військовослужбовців.\n\n" +
      "Опишіть коротко вашу ситуацію — юрист зв'яжеться з вами.\n\n🔒 Конфіденційно."),
    reply_markup: buttons.length ? { inline_keyboard: buttons } : undefined,
  });

  // Лід — лише один раз на людину
  const key = "l/" + userId;
  const lead = (await getJSON(key)) || { t: Date.now(), code, sent: false, tries: 0 };
  if (lead.sent) return;
  const clickForLead = lead.code === code ? click : (lead.code ? await getJSON("c/" + lead.code) : null);
  lead.tries += 1;
  lead.sent = await sendLead({ userId, click: clickForLead, time: lead.t });
  await setJSON(key, lead);
}

export const config = { path: "/telegram/webhook" };
