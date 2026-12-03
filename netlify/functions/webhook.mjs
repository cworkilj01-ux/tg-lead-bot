// Telegram webhook: https://ваш-домен/telegram/webhook
// Лід = ПЕРШЕ натискання Start людиною. Повторний /start, повторна доставка вебхука
// і повторна відправка в Meta не створюють дублів.
// Також: сповіщення адмінам про нових лідів, пересилання повідомлень клієнтів і відповіді на них.
import {
  getJSON, setJSON, tg, sendLead, env, getCfg, saveCfg, device, app,
  notifyAdmins, userLink, sourceText, fmtTime, esc, store,
} from "../lib/lib.mjs";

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
  if (m?.chat?.type === "private" && m.from) {
    try { await onMessage(m); } catch (e) { console.error(e); }
  }
  return new Response("ok");
};

export const config = { path: "/telegram/webhook" };

const who = (f) => ({ id: f.id, username: f.username || "", name: [f.first_name, f.last_name].filter(Boolean).join(" ") });

async function onMessage(m) {
  const text = (m.text || "").trim();
  const cfg = await getCfg();
  const isAdm = cfg.admins.includes(m.chat.id);

  if (text.startsWith("/start")) {
    const payload = (text.split(/\s+/)[1] || "").slice(0, 64);
    // Реєстрація адміністратора: /start ADMIN_KEY
    if (env("ADMIN_KEY") && payload === env("ADMIN_KEY")) {
      if (!isAdm) { cfg.admins.push(m.chat.id); await saveCfg(cfg); }
      return tg("sendMessage", {
        chat_id: m.chat.id, parse_mode: "HTML",
        text: "✅ Ви адміністратор CRM.\n\nСюди приходитимуть нові ліди та повідомлення клієнтів.\n" +
              "Щоб відповісти клієнту — натисніть <b>«Відповісти»</b> на його повідомленні.\n\n/stats — статистика",
      });
    }
    return onStart(m, payload, isAdm);
  }

  if (isAdm) return onAdminMessage(m, text);
  return onClientMessage(m);
}

// ---------- Клієнт натиснув Start ----------
async function onStart(m, code, isAdm) {
  const user = who(m.from);
  const channel = env("CHANNEL_URL", "https://t.me/+0SrICBF64RIxZTIy");
  const manager = env("MANAGER_URL", "https://t.me/victor_oliynik");
  // Кнопки ведуть через ваш домен, щоб CRM бачила натискання (TRACK_BUTTONS=0 — вимкнути)
  const base = env("PUBLIC_BASE_URL").replace(/\/+$/, "");
  const track = base && env("TRACK_BUTTONS", "1") !== "0";
  const chLink = track ? `${base}/r/c/${m.from.id}` : channel;
  const mgLink = track ? `${base}/r/m/${m.from.id}` : manager;
  const buttons = [];
  if (channel) buttons.push([{ text: env("CHANNEL_BUTTON", "📢 Перейти в канал"), url: chLink }]);
  if (manager) buttons.push([{ text: env("MANAGER_BUTTON", "✍️ Написати менеджеру"), url: mgLink }]);
  await tg("sendMessage", {
    chat_id: m.chat.id,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    text: env("WELCOME_TEXT",
      "Вітаємо, {name}! 👋\n\n" +
      "Усе найважливіше ми публікуємо в нашому Telegram-каналі — вже <b>понад 7 000 підписників</b>:\n\n" +
      "⚖️ розбори реальних справ: ТЦК, відстрочка, ВЛК, виїзд, СЗЧ\n" +
      "✅ відгуки людей, яким ми вже допомогли\n" +
      "📌 пам’ятки: що робити, якщо затримали або прийшла повістка\n" +
      "🔔 зміни в законах — першими\n\n" +
      "👇 <b>Натисніть «Перейти в канал» і подайте заявку</b> — схвалюємо швидко.\n\n" +
      "Хочете розібрати свою ситуацію особисто? Натисніть <b>«Написати менеджеру»</b>.\n\n" +
      "🔒 Конфіденційно.")
      .replace(/\\n/g, "\n").replace("{name}", esc(m.from.first_name || "друже")),
    reply_markup: buttons.length ? { inline_keyboard: buttons } : undefined,
  });
  if (isAdm) {
    return tg("sendMessage", { chat_id: m.chat.id, text: "ℹ️ Ви адміністратор — ваш Start не рахується як лід. Тестуйте з іншого акаунта." });
  }

  // Лід — один раз на людину
  const key = "l/" + user.id;
  let lead = await getJSON(key);
  const isNew = !lead;
  if (isNew) {
    const click = /^[a-z0-9]{6,20}$/.test(code) ? await getJSON("c/" + code) : null;
    lead = {
      id: user.id, t: Date.now(), code: click ? code : "", user,
      status: "started", note: "", sent: false, tries: 0,
      direct: !click,
      g: click?.g || "", ad: click?.ad || "", adset: click?.adset || "", cmp: click?.cmp || "",
      device: click ? device(click.ua) : "", app: click ? app(click.ua) : "",
      clickT: click?.t || null,
    };
    // Якщо замість коду прийшов ID оголошення ({{ad.id}}) або група — збережемо як джерело
    if (!click && /^\d{6,25}$/.test(code)) lead.ad = code;
  }
  lead.user = user;
  if (!lead.sent) {
    const click = lead.code ? await getJSON("c/" + lead.code) : null;
    lead.tries += 1;
    lead.sent = await sendLead({ userId: user.id, click, time: lead.t });
  }
  await setJSON(key, lead);

  if (isNew) {
    await notifyAdmins(
      `🆕 <b>Новий лід</b> — натиснув «Почати»\n\n👤 ${userLink(user)}\n📣 ${esc(sourceText(lead))}\n` +
      (lead.clickT ? `🕒 Перехід: ${fmtTime(lead.clickT)} → Start: ${fmtTime(lead.t)}` : `🕒 ${fmtTime(lead.t)}`)
    );
  }
}

