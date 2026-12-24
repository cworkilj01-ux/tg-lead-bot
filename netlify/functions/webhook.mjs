// Telegram webhook: https://ваш-домен/telegram/webhook
// Лід = ПЕРШЕ натискання Start людиною. Повторний /start, повторна доставка вебхука
// і повторна відправка в Meta не створюють дублів.
// Також: сповіщення адмінам про нових лідів, пересилання повідомлень клієнтів і відповіді на них.
import {
  getJSON, setJSON, tg, sendLead, env, getCfg, saveCfg, device, app,
  notifyAdmins, userLink, sourceText, fmtTime, esc, store, sendLeadCard, loadLeads,
  kyivDate, channelButtons, isOurLink, inChannel, joined, metaCreds, addPending, remindPending, sendJoin, JOIN_EVENT,
} from "../lib/lib.mjs";
import { kickBroadcast, recipients } from "../lib/bcast.mjs";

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
    else if (u.callback_query) await onCallback(u.callback_query, req);
    else if (u.chat_join_request) await onJoinRequest(u.chat_join_request);
    else if (u.chat_member) await onChatMember(u.chat_member);
    else if (u.my_chat_member) await onBotInChannel(u.my_chat_member);
  } catch (e) { console.error(e); }
  await remindPending().catch((e) => console.error("remind", e)); // попутна перевірка нагадувань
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
        chat_id: m.chat.id, parse_mode: "HTML", reply_markup: ADMIN_MENU,
        text: "✅ Ви адміністратор CRM.\n\nСюди приходитимуть нові ліди та повідомлення клієнтів.\n" +
              "Щоб відповісти клієнту — натисніть <b>«Відповісти»</b> на його повідомленні.\n\nМеню — кнопки внизу 👇",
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
  const buttons = channelButtons(chLink, mgLink);
  await tg("sendMessage", {
    chat_id: m.chat.id,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    text: env("WELCOME_TEXT",
      "👋 <b>Вітаємо у нашому боті!</b>\n\n" +
      "Ми допомагаємо вирішувати <b>різноманітні питання</b> та супроводжуємо у <b>складних ситуаціях</b>.\n\n" +
      "<b>Що ми робимо:</b>\n\n" +
      "▪️ <b>Бронювання</b>\n" +
      "▪️ <b>Списання</b> з військової служби\n" +
      "▪️ <b>Вивеземо за кордон</b> — повне оформлення під виїзд\n" +
      "▪️ <b>Зняття з розшуку</b> — вирішимо швидко та без зайвих питань\n" +
      "▪️ Встановлення <b>групи інвалідності</b>\n" +
      "▪️ Оформлення <b>посвідчення водія</b>\n" +
      "▪️ Та багато інших завдань — беремося за різне")
      .replace(/\\n/g, "\n").replace("{name}", esc(m.from.first_name || "друже")) + channelPromo(),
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
  // У Meta йдуть лише ліди, що прийшли за рекламним посиланням (COUNT_DIRECT=1 — рахувати й тих, хто зайшов у бота напряму)
  if (!lead.sent && (!lead.direct || env("COUNT_DIRECT") === "1")) {
    const click = lead.code ? await getJSON("c/" + lead.code) : null;
    lead.tries += 1;
    lead.sent = await sendLead({ userId: user.id, click, time: lead.t });
  }
  await setJSON(key, lead);

  if (isNew) {
    await addPending(user.id, lead.t); // через 30 хв нагадаємо про канал, якщо не підпишеться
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
  const cfg0 = await getCfg();
  // Нагадування про канал: якщо лід ще не в каналі (видно, коли бот — адмін каналу), не частіше ніж раз на добу
  const nudge = !first && cfg0.channel && !inChannel(lead) && Date.now() - (lead.nudgeT || lead.wT || 0) > 864e5;
  if (first || nudge) lead.nudgeT = Date.now();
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
  const buttons = channelButtons();
  if (first) {
    await tg("sendMessage", { chat_id: m.chat.id, parse_mode: "HTML", disable_web_page_preview: true,
      reply_markup: { inline_keyboard: buttons },
      text: env("THANKS_TEXT",
        "Дякуємо! 🙏 Ваше повідомлення отримали — менеджер відповість найближчим часом.\n\n" +
        "📢 <b>Поки чекаєте — перейдіть у наш канал.</b> Там відгуки клієнтів і розбори схожих ситуацій — " +
        "можливо, відповідь на ваше питання вже є.\n\n" +
        "⚡ Потрібно терміново? Напишіть менеджеру напряму — кнопка нижче.").replace(/\\n/g, "\n") });
  } else if (nudge) {
    await tg("sendMessage", { chat_id: m.chat.id, parse_mode: "HTML", reply_markup: { inline_keyboard: buttons.slice(0, 1) },
      text: env("NUDGE_TEXT", "📢 Ви ще не в нашому каналі! Там відгуки клієнтів, свіжі новини та розбори ситуацій — підпишіться, щоб нічого не пропустити 👇").replace(/\\n/g, "\n") });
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
  if (text === "/cancel" || text === BTN.cancel) {
    await setJSON("st/" + m.chat.id, {});
    return tg("sendMessage", { chat_id: m.chat.id, text: "Скасовано.", reply_markup: ADMIN_MENU });
  }
  const st = await getJSON("st/" + m.chat.id);
  if (text.startsWith("/pixel")) return setPixel(m, text);
  if (text.startsWith("/testlead")) return testLead(m, text);
  if (text === "/activate") return activatePixel(m.chat.id);
  if (text === BTN.pixel) return pixelPanel(m.chat.id);
  if (st?.mode === "pixel" && Date.now() - st.t < 3600e3 && !text.startsWith("/")) { await setJSON("st/" + m.chat.id, {}); return setPixel(m, "/pixel " + text); }
  if (st?.mode === "testlead" && Date.now() - st.t < 3600e3 && !text.startsWith("/")) { await setJSON("st/" + m.chat.id, {}); return testLead(m, "/testlead " + text); }
  if (text === "/stats" || text === BTN.stats) return sendStats(m.chat.id);
  if (text === BTN.leads || text === "/list") return sendLeadsCompact(m.chat.id, 0, "");
  if (text === BTN.bcast || text === "/broadcast") return startBroadcast(m.chat.id);
  if (text.startsWith("/leads")) return sendLeadsList(m.chat.id, text);
  if (st?.mode === "bcast" && Date.now() - st.t < 3600e3 && !text.startsWith("/")) return broadcastDraft(m);
  return tg("sendMessage", { chat_id: m.chat.id, reply_markup: ADMIN_MENU, text:
    "Меню — кнопки внизу 👇\n\n" +
    "📊 Статистика — переходи, ліди, канал\n👥 Ліди — список з никами\n📣 Розсилка — повідомлення всім лідам\n🎯 Піксель — активувати, перевірити або змінити піксель\n\n" +
    "Щоб відповісти клієнту — натисніть «Відповісти» на його повідомленні або на картці ліда.\n" +
    "/leads — картки 10 лідів, яким ви ще не писали (/leads 30, /leads all)" });
}

// ---------- Зміна пікселя без Netlify: /pixel ID ТОКЕН ----------
async function setPixel(m, text) {
  const [, id, token] = text.split(/\s+/);
  const show = async (prefix) => {
    const c = await metaCreds();
    return tg("sendMessage", { chat_id: m.chat.id, parse_mode: "HTML", reply_markup: ADMIN_MENU, text: prefix +
      `Піксель зараз: <code>${esc(c.pixel || "—")}</code> (${c.fromBot ? "заданий у боті" : "зі змінних Netlify"})\n` +
      `Токен: ${c.token ? "…" + esc(c.token.slice(-6)) : "—"}\n\n` +
      "Змінити: <code>/pixel ID_ПІКСЕЛЯ ТОКЕН</code>\nПовернути налаштування з Netlify: <code>/pixel reset</code>" });
  };
  if (!id) return show("");
  if (id === "reset") { await setJSON("meta", {}); return show("✅ Скинуто.\n\n"); }
  // повідомлення з токеном одразу видаляємо з чату
  await tg("deleteMessage", { chat_id: m.chat.id, message_id: m.message_id }).catch(() => {});
  if (!/^\d{8,20}$/.test(id) || !token || token.length < 30) {
    return tg("sendMessage", { chat_id: m.chat.id, text: "⚠️ Формат: /pixel ID_ПІКСЕЛЯ ТОКЕН\nID — лише цифри, токен — довгий рядок, що починається з EAA." });
  }
  // перевіряємо пару тестовою подією (потрапляє лише в «Тестування подій», у статистику не йде).
  // Якщо перевірка заважає — додайте в кінці слово force: /pixel ID ТОКЕН force
  const force = /\sforce\s*$/i.test(text);
  if (!force) {
    const r = await fetch(`https://graph.facebook.com/${env("META_API_VERSION", "v25.0")}/${id}/events?access_token=${encodeURIComponent(token)}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ test_event_code: "TEST" + String(Date.now()).slice(-5), data: [{
        event_name: "Lead", event_time: Math.floor(Date.now() / 1000), action_source: "chat",
        event_id: "check_" + Date.now(), user_data: { external_id: ["0".repeat(64)] } }] }),
    });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      return tg("sendMessage", { chat_id: m.chat.id, text:
        "❌ Meta не прийняла пару піксель + токен:\n" + (e?.error?.message || r.status) +
        (e?.error?.code ? ` (code ${e.error.code}${e.error.error_subcode ? ", " + e.error.error_subcode : ""})` : "") +
        "\n\nНічого не змінено. Перевірте, що токен згенеровано саме для пікселя " + id + "." });
    }
  }
  await setJSON("meta", { pixel: id, token, t: Date.now(), by: m.chat.id });
  return show("✅ Новий піксель збережено — нові ліди підуть у нього.\n\n");
}

// ---------- Перевірка зв'язку з пікселем без нового акаунта Telegram ----------
// /testlead TEST12345 — код із вкладки «Тестування подій». Подія видна лише там і не впливає на навчання.
async function testLead(m, text) {
  const code = (text.split(/\s+/)[1] || "").trim();
  if (!/^TEST\w{3,}$/i.test(code)) {
    return tg("sendMessage", { chat_id: m.chat.id, parse_mode: "HTML", text:
      "Відкрийте Events Manager → піксель → <b>Тестування подій</b> → скопіюйте код вигляду TEST12345 і надішліть:\n<code>/testlead TEST12345</code>" });
  }
  const { pixel, token } = await metaCreds();
  if (!pixel || !token) return tg("sendMessage", { chat_id: m.chat.id, text: "⚠️ Піксель або токен не задані. Задайте: /pixel ID ТОКЕН" });
  const r = await fetch(`https://graph.facebook.com/${env("META_API_VERSION", "v25.0")}/${pixel}/events?access_token=${encodeURIComponent(token)}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ test_event_code: code, data: [{
      event_name: "Lead", event_time: Math.floor(Date.now() / 1000), action_source: env("META_ACTION_SOURCE", "chat"),
      event_id: "test_" + Date.now(), user_data: { external_id: ["0".repeat(64)] } }] }),
  });
  const e = await r.json().catch(() => ({}));
  return tg("sendMessage", { chat_id: m.chat.id, reply_markup: ADMIN_MENU, text: r.ok
    ? `✅ Тестовий лід надіслано в піксель ${pixel}. Подивіться вкладку «Тестування подій» — він з'явиться за кілька секунд.`
    : `❌ Meta відхилила: ${e?.error?.message || r.status}` });
}

