// Сторінка для реклами: https://ваш-домен/go
// Зберігає fbclid під коротким випадковим кодом і показує кнопку «Відкрити Telegram» → t.me/<бот>?start=<код>.
// Відкриття сторінки і натискання кнопки — НЕ лід.
import { setJSON, botUsername, randomCode, env, esc } from "../lib/lib.mjs";

export default async (req, context) => {
  const url = new URL(req.url);
  const ua = req.headers.get("user-agent") || "";
  const crawler = /facebookexternalhit|facebot|bot\b|crawler|spider|preview/i.test(ua);
  const code = randomCode();
  const fbclid = (url.searchParams.get("fbclid") || "").slice(0, 300);

  if (!crawler) {
    await setJSON("c/" + code, {
      t: Date.now(),
      fbclid,
      fbc: fbclid ? `fb.1.${Date.now()}.${fbclid}` : "",
      ip: context?.ip || "",
      ua: ua.slice(0, 300),
      page: url.href.slice(0, 500),
    });
  }

  let bot = "";
  try { bot = await botUsername(); } catch {}
  const link = bot ? `https://t.me/${bot}?start=${code}` : "#";

  const html = `<!DOCTYPE html>
<html lang="uk"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Юридична допомога — Telegram</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:#0e1726;color:#eef2f8;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}
.box{max-width:420px;width:100%;text-align:center}
h1{font-size:26px;line-height:1.25;margin-bottom:12px}
p{color:#a9b6cc;font-size:16px;line-height:1.5;margin-bottom:24px}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;background:#2aabee;color:#fff;text-decoration:none;font-weight:700;font-size:20px;padding:18px;border-radius:14px}
.btn svg{width:24px;height:24px;fill:#fff}
.hint{font-size:14px;margin:14px 0 0}.hint b{color:#eef2f8}
#help{display:none;margin-top:18px;background:#fff;color:#111;border-radius:12px;padding:14px;text-align:left;font-size:14px;line-height:1.5}
#help input{width:100%;margin-top:8px;padding:10px;border:1px solid #ccc;border-radius:8px}
</style></head><body>
<div class="box">
  <h1>${esc(env("PAGE_TITLE", "Юридична допомога з військових питань"))}</h1>
  <p>${esc(env("PAGE_TEXT", "Натисніть кнопку — відкриється Telegram. Натисніть «Почати» і опишіть вашу ситуацію."))}</p>
  <a class="btn" id="go" href="${esc(link)}" rel="noopener"><svg viewBox="0 0 24 24"><path d="M21.9 4.3 18.7 19.5c-.2 1-.9 1.3-1.7.8l-4.8-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.9 8.9-8c.4-.3-.1-.5-.6-.2l-11 6.9-4.7-1.5c-1-.3-1-1 .2-1.5L20.6 3c.9-.3 1.6.2 1.3 1.3z"/></svg>Відкрити Telegram</a>
  <p class="hint">Після переходу натисніть <b>«Почати»</b></p>
  <div id="help"><b>Telegram не відкрився?</b><br>Натисніть ⋯ угорі → «Відкрити в браузері» і натисніть кнопку ще раз. Або скопіюйте посилання:
    <input readonly value="${esc(link)}" onclick="this.select()"></div>
</div>
<script>
(function(){
  var link = ${JSON.stringify(link)};
  var m = link.match(/t\\.me\\/([A-Za-z0-9_]+)\\?start=([\\w-]+)/);
  if (!m) return;
  var path = 'resolve?domain=' + m[1] + '&start=' + m[2];
  var android = /Android/i.test(navigator.userAgent || '');
  document.getElementById('go').addEventListener('click', function(e){
    e.preventDefault();
    if (android) location.href = 'intent://' + path + '#Intent;scheme=tg;S.browser_fallback_url=' + encodeURIComponent(link) + ';end';
    else { location.href = 'tg://' + path; setTimeout(function(){ if (!document.hidden) location.href = link; }, 1500); }
    setTimeout(function(){ if (!document.hidden) document.getElementById('help').style.display = 'block'; }, 3000);
  });
})();
</script>
</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
};

export const config = { path: "/go" };
