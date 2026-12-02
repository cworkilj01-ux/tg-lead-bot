// Ваш домен одразу веде в бота: https://ваш-домен  (або /go)
// Сторінки немає. За мить переадресації сервер зберігає fbclid під коротким кодом
// і відкриває https://t.me/<бот>?start=<код>. Це НЕ лід — лід лише при натисканні Start.
import { setJSON, botUsername, randomCode } from "../lib/lib.mjs";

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
  if (!bot) return new Response("Бот ще не налаштований: відкрийте /telegram/setup", { status: 503 });

  return new Response(null, {
    status: 302,
    headers: { location: `https://t.me/${bot}?start=${code}`, "cache-control": "no-store" },
  });
};

export const config = { path: ["/", "/go"] };
