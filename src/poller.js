// Giai đoạn 1: CHỈ ĐỌC. Kéo tin mới từ Pancake, lưu lại, đo xem máy chủ phát hiện tin mới nhanh tới đâu.
// Không có dòng code nào gửi tin cho khách trong file này.
import { config, redact } from "./config.js";
import { db, kvGet, kvSet, logEvent } from "./db.js";
import { listConvs, listConvsRange, listMsgs, fromPage, msgText, imgCount, imgUrls, vidIds, toMs, custName } from "./pancake.js";
import { onNewCustomerMessage, autoDue } from "./agent.js";
import { hocDue } from "./hoc.js";

const getHandled = db.prepare("SELECT handled FROM convs WHERE id=?");
const setHandled = db.prepare("UPDATE convs SET handled=? WHERE id=?");

export const status = { running: false, lastPollAt: 0, lastPollMs: 0, polls: 0, errors: 0, lastError: "", pages: {} };

const upConv = db.prepare(`INSERT INTO convs(id,page_id,page,type,name,post_id,ckey,last_msg_id,last_from_page,last_at,seen_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET name=excluded.name, ckey=excluded.ckey, last_msg_id=excluded.last_msg_id,
    last_from_page=excluded.last_from_page, last_at=excluded.last_at, seen_at=excluded.seen_at`);
const upMsg = db.prepare(`INSERT INTO msgs(id,conv_id,page_id,from_page,text,imgs,at,found_at,att,vid) VALUES(?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO NOTHING`);
const getKey = db.prepare("SELECT ckey FROM convs WHERE id=?");

export async function syncConv(pg, c, msgs, { initial = false } = {}) {
  const now = Date.now(), cid = String(c.id), pid = pg.page_id;
  let newCust = 0;
  db.exec("BEGIN");
  try {
    for (const m of msgs.slice(-80)) {
      const at = toMs(m.inserted_at || m.created_at);
      // tin đã có từ trước khi máy chủ chạy: found_at = at để không tính sai độ trễ
      const r = upMsg.run(String(m.id), cid, pid, fromPage(m, pid) ? 1 : 0, msgText(m).slice(0, 2000), imgCount(m), at, initial ? at : now, JSON.stringify(imgUrls(m)), vidIds(m).join(","));
      if (r.changes && !fromPage(m, pid) && !initial) newCust++;
    }
    const last = msgs[msgs.length - 1];
    upConv.run(cid, pid, pg.name, String(c.type || "INBOX").toUpperCase(), custName(c, msgs, pid), String(c.post_id || ""),
      convKey(c), String(last?.id || ""), last && fromPage(last, pid) ? 1 : 0, toMs(last?.inserted_at), now);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  return newCust;
}

const convKey = c => JSON.stringify([c.updated_at, c.message_count, c.snippet, c.seen, c.last_sent_by?.id ?? c.last_sent_by]);

export async function pollPage(pg) {
  const t0 = Date.now(), ps = (status.pages[pg.page_id] ??= { name: pg.name, ok: 0, err: 0, lastError: "", newCust: 0 });
  const initial = !kvGet("init:" + pg.page_id, false);
  const list = await listConvs(pg);
  const fetched = await processList(pg, list, initial, ps);
  if (initial) { kvSet("init:" + pg.page_id, true); logEvent("init", `${pg.name}: nạp ${list.length} cuộc đầu tiên`); }
  ps.ok++; ps.lastMs = Date.now() - t0; ps.fetched = fetched;
}

async function processList(pg, list, initial, ps) {
  let fetched = 0;
  for (const c of list) {
    const key = convKey(c), old = getKey.get(String(c.id));
    if (old && old.ckey === key) continue;            // không có gì mới
    let msgs;
    try { msgs = await listMsgs(pg, c); } catch (e) { ps.err++; ps.lastError = redact(e.message); continue; }
    if (!msgs.length) continue;
    fetched++;
    ps.newCust += await syncConv(pg, c, msgs, { initial });
    // tin cuối là của khách và chưa xử lý -> giao cho agent (lần nạp đầu thì chỉ đánh dấu, không trả lời tin cũ)
    const last = msgs[msgs.length - 1], cid = String(c.id);
    if (last && getHandled.get(cid)?.handled !== String(last.id)) {
      setHandled.run(String(last.id), cid);
      if (!initial && !fromPage(last, pg.page_id)) onNewCustomerMessage(pg, c, msgs);
    }
  }
  return fetched;
}

// 14/12 (giống Mac "BÙ BL"): 30 phút một lần quét bình luận 72 giờ qua — danh sách thường chỉ thấy 60 cuộc mới nhất,
// bình luận rơi khỏi danh sách đó (video cũ, lúc máy chủ khởi động lại) vẫn được trả lời
let catchAt = 0;
export async function catchUp(force = false) {
  if (!force && Date.now() - catchAt < 30 * 60e3) return; catchAt = Date.now();
  for (const pg of config.pages) {
    if (!kvGet("init:" + pg.page_id, false)) continue;
    const until = Math.floor(Date.now() / 1000), since = until - 72 * 3600, out = [], seen = new Set();
    try {
      for (let n = 1; n <= 8; n++) {
        const a = await listConvsRange(pg, since, until, n); if (!a.length) break;
        let fresh = 0; for (const c of a) if (!seen.has(c.id)) { seen.add(c.id); fresh++; if (String(c.type || "").toUpperCase() === "COMMENT") out.push(c); }
        if (!fresh) break;
      }
      const ps = (status.pages[pg.page_id] ??= { name: pg.name, ok: 0, err: 0, lastError: "", newCust: 0 });
      const n = await processList(pg, out, false, ps);
      logEvent("catchup", `${pg.name}: quét ${out.length} bình luận 72h, đọc lại ${n}`);
    } catch (e) { logEvent("catchup_error", `${pg.name}: ${redact(e.message)}`); }
  }
}

let timer = null, busy = false;
export async function tick() {
  if (busy) return; busy = true;
  const t0 = Date.now();
  try {
    for (const pg of config.pages) {
      try { await pollPage(pg); }
      catch (e) {
        status.errors++; status.lastError = redact(e.message);
        const ps = (status.pages[pg.page_id] ??= { name: pg.name, ok: 0, err: 0 }); ps.err++; ps.lastError = status.lastError;
        logEvent("poll_error", `${pg.name}: ${status.lastError}`);
      }
    }
    status.polls++; status.lastPollAt = Date.now(); status.lastPollMs = Date.now() - t0;
    autoDue();
    catchUp().catch(() => {});
    hocDue();
  } finally { busy = false; }
}

export function start() {
  if (timer || !config.pages.length) return;
  status.running = true;
  tick();
  timer = setInterval(tick, config.pollSec * 1000);
}
export function stop() { clearInterval(timer); timer = null; status.running = false; }
