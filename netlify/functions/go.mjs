// Ваш домен одразу веде в бота: https://ваш-домен  (або /go)
// Сторінки немає. За мить переадресації сервер зберігає fbclid і джерело під коротким кодом
// і відкриває https://t.me/<бот>?start=<код>. Це НЕ лід — лід лише при натисканні Start.
// Необов'язкові мітки в «Параметри URL» оголошення: g=men&ad={{ad.id}}&cmp={{campaign.name}}
import { setJSON, botUsername, randomCode, device, app, kyivDate } from "../lib/lib.mjs";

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

  return new Response(null, {
    status: 302,
    headers: { location: `https://t.me/${bot}?start=${code}`, "cache-control": "no-store" },
  });
};

export const config = { path: ["/", "/go"] };
