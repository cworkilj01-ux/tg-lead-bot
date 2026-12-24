// Дані для CRM (/crm.html): GET — ліди і переходи, POST — змінити статус / нотатку.
import { store, getJSON, setJSON, isAdminReq, STATUSES, kyivDate, sendLeadCard, loadLeads, remindPending } from "../lib/lib.mjs";

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export default async (req) => {
  if (!isAdminReq(req)) return json({ error: "Невірний ключ доступу" }, 401);
  await remindPending().catch(() => {}); // попутна перевірка нагадувань про канал

  if (req.method === "POST") {
    let b = {};
    try { b = await req.json(); } catch {}
    const lead = b.id ? (await loadLeads()).find((l) => String(l.id) === String(b.id)) : null;
    if (!lead) return json({ error: "Не знайдено" }, 404);
    if (b.action === "card") {
      await sendLeadCard(lead);
      return json({ ok: true });
    }
    if (b.status && STATUSES[b.status]) lead.status = b.status;
    if (typeof b.note === "string") lead.note = b.note.slice(0, 500);
    await setJSON("l/" + lead.id, lead);
    return json({ ok: true });
  }

  // Ліди
  const leads = (await loadLeads())
    .map((l) => ({
      id: l.id, t: l.t, clickT: l.clickT || null, wT: l.wT || null, msgs: l.msgs || 0,
      user: l.user, status: l.status, note: l.note || "", direct: !!l.direct,
      g: l.g || "", ad: l.ad || "", cmp: l.cmp || "", device: l.device || "", app: l.app || "", sent: !!l.sent, joinSent: !!l.joinSent, viaBot: l.viaBot, src: l.src || "", remindT: l.remindT || null,
      aT: l.aT || null, aN: l.aN || 0,
      chT: l.chT || null, mgT: l.mgT || null, reqT: l.reqT || null, jT: l.jT || null, left: !!l.left,
    }))
    .sort((a, b) => (b.t || 0) - (a.t || 0));

  // Переходи з реклами: ключі v/ДАТА/ГРУПА/ПРИСТРІЙ/код
  const url = new URL(req.url);
  const re = /^\d{4}-\d{2}-\d{2}$/;
  let from = url.searchParams.get("from") || "", to = url.searchParams.get("to") || "";
  const days = [];
  if (re.test(from)) {
    if (!re.test(to)) to = from;
    if (to < from) [from, to] = [to, from];
    for (let t = Date.parse(from + "T12:00:00Z"); days.length < 92; t += 864e5) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (d > to) break;
      days.push(d);
    }
  } else {
    for (let i = 0; i < (from === "all" ? 92 : 31); i++) days.push(kyivDate(Date.now() - i * 864e5));
  }
  const agg = {};
  await Promise.all([...new Set(days)].map(async (d) => {
    const { blobs } = await store().list({ prefix: "v/" + d + "/" });
    for (const b of blobs) {
      const [, date, g, dev] = b.key.split("/");
      const k = date + "|" + g + "|" + dev;
      agg[k] = (agg[k] || 0) + 1;
    }
  }));
  const visits = Object.entries(agg).map(([k, n]) => {
    const [d, g, dev] = k.split("|");
    return { d, g: g === "-" ? "" : g, dev: decodeURIComponent(dev), n };
  });

  const cfg = (await getJSON("cfg")) || { admins: [] };
  return json({ leads, visits, statuses: STATUSES, admins: cfg.admins.length, channel: cfg.channel ? cfg.channel.title : null });
};

export const config = { path: "/api/data" };
