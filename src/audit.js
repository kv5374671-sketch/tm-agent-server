// Đối soát bình luận N ngày với Pancake: đếm từng câu bình luận của khách, câu nào đã có shop trả lời phía sau.
// 14/12: máy chủ chạy thật -> bình luận sót trong 72 giờ thì TRẢ LỜI BÙ (cách nhau 15 giây), giống Mac.
import { config, redact } from "./config.js";
import { kvGet, kvSet, logEvent } from "./db.js";
import { listConvsRange, listMsgs, fromPage, msgText, toMs, custName } from "./pancake.js";
import { onComment } from "./agent.js";
import { processQueue } from "./send.js";

const sleep = ms => new Promise(r => setTimeout(r, ms));
export let auditState = kvGet("audit", null);
let busy = false;

export async function auditComments(days = config.auditDays, fix = config.mode === "live") {
  const toFix = [];
  if (busy) return auditState; busy = true;
  const rep = { at: Date.now(), days, done: false, pages: [] };
  auditState = rep;
  try {
    for (const pg of config.pages) {
      const until = Math.floor(Date.now() / 1000), since = until - days * 86400, seen = new Set(), list = [];
      for (let n = 1; n <= 80; n++) {
        const a = await listConvsRange(pg, since, until, n);
        if (!a.length) break;
        let fresh = 0;
        for (const c of a) if (!seen.has(c.id)) { seen.add(c.id); fresh++; if (String(c.type || "").toUpperCase() === "COMMENT") list.push(c); }
        if (!fresh) break;
      }
      if (!list.length) continue;
      const P = { name: pg.name, convs: list.length, comments: 0, replied: 0, missLast: 0, missOld: 0, fixed: 0, err: 0, miss: [] };
      rep.pages.push(P);
      const t0 = Date.now() - days * 864e5;
      for (const c of list) {
        let msgs;
        try { msgs = await listMsgs(pg, c); } catch { P.err++; continue; }
        msgs.forEach((m, i) => {
          if (fromPage(m, pg.page_id) || toMs(m.inserted_at || m.created_at) < t0) return;
          P.comments++;
          if (msgs.slice(i + 1).some(x => fromPage(x, pg.page_id))) P.replied++;
          else if (i === msgs.length - 1) { P.missLast++; if (P.miss.length < 300) P.miss.push({ name: custName(c, msgs, pg.page_id), t: msgText(m).slice(0, 80), at: toMs(m.inserted_at) });
            if (fix && Date.now() - toMs(m.inserted_at || m.created_at) < 72 * 3600e3) toFix.push([c, m]); }
          else P.missOld++;
        });
        await sleep(150);
      }
      for (const [c, m] of toFix.splice(0)) {           // trả lời bù, cách nhau 15 giây cho TikTok khỏi coi là spam
        onComment(pg, c, m); P.fixed++; processQueue(); await sleep(15000);
      }
      logEvent("audit", `${P.name}: ${P.comments} bình luận, đã trả lời ${P.replied}, sót ${P.missLast}${P.fixed ? `, đã trả lời bù ${P.fixed}` : ""}`);
    }
    rep.done = true;
  } catch (e) {
    rep.error = redact(e.message); logEvent("audit_error", rep.error);
  } finally {
    rep.endAt = Date.now(); busy = false; kvSet("audit", rep);
  }
  return rep;
}

export function scheduleAudit() {
  const run = () => { const last = kvGet("audit", null); if (!last || Date.now() - last.at > config.auditEveryHours * 3600e3) auditComments(); };
  setTimeout(run, 60e3);                     // chạy lần đầu sau 1 phút
  setInterval(run, 30 * 60e3);
}
