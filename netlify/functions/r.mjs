// Відстеження кнопок у боті: /r/c/<telegram id> → канал, /r/m/<telegram id> → менеджер.
// Записує перше натискання в CRM і одразу перекидає за посиланням.
import { getJSON, setJSON, env } from "../lib/lib.mjs";

export default async (req, context) => {
  const parts = new URL(req.url).pathname.split("/").filter(Boolean); // ["r","c","123"]
  const kind = context?.params?.kind || parts[1];
  const uid = (context?.params?.uid || parts[2] || "").replace(/\D/g, "").slice(0, 20);
  const target = kind === "m"
    ? env("MANAGER_URL", "https://t.me/victor_oliynik")
    : env("CHANNEL_URL", "https://t.me/+0SrICBF64RIxZTIy");

  const ua = req.headers.get("user-agent") || "";
  if (uid && !/facebookexternalhit|bot\b|crawler|spider|preview/i.test(ua)) {
    try {
      const key = "l/" + uid;
      const lead = await getJSON(key);
      if (lead) {
        if (kind === "m") { if (!lead.mgT) lead.mgT = Date.now(); lead.mgN = (lead.mgN || 0) + 1; }
        else { if (!lead.chT) lead.chT = Date.now(); lead.chN = (lead.chN || 0) + 1; }
        await setJSON(key, lead);
      }
    } catch (e) { console.error(e); }
  }
  return new Response(null, { status: 302, headers: { location: target, "cache-control": "no-store" } });
};

export const config = { path: "/r/:kind/:uid" };
