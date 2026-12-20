// Ваш домен одразу веде в бота: https://ваш-домен  (або /go)
// Сторінки немає. За мить переадресації сервер зберігає fbclid і джерело під коротким кодом
// і відкриває https://t.me/<бот>?start=<код>. Це НЕ лід — лід лише при натисканні Start.
// Необов'язкові мітки в «Параметри URL» оголошення: g=men&ad={{ad.id}}&cmp={{campaign.name}}
import { setJSON, botUsername, randomCode, device, app, kyivDate, metaCreds, env } from "../lib/lib.mjs";

const s = (v, n = 120) => (v || "").slice(0, n);

export default async (req, context) => {
  const url = new URL(req.url);
  const q = url.searchParams;
  const ua = req.headers.get("user-agent") || "";
  const crawler = /facebookexternalhit|facebot|bot\b|crawler|spider|preview/i.test(ua);
  const code = randomCode();
  const fbclid = s(q.get("fbclid"), 300);
  const g = s(q.get("g"), 40).replace(/[^\w-]/g, "");

  if (!crawler) {
    await setJSON("c/" + code, {
      t: Date.now(),
      fbclid,
      fbc: fbclid ? `fb.1.${Date.now()}.${fbclid}` : "",
      ip: context?.ip || "",
      ua: s(ua, 300),
      page: s(url.href, 500),
      g, ad: s(q.get("ad")), adset: s(q.get("adset")), cmp: s(q.get("cmp")),
    });
    // лічильник переходів для CRM
    const dev = encodeURIComponent((device(ua) || "?") + " · " + (app(ua) || "?"));
    await setJSON(`v/${kyivDate()}/${g || "-"}/${dev}/${code}`, 1);
  }

  let bot = "";
  try { bot = await botUsername(); } catch {}
  if (!bot) return new Response("Бот ще не налаштований: відкрийте /telegram/setup", { status: 503 });

  const link = `https://t.me/${bot}?start=${code}`;
  // GO_MODE=redirect — проста переадресація (як раніше). За замовчуванням — сторінка, що сама відкриває Telegram.
  if ((process.env.GO_MODE || "") === "redirect") {
    return new Response(null, { status: 302, headers: { location: link, "cache-control": "no-store" } });
  }
  const path = `resolve?domain=${bot}&start=${code}`;
  // PageView у піксель (піксель «бачить» активність сайту, блок «Відстеження» в оголошенні стає зеленим).
  // Легкий запит-картинка: не гальмує відкриття Telegram. Вимкнути: BROWSER_PAGEVIEW=0
  let pv = "";
  if (env("BROWSER_PAGEVIEW", "1") === "1") {
    const { pixel } = await metaCreds();
    if (pixel) pv = `<img height="1" width="1" style="display:none" alt="" src="https://www.facebook.com/tr?id=${encodeURIComponent(pixel)}&ev=PageView&noscript=1">`;
  }
  const html = `<!DOCTYPE html><html lang="uk"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Юридична допомога — Telegram</title>
<script>
(function(){
  var link=${JSON.stringify(link)}, p=${JSON.stringify(path)}, ua=navigator.userAgent||'';
  window.__open=function(){
    if(/Android/i.test(ua)) location.href='intent://'+p+'#Intent;scheme=tg;S.browser_fallback_url='+encodeURIComponent(link)+';end';
    else if(/iPhone|iPad|iPod/i.test(ua)){ location.href='tg://'+p; setTimeout(function(){ if(!document.hidden) location.href=link; },1200); }
    else location.href=link;
  };
  window.__open(); // одразу пробуємо відкрити застосунок Telegram
})();
</script>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:#0e1726;color:#eef2f8;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center}
.box{max-width:400px;width:100%}
h1{font-size:22px;line-height:1.3;margin-bottom:10px}
p{color:#a9b6cc;font-size:15px;line-height:1.5;margin-bottom:22px}
a.btn{display:flex;align-items:center;justify-content:center;gap:10px;background:#2aabee;color:#fff;text-decoration:none;font-weight:700;font-size:20px;padding:18px;border-radius:14px}
a.btn svg{width:24px;height:24px;fill:#fff}
.small{font-size:13px;color:#7f8ea8;margin-top:16px}
</style></head><body>${pv}
<div class="box">
  <h1>Відкриваємо Telegram…</h1>
  <p>Якщо Telegram не відкрився автоматично — натисніть кнопку, а потім <b>«Почати»</b>.</p>
  <a class="btn" href="${link}" onclick="event.preventDefault();window.__open();"><svg viewBox="0 0 24 24"><path d="M21.9 4.3 18.7 19.5c-.2 1-.9 1.3-1.7.8l-4.8-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.9 8.9-8c.4-.3-.1-.5-.6-.2l-11 6.9-4.7-1.5c-1-.3-1-1 .2-1.5L20.6 3c.9-.3 1.6.2 1.3 1.3z"/></svg>Відкрити Telegram</a>
  <p class="small">Не відкривається? Натисніть ⋯ угорі → «Відкрити в браузері».</p>
</div>
</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
};

export const config = { path: ["/", "/go"] };