// ---------- Клієнт написав повідомлення ----------
async function onClientMessage(m) {
  const user = who(m.from);
  const key = "l/" + user.id;
  let lead = await getJSON(key);
  if (!lead) lead = { id: user.id, t: Date.now(), user, status: "started", note: "", sent: false, tries: 0, direct: true };
  const first = !lead.wT;
  if (!lead.wT) lead.wT = Date.now();
  if (lead.status === "started") lead.status = "wrote";
  lead.msgs = (lead.msgs || 0) + 1;
  lead.user = user;
  await setJSON(key, lead);

  const cfg = await getCfg();
  const header =
    `💬 <b>Повідомлення від клієнта</b>\n👤 ${userLink(user)}\n📣 ${esc(sourceText(lead))}\n\n` +
    (m.text ? esc(m.text) : "<i>(файл / фото нижче)</i>") +
    `\n\n<i>Щоб відповісти — натисніть «Відповісти» на цьому повідомленні.</i>`;
  await Promise.allSettled(cfg.admins.map(async (adminId) => {
    const h = await tg("sendMessage", { chat_id: adminId, text: header, parse_mode: "HTML", disable_web_page_preview: true });
    await setJSON(`f/${adminId}/${h.message_id}`, { userId: user.id });
    if (!m.text) {
      const c = await tg("copyMessage", { chat_id: adminId, from_chat_id: m.chat.id, message_id: m.message_id });
      await setJSON(`f/${adminId}/${c.message_id}`, { userId: user.id });
    }
  }));
  if (first) {
    await tg("sendMessage", { chat_id: m.chat.id, text: env("THANKS_TEXT",
      "Дякуємо! 🙏 Ваше повідомлення отримали.\n\nЩоб швидше отримати відповідь — напишіть нашому менеджеру: https://t.me/victor_oliynik\n\nА поки — підписуйтесь на наш канал, там розбори схожих ситуацій: https://t.me/+0SrICBF64RIxZTIy").replace(/\\n/g, "\n") });
  }
}

// ---------- Адмін: відповідь клієнту або команди ----------
async function onAdminMessage(m, text) {
  const reply = m.reply_to_message;
  if (reply) {
    const map = await getJSON(`f/${m.chat.id}/${reply.message_id}`);
    if (map?.userId) {
      try {
        await tg("copyMessage", { chat_id: map.userId, from_chat_id: m.chat.id, message_id: m.message_id });
        await tg("sendMessage", { chat_id: m.chat.id, text: "✅ Надіслано клієнту", reply_to_message_id: m.message_id });
      } catch (e) {
        await tg("sendMessage", { chat_id: m.chat.id, text: "⚠️ Не вдалося надіслати: " + e.message });
      }
      return;
    }
  }
  if (text === "/stats") return sendStats(m.chat.id);
  return tg("sendMessage", { chat_id: m.chat.id, text: "Щоб відповісти клієнту — натисніть «Відповісти» на його повідомленні.\n/stats — статистика" });
}

async function sendStats(chatId) {
  const { blobs } = await store().list({ prefix: "l/" });
  const leads = (await Promise.all(blobs.map((b) => getJSON(b.key)))).filter(Boolean);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Kiev" });
  const isToday = (ts) => ts && new Date(ts).toLocaleDateString("sv-SE", { timeZone: "Europe/Kiev" }) === today;
  const { blobs: v } = await store().list({ prefix: "v/" + today + "/" });
  const t = leads.filter((l) => isToday(l.t));
  const c = (a, f) => a.filter(f).length;
  return tg("sendMessage", {
    chat_id: chatId, parse_mode: "HTML",
    text: `📊 <b>Сьогодні</b>\nПереходів з реклами: ${v.length}\nЛідів (Start): ${t.length}\n` +
          `Написали: ${c(t, (l) => l.wT)} · Клієнтів: ${c(t, (l) => l.status === "client")}\n\n` +
          `📈 <b>Усього</b>\nЛідів: ${leads.length} · Написали: ${c(leads, (l) => l.wT)} · Клієнтів: ${c(leads, (l) => l.status === "client")}`,
  });
}
