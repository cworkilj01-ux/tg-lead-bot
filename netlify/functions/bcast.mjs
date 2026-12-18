// Порція розсилки. Викликається ботом сам; вручну відкривати не потрібно.
import { env } from "../lib/lib.mjs";
import { runBroadcast } from "../lib/bcast.mjs";

export default async (req) => {
  const u = new URL(req.url);
  if (u.searchParams.get("secret") !== env("TELEGRAM_WEBHOOK_SECRET")) return new Response("forbidden", { status: 403 });
  const r = await runBroadcast(req, u.searchParams.get("force") === "1");
  return new Response(r);
};

export const config = { path: "/api/bcast" };
