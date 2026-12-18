// Розсилка всім лідам. Telegram дозволяє ~30 повідомлень/с, а функція Netlify живе ~10 с,
// тому шлемо порціями: кожен виклик /api/bcast надсилає ~150 повідомлень і запускає наступний.
import { getJSON, setJSON, tg, env, getCfg, loadLeads, inChannel, channelButtons } from "./lib.mjs";

export async function recipients(kind = "all") {
  const cfg = await getCfg();
  let l = (await loadLeads()).filter((x) => x.id && !cfg.admins.includes(x.id) && !x.blocked);
  if (kind === "nc") l = l.filter((x) => !inChannel(x));
  return l;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Запустити наступну порцію: робимо запит до власного /api/bcast і не чекаємо відповіді
export async function kickBroadcast(req, force = false) {
  const base = (env("PUBLIC_BASE_URL") || (req ? new URL(req.url).origin : "")).replace(/\/+$/, "");
  const url = `${base}/api/bcast?secret=${encodeURIComponent(env("TELEGRAM_WEBHOOK_SECRET"))}${force ? "&force=1" : ""}`;
  await Promise.race([fetch(url).catch(() => {}), sleep(1500)]);
}

export async function runBroadcast(req, force) {
  const job = await getJSON("bc/job");
  if (!job || job.done) return "no job";
  if (!force && Date.now() - (job.lockT || 0) < 20e3) return "busy";
  job.lockT = Date.now();
  await setJSON("bc/job", job);

  const markup = job.btn ? { inline_keyboard: channelButtons().slice(0, 1) } : undefined;
  const until = Date.now() + 7000;
  while (job.i < job.ids.length && Date.now() < until) {
    const batch = job.ids.slice(job.i, job.i + 25);
    let wait = 0;
    const res = await Promise.all(batch.map(async (id) => {
      try {
        await tg("copyMessage", { chat_id: id, from_chat_id: job.from, message_id: job.msg, reply_markup: markup });
        return "ok";
      } catch (e) {
        const m = /retry after (\d+)/i.exec(e.message);
        if (m) { wait = Math.max(wait, +m[1]); return "retry"; }
        if (/blocked|deactivated|chat not found|user is deactivated/i.test(e.message)) {
          const lead = await getJSON("l/" + id);
          if (lead) { lead.blocked = true; await setJSON("l/" + id, lead); }
          return "blocked";
        }
        console.error("bcast", id, e.message);
        return "fail";
      }
    }));
    // ліміт Telegram — повторимо тих, кому не вдалося через «retry after»
    const retry = batch.filter((_, k) => res[k] === "retry");
    job.ok += res.filter((r) => r === "ok").length;
    job.blocked += res.filter((r) => r === "blocked").length;
    job.fail += res.filter((r) => r === "fail").length;
    job.ids.splice(job.i, batch.length, ...batch.filter((_, k) => res[k] !== "retry"), ...retry);
    job.i += batch.length - retry.length;
    const cur = await getJSON("bc/job"); // адмін міг натиснути «Зупинити»
    if (cur?.stopped) return "stopped";
    job.lockT = Date.now();
    await setJSON("bc/job", job);
    await sleep(wait ? wait * 1000 : 1000);
  }

  if (job.i >= job.ids.length) {
    job.done = true; job.lockT = 0;
    await setJSON("bc/job", job);
    await tg("sendMessage", { chat_id: job.admin, parse_mode: "HTML",
      text: `✅ <b>Розсилку завершено</b>\nДоставлено: ${job.ok}\n🚫 Заблокували бота: ${job.blocked}` + (job.fail ? `\n⚠️ Помилки: ${job.fail}` : "") }).catch(() => {});
    return "done";
  }
  job.lockT = 0; // дозволяємо наступному виклику продовжити
  await setJSON("bc/job", job);
  await kickBroadcast(req);
  return "next";
}