// ---------- Активація нового пікселя: одна справжня подія Lead від адміна (замість Start з нового акаунта) ----------
// event_id прив'язаний до пікселя, тож повторна команда не створить ще одного ліда (Meta відкине дубль).
async function activatePixel(chatId, eventName = "Lead") {
  const { pixel, token } = await metaCreds();
  if (!pixel || !token) return tg("sendMessage", { chat_id: chatId, text: "⚠️ Спершу задайте піксель: 🎯 Піксель → ✏️ Змінити піксель" });
  const actKey = "act/" + pixel + (eventName === "Lead" ? "" : "/" + eventName);
  const n = ((await getJSON(actKey))?.n || 0) + 1;
  // Пряма справжня подія Lead — БЕЗ test_event_code, навіть якщо він заданий у Netlify
  const r = await fetch(`https://graph.facebook.com/${env("META_API_VERSION", "v25.0")}/${pixel}/events?access_token=${encodeURIComponent(token)}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ data: [{
      event_name: eventName, event_time: Math.floor(Date.now() / 1000), action_source: env("META_ACTION_SOURCE", "chat"),
      event_id: `activate_${eventName}_${pixel}_${chatId}_${n}`,
      user_data: { external_id: [await sha(String(chatId) + "_" + n)] } }] }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return tg("sendMessage", { chat_id: chatId, reply_markup: ADMIN_MENU, text: "❌ Meta відхилила подію: " + (d?.error?.message || r.status) });
  await setJSON(actKey, { t: Date.now(), n, by: chatId });
  return tg("sendMessage", { chat_id: chatId, reply_markup: ADMIN_MENU, parse_mode: "HTML", text:
    `✅ Meta прийняла подію <b>${eventName}</b> (отримано: ${d.events_received ?? "?"}) у піксель <code>${pixel}</code>.\n\n` +
    "Вона з'явиться в Events Manager → «Огляд» за 20–60 хв (у «Тестуванні подій» її НЕ буде — це справжня подія). " +
    "Після цього оновіть сторінку Ads Manager і виберіть піксель заново." +
    (env("META_TEST_EVENT_CODE") ? "\n\n⚠️ У Netlify задано META_TEST_EVENT_CODE — через нього ВСІ ліди з реклами йдуть як тестові. Видаліть цю змінну!" : "") +
    (n > 1 ? `\n\nЦе вже ${n}-а активація цього пікселя — більше не потрібно.` : "") });
}
const sha = async (t) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((x) => x.toString(16).padStart(2, "0")).join("");

async function pixelPanel(chatId) {
  const c = await metaCreds();
  const act = c.pixel ? await getJSON("act/" + c.pixel) : null;
  const actJ = c.pixel ? await getJSON("act/" + c.pixel + "/" + JOIN_EVENT()) : null;
  return tg("sendMessage", { chat_id: chatId, parse_mode: "HTML",
    text: "🎯 <b>Піксель</b>\n\n" +
      `ID: <code>${esc(c.pixel || "не заданий")}</code> (${c.fromBot ? "заданий у боті" : "зі змінних Netlify"})\n` +
      `Токен: ${c.token ? "…" + esc(c.token.slice(-6)) : "—"}\n` +
      `Активація Lead (Start): ${act ? "✅ " + fmtTime(act.t) : "ще ні"}\n` +
      `Активація ${JOIN_EVENT()} (вступ у канал): ${actJ ? "✅ " + fmtTime(actJ.t) : "ще ні"}\n` +
      (env("META_TEST_EVENT_CODE") ? "⚠️ Увімкнено тестовий режим (META_TEST_EVENT_CODE у Netlify) — ліди не навчають піксель!\n" : "") + "\n" +
      "⚡ <b>Активувати</b> — справжня подія, щоб блок «Відстеження» в оголошенні став зеленим (Lead — для цілі «Start», " + JOIN_EVENT() + " — для цілі «вступ у канал»)\n" +
      "🧪 <b>Тестова подія</b> — перевірка зв'язку у вкладці «Тестування подій»\n" +
      "✏️ <b>Змінити піксель</b> — новий ID і токен",
    reply_markup: { inline_keyboard: [
      [{ text: "⚡ Активувати Lead", callback_data: "px:act" }, { text: "⚡ Активувати " + JOIN_EVENT(), callback_data: "px:actj" }],
      [{ text: "🧪 Тестова подія", callback_data: "px:test" }],
      [{ text: "✏️ Змінити піксель", callback_data: "px:set" }],
    ] } });
}

// ---------- Меню адміна ----------
const BTN = { stats: "📊 Статистика", leads: "👥 Ліди", bcast: "📣 Розсилка", pixel: "🎯 Піксель", cancel: "❌ Скасувати" };
const ADMIN_MENU = { keyboard: [[{ text: BTN.stats }, { text: BTN.leads }], [{ text: BTN.bcast }, { text: BTN.pixel }]], resize_keyboard: true, is_persistent: true };

const PAGE = 25;
async function sendLeadsCompact(chatId, off, filter, editMsgId) {
  const cfg = await getCfg();
  let all = (await loadLeads()).filter((l) => !cfg.admins.includes(l.id)).sort((a, b) => (b.t || 0) - (a.t || 0));
  if (filter === "nc") all = all.filter((l) => !inChannel(l));
  const page = all.slice(off, off + PAGE);
  const mark = (l) => (inChannel(l) ? "📢" : "") + (l.wT ? "💬" : "") + (l.status === "client" ? "⭐" : "") + (l.blocked ? "🚫" : "");
  const nick = (l) => l.user?.username ? "@" + esc(l.user.username) : `<a href="tg://user?id=${l.id}">${esc(l.user?.name || "id " + l.id)}</a>`;
  const lines = page.map((l, i) =>
    `${off + i + 1}. ${nick(l)}${l.user?.username && l.user?.name ? " · " + esc(l.user.name) : ""} — ${fmtTime(l.t)} ${mark(l)}`);
  const title = filter === "nc" ? "👥 <b>Ліди, яких ще немає в каналі</b>" : "👥 <b>Ліди</b>";
  const text = `${title}: ${all.length}\n` + (cfg.channel ? "" : "<i>(бот не доданий у канал — 📢 не відстежується)</i>\n") + "\n" +
    (lines.join("\n") || "Поки порожньо") +
    "\n\n📢 у каналі · 💬 писав боту · ⭐ клієнт · 🚫 заблокував бота";
  const nav = [];
  if (off > 0) nav.push({ text: "⬅️ Новіші", callback_data: `ll:${Math.max(0, off - PAGE)}:${filter}` });
  if (off + PAGE < all.length) nav.push({ text: "Старіші ➡️", callback_data: `ll:${off + PAGE}:${filter}` });
  const kb = [nav, [filter === "nc" ? { text: "Показати всіх", callback_data: "ll:0:" } : { text: "Лише не в каналі", callback_data: "ll:0:nc" }]].filter((r) => r.length);
  const params = { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: { inline_keyboard: kb } };
  if (editMsgId) return tg("editMessageText", { ...params, message_id: editMsgId }).catch(() => {});
  return tg("sendMessage", params);
}

// ---------- Розсилка ----------
async function startBroadcast(chatId) {
  const job = await getJSON("bc/job");
  if (job && !job.done) {
    const stale = Date.now() - (job.lockT || 0) > 60e3;
    return tg("sendMessage", { chat_id: chatId,
      text: `⏳ Зараз іде розсилка: ${job.i} з ${job.ids.length} (✅ ${job.ok}, ⚠️ ${job.fail}).` + (stale ? "\n\nСхоже, вона зупинилась — натисніть «Продовжити»." : ""),
      reply_markup: { inline_keyboard: [[...(stale ? [{ text: "▶️ Продовжити", callback_data: "bc:resume" }] : []), { text: "⛔ Зупинити", callback_data: "bc:stop" }]] } });
  }
  await setJSON("st/" + chatId, { mode: "bcast", t: Date.now() });
  return tg("sendMessage", { chat_id: chatId, parse_mode: "HTML",
    reply_markup: { keyboard: [[{ text: BTN.cancel }]], resize_keyboard: true },
    text: "📣 <b>Розсилка всім лідам</b>\n\nНадішліть сюди повідомлення, яке треба розіслати: текст, фото або відео з підписом.\n" +
          "Перед відправкою я покажу, як воно виглядатиме, і попрошу підтвердження." });
}

async function broadcastDraft(m) {
  const chatId = m.chat.id;
  const draft = { from: chatId, msg: m.message_id, btn: true, t: Date.now() };
  await setJSON("bc/draft/" + chatId, draft);
  await setJSON("st/" + chatId, {});
  await tg("sendMessage", { chat_id: chatId, text: "👀 Так лід побачить повідомлення:", reply_markup: ADMIN_MENU });
  return sendDraftPreview(chatId, draft);
}

async function sendDraftPreview(chatId, draft) {
  const cfg = await getCfg();
  const all = await recipients("all"), nc = cfg.channel ? await recipients("nc") : null;
  await tg("copyMessage", { chat_id: chatId, from_chat_id: draft.from, message_id: draft.msg,
    reply_markup: draft.btn ? { inline_keyboard: channelButtons().slice(0, 1) } : undefined });
  const kb = [[{ text: `✅ Надіслати всім (${all.length})`, callback_data: "bc:go:all" }]];
  if (nc) kb.push([{ text: `✅ Лише тим, хто не в каналі (${nc.length})`, callback_data: "bc:go:nc" }]);
  kb.push([{ text: draft.btn ? "Кнопка «Канал» під повідомленням: ✅ є" : "Кнопка «Канал» під повідомленням: ❌ немає", callback_data: "bc:btn" }]);
  kb.push([{ text: "❌ Скасувати", callback_data: "bc:cancel" }]);
  return tg("sendMessage", { chat_id: chatId, text: "Кому надіслати?", reply_markup: { inline_keyboard: kb } });
}

async function onCallback(q, req) {
  const chatId = q.message?.chat?.id, data = q.data || "";
  const cfg = await getCfg();
  await tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
  if (!cfg.admins.includes(chatId)) return;
  if (data === "px:act") return activatePixel(chatId);
  if (data === "px:actj") return activatePixel(chatId, JOIN_EVENT());
  if (data === "px:test") {
    await setJSON("st/" + chatId, { mode: "testlead", t: Date.now() });
    return tg("sendMessage", { chat_id: chatId, parse_mode: "HTML", reply_markup: { keyboard: [[{ text: BTN.cancel }]], resize_keyboard: true },
      text: "Відкрийте Events Manager → піксель → <b>Тестування подій</b>, скопіюйте код вигляду <code>TEST12345</code> і надішліть його сюди." });
  }
  if (data === "px:set") {
    await setJSON("st/" + chatId, { mode: "pixel", t: Date.now() });
    return tg("sendMessage", { chat_id: chatId, parse_mode: "HTML", reply_markup: { keyboard: [[{ text: BTN.cancel }]], resize_keyboard: true },
      text: "Надішліть одним повідомленням <b>ID пікселя і токен</b> через пробіл:\n<code>1234567890123456 EAAxxxx…</code>\n\nПовідомлення з токеном я одразу видалю з чату." });
  }
  if (data.startsWith("ll:")) {
    const [, off, f] = data.split(":");
    return sendLeadsCompact(chatId, parseInt(off, 10) || 0, f || "", q.message.message_id);
  }
  if (data === "bc:cancel") {
    await setJSON("bc/draft/" + chatId, {});
    return tg("editMessageText", { chat_id: chatId, message_id: q.message.message_id, text: "Розсилку скасовано." }).catch(() => {});
  }
  if (data === "bc:btn") {
    const d = await getJSON("bc/draft/" + chatId);
    if (!d?.msg) return;
    d.btn = !d.btn; await setJSON("bc/draft/" + chatId, d);
    await tg("deleteMessage", { chat_id: chatId, message_id: q.message.message_id }).catch(() => {});
    return sendDraftPreview(chatId, d);
  }
  if (data.startsWith("bc:go:")) {
    const d = await getJSON("bc/draft/" + chatId);
    if (!d?.msg) return tg("sendMessage", { chat_id: chatId, text: "Чернетку не знайдено — натисніть «📣 Розсилка» ще раз." });
    const job = await getJSON("bc/job");
    if (job && !job.done) return tg("sendMessage", { chat_id: chatId, text: "⏳ Попередня розсилка ще йде. Дочекайтесь її завершення." });
    const ids = (await recipients(data.endsWith("nc") ? "nc" : "all")).map((l) => l.id);
    await setJSON("bc/job", { admin: chatId, from: d.from, msg: d.msg, btn: d.btn, ids, i: 0, ok: 0, fail: 0, blocked: 0, t: Date.now(), lockT: 0 });
    await setJSON("bc/draft/" + chatId, {});
    await tg("editMessageText", { chat_id: chatId, message_id: q.message.message_id, text: `🚀 Розсилка запущена: ${ids.length} отримувачів. Повідомлю, коли завершиться.` }).catch(() => {});
    return kickBroadcast(req);
  }
  if (data === "bc:resume") { await kickBroadcast(req, true); return tg("sendMessage", { chat_id: chatId, text: "▶️ Продовжую розсилку." }); }
  if (data === "bc:stop") {
    const job = await getJSON("bc/job");
    if (job && !job.done) { job.done = true; job.stopped = true; await setJSON("bc/job", job); }
    return tg("sendMessage", { chat_id: chatId, text: `⛔ Розсилку зупинено: надіслано ${job?.ok || 0} з ${job?.ids?.length || 0}.` });
  }
}

function channelPromo() {
  const t = env("CHANNEL_PROMO",
    "\n\n━━━━━━━━━━━━\n" +
    "📢 <b>Підпишіться на наш канал</b> — там розцінки, як ми працюємо і відгуки клієнтів.\n\n" +
    "💬 З будь-яких питань — пишіть менеджеру.");
  return t === "0" ? "" : t.replace(/\\n/g, "\n");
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
  const cfg = await getCfg();
  const all = (await loadLeads()).filter((l) => !cfg.admins.includes(l.id));
  const leads = all.filter((l) => !l.direct); // лише ліди з реклами
  const day = (n) => kyivDate(Date.now() - n * 864e5);
  const periods = [["Сьогодні", [day(0)]], ["Вчора", [day(1)]], ["7 днів", [0, 1, 2, 3, 4, 5, 6].map(day)]];
  const c = (a, f) => a.filter(f).length;
  const pct = (a, b) => (b ? Math.round((a / b) * 100) + "%" : "—");
  let text = "📊 <b>Статистика</b>\n";
  for (const [name, days] of periods) {
    const set = new Set(days);
    const counts = await Promise.all(days.map(async (d) => (await store().list({ prefix: "v/" + d + "/" })).blobs.length));
    const v = counts.reduce((a, b) => a + b, 0);
    const L = leads.filter((l) => l.t && set.has(kyivDate(l.t)));
    const ch = c(L, joined), lf = c(L, (l) => joined(l) && l.left);
    text += `\n<b>${name}</b>\nПереходів: ${v} → Лідів: ${L.length} (${pct(L.length, v)})\n` +
            `📢 Вступили в канал: ${ch} (${pct(ch, L.length)})${lf ? `, з них вийшли ${lf}` : ""} · 💬 Написали: ${c(L, (l) => l.wT)} · ⭐ Клієнтів: ${c(L, (l) => l.status === "client")}\n`;
  }
  const ch = c(leads, joined), lf = c(leads, (l) => joined(l) && l.left);
  text += `\n<b>Усього</b>\nЛідів: ${leads.length} · 📢 Вступили в канал: ${ch} (${pct(ch, leads.length)})${lf ? `, з них вийшли ${lf}` : ""} · 💬 Написали: ${c(leads, (l) => l.wT)} · ⭐ Клієнтів: ${c(leads, (l) => l.status === "client")}` +
          (c(leads, (l) => l.blocked) ? `\n🚫 Заблокували бота: ${c(leads, (l) => l.blocked)}` : "") +
          (all.length > leads.length ? `\n➖ Напряму в бота (не рахуються): ${all.length - leads.length}` : "") +
          (cfg.channel ? "" : "\n\n⚠️ Бот не доданий у канал адміністратором — «У канал» не рахується.");
  return tg("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", reply_markup: ADMIN_MENU });
}

// ---------- Канал: заявка на вступ / вступ (бот має бути адміном каналу з правом «Запрошувати користувачів») ----------
async function onJoinRequest(r) {
  const viaBot = isOurLink(r.invite_link);
  // Схвалюємо автоматично ЛИШЕ заявки за вашим посиланням (CHANNEL_URL). Решта (інші запрошувальні посилання)
  // лишаються на ручний розгляд адміністраторів каналу. AUTO_APPROVE=0 — не схвалювати нікого автоматично.
  if (!viaBot) return; // не за вашим посиланням — не чіпаємо і не рахуємо
  let lead = await getJSON("l/" + r.from.id);
  // Людина прийшла в канал за вашим посиланням, минаючи бота: бот пише їй першим (Telegram дозволяє це
  // протягом 5 хв після заявки і ДО її схвалення) — так вона потрапляє в базу бота. GREET_JOIN=0 — вимкнути.
  if (!lead && env("GREET_JOIN", "1") === "1" && r.user_chat_id) {
    await tg("sendMessage", { chat_id: r.user_chat_id, parse_mode: "HTML", disable_web_page_preview: true,
      reply_markup: { inline_keyboard: channelButtons().slice(1) },
      text: env("GREET_JOIN_TEXT",
        "👋 Вітаємо в нашому каналі!\n\nМи допомагаємо з бронюванням, відстрочкою, ВЛК, звільненням зі служби та іншими питаннями.\n\n" +
        "💬 Опишіть свою ситуацію у відповідь на це повідомлення або напишіть менеджеру — підкажемо, як вирішити.").replace(/\\n/g, "\n"),
    }).catch((e) => console.error("greet", e.message));
    lead = { id: r.from.id, t: Date.now(), user: who(r.from), status: "started", direct: true, src: "channel", tries: 0, sent: false };
  }
  if (env("AUTO_APPROVE", "1") === "1") {
    await tg("approveChatJoinRequest", { chat_id: r.chat.id, user_id: r.from.id }).catch((e) => console.error(e));
  }
  if (!lead) return;
  if (!lead.reqT) lead.reqT = Date.now();
  lead.viaBot = true;
  if (!lead.direct) await joinedChannel(lead);
  await setJSON("l/" + r.from.id, lead);
}

// Лід уперше потрапив у канал → подія «Підписка» в Meta (один раз на людину)
async function joinedChannel(lead) {
  if (lead.joinSent) return;
  const click = lead.code ? await getJSON("c/" + lead.code) : null;
  lead.joinSent = await sendJoin({ userId: lead.id, click, time: Date.now() });
}

async function onChatMember(x) {
  const u = x.new_chat_member?.user;
  if (!u || u.is_bot) return;
  const lead = await getJSON("l/" + u.id);
  if (!lead) return;
  const was = x.old_chat_member?.status, now = x.new_chat_member?.status;
  if (["member", "administrator"].includes(now) && ["left", "kicked", undefined].includes(was)) {
    // рахуємо лише вступ за вашим посиланням (або вже схвалену заявку за ним)
    if (!lead.viaBot && !isOurLink(x.invite_link)) return;
    if (!lead.jT) lead.jT = Date.now();
    lead.left = false; lead.viaBot = true;
    if (!lead.direct) await joinedChannel(lead);
  } else if (["left", "kicked"].includes(now)) {
    if (!lead.jT && !lead.reqT) return;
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
