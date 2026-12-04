// Telegram webhook: https://ваш-домен/telegram/webhook
// Лід = ПЕРШЕ натискання Start людиною. Повторний /start, повторна доставка вебхука
// і повторна відправка в Meta не створюють дублів.
// Також: сповіщення адмінам про нових лідів, пересилання повідомлень клієнтів і відповіді на них.
import {
  getJSON, setJSON, tg, sendLead, env, getCfg, saveCfg, device, app,
  notifyAdmins, userLink, sourceText, fmtTime, esc, store, sendLeadCard, loadLeads,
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
  try {
    if (m?.chat?.type === "private" && m.from) await onMessage(m);
    else if (u.chat_join_request) await onJoinRequest(u.chat_join_request);
    else if (u.chat_member) await onChatMember(u.chat_member);
    else if (u.my_chat_member) await onBotInChannel(u.my_chat_member);
  } catch (e) { console.error(e); }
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
  // Кнопки ведуть напряму в Telegram. Перехід у канал CRM бачить через заявку на вступ (бот — адмін каналу).
  const base = env("PUBLIC_BASE_URL").replace(/\/+$/, "");
  const track = base && env("TRACK_BUTTONS", "0") === "1"; // за замовчуванням — прямі посилання, все всередині Telegram
  const chLink = track ? `${base}/r/c/${m.from.id}` : channel;
  const mgLink = track ? `${base}/r/m/${m.from.id}` : manager;
  const buttons = [];
  if (channel) buttons.push([{ text: env("CHANNEL_BUTTON", "📢 Канал + відгуки"), url: chLink }]);
  if (manager) buttons.push([{ text: env("MANAGER_BUTTON", "💬 Зв’язатись з менеджером"), url: mgLink }]);
  await tg("sendMessage", {
    chat_id: m.chat.id,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    text: env("WELCOME_TEXT",
      "👋 <b>Вітаємо у нашому боті!</b>\n\n" +
      "Ми допомагаємо вирішувати різноманітні питання та супроводжуємо у складних ситуаціях.\n\n" +
      "🚨 <b>Потрібна термінова допомога?</b>\n\n" +
      "Якщо вас або ваших близьких затримали представники ТЦК — негайно зв’яжіться з нашим менеджером.\n\n" +
      "<b>Наші основні напрямки:</b>\n\n" +
      "▪️ Бронювання\n" +
      "▪️ Списання з військової служби на законних підставах\n" +
      "▪️ Оформлення документів для виїзду за кордон\n" +
      "▪️ Юридична допомога щодо зняття з розшуку\n" +
      "▪️ Встановлення групи інвалідності за наявності медичних підстав\n" +
      "▪️ Допомога з оформленням посвідчення водія\n" +
      "▪️ Та багато інших послуг\n\n" +
      "📩 Опишіть свою ситуацію менеджеру — ми розглянемо ваше питання та повідомимо, чим можемо допомогти.\n\n" +
      "<i>Ми цінуємо ваш час і конфіденційність!</i>")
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
    // Сповіщення адмінам. На нього можна натиснути «Відповісти» — і повідомлення піде ліду в бот.
    const text =
      `🆕 <b>Новий лід</b> — натиснув «Почати»\n\n👤 ${userLink(user)}\n📣 ${esc(sourceText(lead))}\n` +
      (lead.clickT ? `🕒 Перехід: ${fmtTime(lead.clickT)} → Start: ${fmtTime(lead.t)}` : `🕒 ${fmtTime(lead.t)}`) +
      `\n\n<i>Щоб написати клієнту першим — натисніть «Відповісти» на цьому повідомленні.</i>`;
    const cfg = await getCfg();
    await Promise.allSettled(cfg.admins.map(async (adminId) => {
      const sent = await tg("sendMessage", { chat_id: adminId, text, parse_mode: "HTML", disable_web_page_preview: true });
      await setJSON(`f/${adminId}/${sent.message_id}`, { userId: user.id });
    }));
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
        const lead = await getJSON("l/" + map.userId);
        if (lead) { if (!lead.aT) lead.aT = Date.now(); lead.aN = (lead.aN || 0) + 1; await setJSON("l/" + map.userId, lead); }
      } catch (e) {
        const blocked = /blocked|deactivated|chat not found/i.test(e.message);
        await tg("sendMessage", { chat_id: m.chat.id, text: blocked ? "⚠️ Клієнт заблокував бота або видалив акаунт — повідомлення не доставлено." : "⚠️ Не вдалося надіслати: " + e.message });
      }
      return;
    }
  }
  if (text === "/stats") return sendStats(m.chat.id);
  if (text.startsWith("/leads")) return sendLeadsList(m.chat.id, text);
  return tg("sendMessage", { chat_id: m.chat.id, text:
    "Щоб відповісти клієнту — натисніть «Відповісти» на його повідомленні або на картці ліда.\n\n" +
    "/leads — картки останніх 10 лідів, яким ви ще не писали\n/leads 30 — останні 30\n/leads all — усі останні 30, включно з тими, кому вже писали\n/stats — статистика" });
}

async function sendLeadsList(chatId, text) {
  const arg = (text.split(/\s+/)[1] || "").toLowerCase();
  const all = arg === "all";
  const n = Math.min(parseInt(arg, 10) || (all ? 30 : 10), 30);
  let leads = (await loadLeads()).sort((a, b) => (b.t || 0) - (a.t || 0));
  if (!all) leads = leads.filter((l) => !l.aT && l.status !== "client" && l.status !== "lost");
  leads = leads.slice(0, n).reverse();
  if (!leads.length) return tg("sendMessage", { chat_id: chatId, text: "Немає лідів, яким ви ще не писали. Спробуйте /leads all" });
  await tg("sendMessage", { chat_id: chatId, text: `Надсилаю ${leads.length} карток — відповідайте на потрібну:` });
  for (const l of leads) await sendLeadCard(l, [chatId]);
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

// ---------- Канал: заявка на вступ / вступ (бот має бути адміном каналу з правом «Запрошувати користувачів») ----------
async function onJoinRequest(r) {
  const lead = await getJSON("l/" + r.from.id);
  if (!lead) return; // не наш лід — ігноруємо
  if (!lead.reqT) lead.reqT = Date.now();
  await setJSON("l/" + r.from.id, lead);
}

async function onChatMember(x) {
  const u = x.new_chat_member?.user;
  if (!u || u.is_bot) return;
  const lead = await getJSON("l/" + u.id);
  if (!lead) return;
  const was = x.old_chat_member?.status, now = x.new_chat_member?.status;
  if (["member", "administrator"].includes(now) && ["left", "kicked", undefined].includes(was)) {
    if (!lead.jT) lead.jT = Date.now();
    lead.left = false;
  } else if (["left", "kicked"].includes(now)) {
    lead.left = true;
  } else return;
  await setJSON("l/" + u.id, lead);
}

async function onBotInChannel(x) {
  if (x.chat?.type !== "channel") return;
  const cfg = await getCfg();
  const st = x.new_chat_member?.status;
  if (st === "administrator") {
    cfg.channel = { id: x.chat.id, title: x.chat.title || "" };
    await saveCfg(cfg);
    await notifyAdmins(`✅ Бот підключений до каналу «${esc(x.chat.title || "")}». CRM рахуватиме заявки лідів у канал.` +
      (x.new_chat_member.can_invite_users ? "" : "\n\n⚠️ Увімкніть боту право «Запрошувати користувачів», інакше заявки не видно."));
  } else if (["left", "kicked", "member", "restricted"].includes(st)) {
    cfg.channel = null; await saveCfg(cfg);
  }
}
