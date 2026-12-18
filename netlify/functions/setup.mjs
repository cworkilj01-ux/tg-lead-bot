// Одноразове налаштування: https://ваш-домен/telegram/setup?secret=<TELEGRAM_WEBHOOK_SECRET>
// Реєструє вебхук, ставить опис бота і показує URL для оголошення та посилання на бота.
import { tg, env, setJSON, esc } from "../lib/lib.mjs";

export default async (req) => {
  const page = (t, b) => new Response(`<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:system-ui,Arial;max-width:680px;margin:40px auto;padding:0 20px;line-height:1.6"><h2>${t}</h2>${b}</body>`,
    { headers: { "content-type": "text/html; charset=utf-8" } });

  const missing = ["TELEGRAM_BOT_TOKEN", "META_PIXEL_ID", "META_CAPI_TOKEN", "PUBLIC_BASE_URL", "TELEGRAM_WEBHOOK_SECRET"].filter((k) => !env(k));
  if (missing.length) return page("❌ Не заповнені змінні", `<p>Додайте в Netlify: <b>${missing.join(", ")}</b>, потім Trigger deploy.</p>`);
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(env("TELEGRAM_WEBHOOK_SECRET"))) return page("❌ Неправильний TELEGRAM_WEBHOOK_SECRET", "<p>Лише латинські літери, цифри, _ і -.</p>");
  if (new URL(req.url).searchParams.get("secret") !== env("TELEGRAM_WEBHOOK_SECRET")) return page("❌ Невірний secret", "<p>Відкрийте: <code>/telegram/setup?secret=ВАШ_TELEGRAM_WEBHOOK_SECRET</code></p>");

  try {
    const base = env("PUBLIC_BASE_URL").replace(/\/+$/, "");
    const me = await tg("getMe");
    await setJSON("bot", { username: me.username, name: me.first_name || "" });
    await tg("setWebhook", {
      url: base + "/telegram/webhook",
      secret_token: env("TELEGRAM_WEBHOOK_SECRET"),
      allowed_updates: ["message", "callback_query", "chat_join_request", "chat_member", "my_chat_member"],
    });
    await tg("setMyDescription", {
      description: env("BOT_DESCRIPTION",
        "⚖️ Військовий юрист онлайн\n\n" +
        "Допомагаємо вирішити:\n" +
        "• відстрочка — підстави та документи\n" +
        "• ВЛК — проходження й оскарження\n" +
        "• ТЦК — захист ваших прав\n" +
        "• виплати та права військовослужбовців\n\n" +
        "👇 Натисніть «Почати» і коротко опишіть ситуацію — юрист відповість особисто.\n\n" +
        "🔒 Конфіденційно: ваше звернення бачить лише юрист.").replace(/\\n/g, "\n"),
    }).catch(() => {});
    await tg("setMyShortDescription", {
      short_description: env("BOT_ABOUT", "Юридична допомога з військових питань: відстрочка, ВЛК, ТЦК, права військових. Конфіденційно."),
    }).catch(() => {});
    await tg("setMyCommands", { commands: [{ command: "start", description: "Почати консультацію" }] }).catch(() => {});
    await tg("setMyName", { name: env("BOT_NAME", "Військовий юрист | Відстрочка · ВЛК · ТЦК") }).catch(() => {});

    const info = await tg("getWebhookInfo");
    return page("✅ Готово", `
<p><b>URL для оголошення:</b><br><code>${esc(base)}</code> (одразу відкриває бота)</p>
<p><b>Посилання на бота:</b><br><a href="https://t.me/${esc(me.username)}">https://t.me/${esc(me.username)}</a></p>
<p>Вебхук: <code>${esc(info.url)}</code>${info.last_error_message ? `<br>⚠️ Остання помилка: ${esc(info.last_error_message)}` : ""}</p>
<p><b>Канал:</b> щоб CRM бачила, хто з лідів подав заявку в канал, додайте бота в канал адміністратором лише з правом «Запрошувати користувачів».</p>
<p><b>CRM:</b> <a href="${esc(base)}/crm.html">${esc(base)}/crm.html</a> ${env("ADMIN_KEY") ? "" : "— ⚠️ додайте змінну ADMIN_KEY, щоб увімкнути CRM і сповіщення"}</p>
<p><b>Сповіщення про лідів:</b> напишіть своєму боту <code>/start ${env("ADMIN_KEY") ? "ВАШ_ADMIN_KEY" : "…"}</code> — і він почне надсилати вам нових лідів та повідомлення клієнтів.</p>
<p>Тестовий режим Meta (Test Events): <b>${env("META_TEST_EVENT_CODE") ? "увімкнено — після перевірки видаліть META_TEST_EVENT_CODE" : "вимкнено"}</b></p>`);
  } catch (e) {
    return page("❌ Помилка", `<p>${esc(e.message)}</p><p>Перевірте TELEGRAM_BOT_TOKEN.</p>`);
  }
};

export const config = { path: "/telegram/setup" };
