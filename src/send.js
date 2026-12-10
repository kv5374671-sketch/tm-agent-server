// Gửi tin qua Pancake. MỌI lệnh gửi đi qua 1 hàng duy nhất, lần lượt từng lệnh (không bao giờ 2 lệnh cùng lúc).
// Chế độ shadow (tập dượt): không gọi Pancake, chỉ ghi lại "nếu là thật thì đã gửi câu này".
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { config, redact } from "./config.js";
import { db, logEvent } from "./db.js";

const sleep = ms => new Promise(r => setTimeout(r, ms));
const pageOf = pid => config.pages.find(p => p.page_id === pid);
export const TT_MAX = 10;
export const isTT = (pageId, type) => String(pageId || "").startsWith("ttm_") && type !== "COMMENT";

// TikTok: tối đa 10 tin (mỗi ảnh = 1 tin) cho tới khi khách nhắn lại
export function ttLeft(convId) {
  const lastCust = db.prepare("SELECT MAX(at) t FROM msgs WHERE conv_id=? AND from_page=0").get(convId)?.t || 0;
  const shop = db.prepare("SELECT COUNT(*) n, MAX(at) t FROM msgs WHERE conv_id=? AND from_page=1 AND at>?").get(convId, lastCust);
  const since = Math.max(lastCust, shop.t || 0);
  // tin máy chủ vừa gửi mà Pancake chưa trả về trong danh sách tin
  const pend = db.prepare("SELECT COALESCE(SUM(text_sent + img_sent),0) n FROM drafts WHERE conv_id=? AND sent_at>? AND status IN ('sent','sending')").get(convId, since).n;
  return TT_MAX - shop.n - pend;
}

async function post(pg, convId, body) {
  const url = `${config.pancakeBase}/v1/pages/${encodeURIComponent(pg.page_id)}/conversations/${encodeURIComponent(convId)}/messages?page_access_token=${encodeURIComponent(pg.token)}`;
  let r;
  for (let i = 0; i < 4; i++) {           // chỉ thử lại khi CHƯA kết nối được (chắc chắn chưa gửi)
    try { r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) }); break; }
    catch (e) {
      const notSent = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH/.test(String(e.cause?.code || e.message));
      if (!notSent || i === 3) throw new Error(redact("mạng: " + (e.cause?.code || e.message)));
      await sleep(4000);
    }
  }
  const raw = await r.text();
  let j = null; try { j = JSON.parse(raw); } catch {}
  logEvent("send", `${body.action} conv=${convId} HTTP ${r.status} ${raw.slice(0, 200)}`);
  if (!j || j.success !== true || r.status >= 400) throw new Error(redact(`Pancake (HTTP ${r.status}): ${(j && (j.message || j.error || j.reason)) || raw.slice(0, 160) || "không nhận tin"}`));
  return j;
}

async function upload(pg, imgId) {
  const file = join(config.dataDir, "img", imgId);
  if (!existsSync(file)) throw new Error("Không thấy ảnh " + imgId + " trên máy chủ");
  const meta = db.prepare("SELECT mime FROM imgs WHERE id=?").get(imgId) || { mime: "image/jpeg" };
  const fd = new FormData();
  fd.append("file", new Blob([readFileSync(file)], { type: meta.mime }), "anh." + (meta.mime.split("/")[1] || "jpg").replace("jpeg", "jpg"));
  const url = `${config.pancakeBase}/v1/pages/${encodeURIComponent(pg.page_id)}/upload_contents?page_access_token=${encodeURIComponent(pg.token)}`;
  const r = await fetch(url, { method: "POST", body: fd, signal: AbortSignal.timeout(90000) });
  const raw = await r.text(); let j = null; try { j = JSON.parse(raw); } catch {}
  const cid = j?.id || j?.data?.id || j?.content_id || j?.data?.content_id;
  if (!cid || j?.success === false) throw new Error(redact(`Pancake chưa nhận ảnh (HTTP ${r.status}): ${(j && (j.message || j.error)) || raw.slice(0, 140)}`));
  return cid;
}

// Lý do lỗi -> câu tiếng Việt + có nên tự gửi lại không
export function whyFail(raw) {
  if (raw === "TT_LIMIT" || /10 messages within 48 hours/i.test(raw)) return { msg: "TikTok chặn: đã gửi đủ 10 tin mà khách chưa trả lời. Đợi khách nhắn lại." };
  if (/Không thể nhận tin nhắn/i.test(raw)) return { msg: "Khách Zalo chặn tin người lạ, không gửi được." };
  if (/Invalid access_token/i.test(raw)) return { msg: "Token trang hết hạn, cần dán lại token trong Railway." };
  if (/Too many requests|try again later|Missing required field: 'action'|mạng:|HTTP 5\d\d/i.test(raw)) return { msg: "Lỗi tạm thời, máy chủ tự gửi lại.", retry: true };
  return { msg: raw.slice(0, 220) };
}

const upd = (id, ch) => {
  const keys = Object.keys(ch);
  db.prepare(`UPDATE drafts SET ${keys.map(k => k + "=?").join(",")} WHERE id=?`).run(...keys.map(k => ch[k] ?? null), id);
};

async function sendOne(d) {
  const pg = pageOf(d.page_id);
  if (!pg) throw new Error("Máy chủ chưa có token trang này");
  const tt = isTT(d.page_id, d.type);
  const room = () => tt ? ttLeft(d.conv_id) : Infinity;
  if (d.kind === "comment") { if (!d.text_sent) { await post(pg, d.conv_id, { action: "reply_comment", message_id: d.msg_id, message: d.final }); upd(d.id, { text_sent: 1 }); } return; }
  if (d.kind === "pr") { if (!d.text_sent) { await post(pg, d.conv_id, { action: "private_replies", message_id: d.msg_id, message: d.final }); upd(d.id, { text_sent: 1 }); } return; }
  if (d.final && !d.text_sent) {
    if (room() <= 0) throw new Error("TT_LIMIT");
    await post(pg, d.conv_id, { action: "reply_inbox", message: d.final });
    upd(d.id, { text_sent: 1, sent_at: Date.now() });
  }
  const ims = JSON.parse(d.imgs || "[]");
  let sentImg = d.img_sent || 0;
  for (let i = sentImg; i < ims.length; i++) {
    if (room() <= 0) throw new Error("TT_LIMIT");
    if (i > 0) await sleep(600);
    const cid = await upload(pg, ims[i]);
    await post(pg, d.conv_id, { action: "reply_inbox", content_ids: [cid] });
    sentImg = i + 1; upd(d.id, { img_sent: sentImg, sent_at: Date.now() });
  }
}

let onFinalFail = null;
export const setFinalFailHandler = fn => { onFinalFail = fn; };
let busy = false;
export async function processQueue() {
  if (busy) return; busy = true;
  try {
    for (;;) {
      const d = db.prepare("SELECT * FROM drafts WHERE status='send_requested' ORDER BY asked_at LIMIT 1").get();
      if (!d) break;
      if (/^\s*(d[ạa]y|t[ựu]\s*g[ửu]i)\s*[:：]/i.test(String(d.final || ""))) { upd(d.id, { status: "skipped", err: "Lệnh dạy agent, không gửi khách" }); continue; }
      if (config.mode !== "live") {                       // TẬP DƯỢT: không gửi
        upd(d.id, { status: "shadow", sent_at: Date.now() });
        logEvent("shadow", `${d.kind} ${d.name || ""}: ${String(d.final || "").slice(0, 160)}${d.imgs && d.imgs !== "[]" ? " +ảnh" : ""}`);
        continue;
      }
      upd(d.id, { status: "sending" });
      try { await sendOne(d); upd(d.id, { status: "sent", sent_at: Date.now(), err: "" }); }
      catch (e) {
        const raw = String(e.message || e), f = whyFail(raw), rn = d.rn || 0;
        if (f.retry && rn < 5) {
          const wait = [30, 60, 120, 300, 600][rn] * 1000;
          upd(d.id, { status: "send_failed", err: `${f.msg} (lần ${rn + 1}/5)`, rn: rn + 1 });
          setTimeout(() => { const x = db.prepare("SELECT status, rn FROM drafts WHERE id=?").get(d.id); if (x?.status === "send_failed" && x.rn === rn + 1) { upd(d.id, { status: "send_requested" }); processQueue(); } }, wait);
        } else {
          upd(d.id, { status: "send_failed", err: f.msg, rn: 99 });
          // tin hỏng HẲN -> báo Telegram ngay (trừ trả lời bình luận tự động)
          if (!(d.auto && d.kind === "comment") && onFinalFail) onFinalFail(d, f.msg);
        }
        logEvent("send_error", `${d.name || d.conv_id}: ${raw.slice(0, 200)}`);
      }
    }
  } finally { busy = false; }
}

// tạo 1 lệnh gửi (dùng chung cho: tin Khánh bấm gửi, thẻ máy, trả lời bình luận, agent tự gửi)
export function queueSend(d) {
  const now = Date.now();
  const row = { id: d.id || "s" + now + Math.random().toString(36).slice(2, 7), page_id: d.page_id, conv_id: d.conv_id, type: d.type || "INBOX", name: d.name || "",
    msg_id: d.msg_id || "", kind: d.kind || "text", draft: d.draft || "", final: d.final || "", imgs: JSON.stringify(d.imgs || []), card_so: d.card_so || "",
    status: "send_requested", auto: d.auto ? 1 : 0, manual: d.manual ? 1 : 0, edited: d.edited ? 1 : 0, ai_draft: d.ai_draft || "", why: d.why || "",
    phase: d.phase || "", loai: d.loai || "", at: now, asked_at: now };
  const k = Object.keys(row);
  db.prepare(`INSERT INTO drafts(${k.join(",")}) VALUES(${k.map(() => "?").join(",")})`).run(...k.map(x => row[x]));
  setImmediate(processQueue);
  return row.id;
}

// lần mở máy: tin "đang gửi" dở dang (máy chủ khởi động lại) -> đánh dấu lỗi để Khánh xem, KHÔNG tự gửi lại (có thể đã tới khách)
export function recoverOnBoot() {
  const n = db.prepare("UPDATE drafts SET status='send_failed', err='Máy chủ khởi động lại lúc đang gửi — kiểm tra khách đã nhận chưa' WHERE status='sending'").run().changes;
  if (n) logEvent("boot", `${n} tin đang gửi dở khi máy chủ khởi động lại`);
}
