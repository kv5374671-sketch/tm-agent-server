// Bộ não: khách nhắn / bình luận mới -> làm gì. Chép đúng luật Khánh đã chốt trên app Mac:
// - Bình luận: trả lời bằng 5 câu xoay vòng (tự gửi).
// - Tin nhắn: AI soạn. Giai đoạn khám phá (thẻ máy, hỏi nhu cầu) -> tự gửi NGAY. Đủ thông tin -> báo Telegram, Khánh vào chốt.
//   Khớp "tình huống tự gửi" -> tự gửi sau 5 phút nếu Khánh chưa trả lời. Còn lại -> nháp chờ Khánh.
// - Khánh đã tự nhắn khách nào (hoặc đã báo đủ thông tin) -> không tự gửi khách đó trong 48h.
import { config, redact } from "./config.js";
import { db, kvGet, kvSet, logEvent } from "./db.js";
import { askClaude, autoOn } from "./ai.js";
import { queueSend, ttLeft, isTT, processQueue, setFinalFailHandler } from "./send.js";
import { cardMsg, khoCon, khoAll, blList } from "./shop.js";
import { fromPage, msgText } from "./pancake.js";

const H48 = 48 * 3600e3;
const tags = () => kvGet("tags", {}) || {};
const setTag = (k, cid, v) => { const t = tags(); t[k] = { ...(t[k] || {}) }; if (v == null) delete t[k][cid]; else t[k][cid] = v; kvSet("tags", t); };

export async function tg(text) {
  if (!config.tgToken || !config.tgChat) return false;
  const body = JSON.stringify({ chat_id: config.tgChat, text: (config.mode === "live" ? "" : "🧪 [MÁY CHỦ TẬP DƯỢT — chưa gửi khách] ") + String(text).slice(0, 3500) });
  let last = "";
  for (let i = 0; i < 4; i++) {          // 11/12: mạng tới Telegram chập chờn ("fetch failed") -> thử lại 4 lần
    try {
      const r = await fetch(`${config.tgBase}/bot${config.tgToken}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(20000) });
      if (r.ok) return true;
      last = `HTTP ${r.status}`; if (r.status < 500 && r.status !== 429) break;
    } catch (e) { last = `${e.message}${e.cause?.code ? " " + e.cause.code : ""}`; }
    await new Promise(ok => setTimeout(ok, [2000, 5000, 15000][i] || 0));
  }
  logEvent("tg_error", redact(last)); return false;
}

setFinalFailHandler((d, why) => tg(`⚠️ GỬI LỖI — khách CHƯA nhận: ${d.name || ""}\n${String(d.final || "").slice(0, 120)}${d.imgs && d.imgs !== "[]" ? " +ảnh" : ""}\nLý do: ${String(why).slice(0, 160)}\nMở app → lọc "⚠️ Gửi lỗi" → gửi lại.`));

const convMsgs = cid => db.prepare("SELECT id, from_page, text, imgs, at, vid FROM msgs WHERE conv_id=? ORDER BY at").all(cid).map(m => ({ id: m.id, me: !!m.from_page, t: m.text, img: m.imgs, at: m.at, vid: m.vid }));
// khách gửi video của shop -> ghi rõ máy nào để AI biết khách hỏi đúng chiếc đó
export function vidNote(vid) {
  if (!vid) return "";
  const kho = khoAll();
  return String(vid).split(",").filter(Boolean).map(id => { const k = kho.find(k => (k.vids || []).includes(id));
    return k ? ` [khách gửi VIDEO của shop = máy số ${k.so || "?"}: ${[k.doi, k.size ? k.size + "mm" : "", k.mau].filter(Boolean).join(" ")}${k.status === "ban" ? " (ĐÃ BÁN)" : ""} — khách đang hỏi đúng chiếc này]`
      : ` [khách gửi video TikTok mã ${id} — chưa khớp máy nào trong Kho, hỏi lại khách chiếc nào hoặc chuyển Khánh]`; }).join("");
}
const skipPending = cid => db.prepare("UPDATE drafts SET status='skipped' WHERE conv_id=? AND status='pending'").run(cid);

// Khánh có đang tự nói chuyện với khách này không (48h): tin shop không do máy chủ tự gửi
export function khanhActive(cid) {
  const since = Date.now() - H48;
  if (db.prepare("SELECT 1 FROM drafts WHERE conv_id=? AND status='sent' AND auto=0 AND asked_at>?").get(cid, since)) return true;
  const autoTexts = new Set(db.prepare("SELECT final FROM drafts WHERE conv_id=? AND auto=1 AND status IN ('sent','shadow')").all(cid).map(d => String(d.final || "").replace(/\s+/g, " ").trim()));
  return db.prepare("SELECT text FROM msgs WHERE conv_id=? AND from_page=1 AND at>?").all(cid, since)
    .some(m => m.text && ![...autoTexts].some(a => a && (a.includes(m.text.replace(/\s+/g, " ").trim()) || m.text.includes(a.slice(0, 40)))));
}

function insertDraft(o) {
  const now = Date.now();
  const row = { id: "n" + now + Math.random().toString(36).slice(2, 6), status: "pending", kind: "text", at: now, imgs: "[]", ...o };
  const k = Object.keys(row);
  db.prepare(`INSERT INTO drafts(${k.join(",")}) VALUES(${k.map(() => "?").join(",")})`).run(...k.map(x => row[x] ?? null));
  return row.id;
}

// ---- bình luận
export function onComment(pg, c, last) {
  const cid = String(c.id);
  if (db.prepare("SELECT 1 FROM drafts WHERE conv_id=? AND kind='comment' AND msg_id=? AND status IN ('send_requested','sending','sent','shadow')").get(cid, String(last.id))) return;
  const bl = blList(), n = kvGet("blRR", 0) || 0; kvSet("blRR", n + 1);
  queueSend({ page_id: pg.page_id, conv_id: cid, type: "COMMENT", name: c.customers?.[0]?.name || last.from?.name || "", msg_id: String(last.id), kind: "comment", final: bl[n % bl.length], auto: true, why: "Trả lời bình luận (xoay vòng)" });
}

// ---- tin nhắn: hàng đợi soạn AI (mỗi khách chỉ giữ tin mới nhất)
const queue = new Map(); let working = false;
export function onInbox(pg, c, lastId) { queue.set(String(c.id), { pg, c, lastId: String(lastId) }); work(); }

async function work() {
  if (working) return; working = true;
  try {
    while (queue.size) {
      const [cid, j] = queue.entries().next().value; queue.delete(cid);
      try { await handleInbox(j.pg, j.c, j.lastId); }
      catch (e) {
        logEvent("ai_error", `${cid}: ${redact(e.message)}`);
        if (e.code === "rate_limited") { await new Promise(r => setTimeout(r, 60e3)); queue.set(cid, j); }
      }
    }
  } finally { working = false; }
}

async function handleInbox(pg, c, lastId) {
  const cid = String(c.id), pid = pg.page_id, type = String(c.type || "INBOX").toUpperCase();
  const msgs = convMsgs(cid);
  const last = msgs[msgs.length - 1];
  if (!last || last.me || last.id !== lastId) return;            // shop đã trả lời / khách nhắn thêm (sẽ có lượt mới)
  const name = c.customers?.[0]?.name || "Khách";
  const chat = msgs.slice(-20).map(m => `${m.me ? "SHOP" : "KHÁCH"}: ${m.t}${m.img ? ` [gửi ${m.img} ảnh]` : ""}${m.me ? "" : vidNote(m.vid)}`);
  const out = await askClaude(chat);
  if (!out) return;                                               // chưa có khoá API
  const now2 = convMsgs(cid); if (now2[now2.length - 1]?.id !== lastId) return;   // trong lúc soạn đã có tin mới
  skipPending(cid);
  const base = { page_id: pid, conv_id: cid, type, name, msg_id: lastId, ai_draft: out.tra_loi || "", need: JSON.stringify(out.nhu_cau || {}), loai: ["mua", "ban"].includes(out.loai_khach) ? out.loai_khach : "", phase: out.giai_doan || "" };
  const active = khanhActive(cid), t = tags();
  const handed = t.handoff?.[cid] && Date.now() - new Date(t.handoff[cid]).getTime() < H48;
  const tt = isTT(pid, type), left = tt ? ttLeft(cid) : 99;

  // 1) biết chắc khách hỏi máy số nào, LẦN HỎI ĐẦU (shop chưa trả lời 24h, chưa gửi thẻ máy đó) -> tự gửi thẻ máy (Khánh 08/12)
  const so = String(out.may_chinh_xac || "").trim(), km = so && !out.chuyen_khanh ? khoCon().find(k => String(k.so) === so) : null;
  if (km && config.autoSend) {
    const shop24 = msgs.some(m => m.me && Date.now() - m.at < 24 * 3600e3) || db.prepare("SELECT 1 FROM drafts WHERE conv_id=? AND status IN ('sent','send_requested','sending','shadow') AND asked_at>?").get(cid, Date.now() - 24 * 3600e3);
    const sentCard = db.prepare("SELECT 1 FROM drafts WHERE conv_id=? AND card_so=? AND status<>'skipped'").get(cid, String(km.so));
    if (!shop24 && !sentCard && left > 1 + (km.anh || []).length) {
      const lan2 = !!db.prepare("SELECT 1 FROM drafts WHERE conv_id=? AND kind='card' AND status IN ('sent','shadow')").get(cid);
      queueSend({ ...base, kind: "card", card_so: String(km.so), final: cardMsg(km, msgs, name, lan2), imgs: (km.anh || []).slice(0, 6), auto: true, why: `Tự gửi thẻ máy số ${so} (khách hỏi đúng máy này)` });
      return;
    }
  }
  // 2) giai đoạn khám phá -> tự gửi NGAY
  const ph = String(out.giai_doan || ""), txt = String(out.tra_loi || "").trim();
  if (ph === "du_thong_tin") {
    setTag("handoff", cid, new Date().toISOString());
    tg(`✅ ${out.loai_khach === "ban" ? "KHÁCH BÁN" : "KHÁCH MUA"} ĐỦ THÔNG TIN · ${name} (${pg.name})\n${String(out.ly_do || "").slice(0, 300)}\nVào nhắn chốt nhé.`);
  } else if (txt && !out.chuyen_khanh && ["kham_pha", "tu_choi_thu"].includes(ph) && !active && !handed && left > 1 && config.autoSend && kvGet("autoDiscover", true) !== false) {
    queueSend({ ...base, kind: "text", final: txt, auto: true, why: ph === "tu_choi_thu" ? "Tự từ chối thu (pin dưới 90%)" : "Tự hỏi nhu cầu (giai đoạn khám phá)" });
    return;
  }
  // 3) nháp chờ Khánh (có thể hẹn tự gửi sau N phút nếu khớp tình huống Khánh đã dạy)
  const r = autoOn().find(x => x.id === String(out.tu_gui || "").trim());
  const plan = config.autoSend && r && !out.chuyen_khanh && txt && !active && !handed ? { auto_rule: r.id, auto_at: Date.now() + config.autoWaitMin * 60e3 } : {};
  insertDraft({ ...base, draft: txt, hand: out.chuyen_khanh ? 1 : 0, why: out.ly_do || "", ...plan });
  if (out.chuyen_khanh && ph !== "du_thong_tin") tg(`👋 CHUYỂN KHÁNH · ${name} (${pg.name})\n${String(out.ly_do || "").slice(0, 300)}`);
}

// ---- nháp hẹn giờ tự gửi
export function autoDue() {
  if (!config.autoSend) return;
  for (const d of db.prepare("SELECT * FROM drafts WHERE status='pending' AND auto_at IS NOT NULL AND auto_at<=? AND (auto_off IS NULL OR auto_off='')").all(Date.now())) {
    const msgs = convMsgs(d.conv_id), last = msgs[msgs.length - 1];
    const off = why => db.prepare("UPDATE drafts SET auto_at=NULL, auto_off=? WHERE id=?").run(why, d.id);
    if (!last || last.me || last.id !== d.msg_id) { off("Khánh đã trả lời / khách nhắn thêm"); continue; }
    if (isTT(d.page_id, d.type) && ttLeft(d.conv_id) <= 1) { off("TikTok sắp hết lượt 10 tin"); continue; }
    if (!autoOn().some(r => r.id === d.auto_rule)) { off("Tình huống đã tắt"); continue; }
    db.prepare("UPDATE drafts SET status='send_requested', final=draft, auto=1, asked_at=?, why=? WHERE id=?").run(Date.now(), `Tự gửi sau ${config.autoWaitMin} phút: ${d.auto_rule}`, d.id);
    const list = (kvGet("auto", []) || []).map(x => x.id === d.auto_rule ? { ...x, n: (+x.n || 0) + 1 } : x); kvSet("auto", list);
    tg(`🤖 Đã tự gửi cho ${d.name}: ${String(d.draft).slice(0, 200)}`);
  }
  processQueue();
}

// gọi từ poller khi thấy tin khách mới (không gọi lúc nạp dữ liệu lần đầu)
export function onNewCustomerMessage(pg, c, msgs) {
  const last = msgs[msgs.length - 1];
  if (!last || fromPage(last, pg.page_id)) return;
  if (String(c.type || "").toUpperCase() === "COMMENT") return onComment(pg, c, last);
  try { tgHot(pg, c, msgs); } catch {}
  onInbox(pg, c, last.id);
}

// ---- 14/12 (giống Mac): báo Telegram khi khách NÓNG — đang chốt (lấy/chốt/ship/ck/sđt…) hoặc khách trả lời lại sau khi shop đã nhắn
export const HOT_RE = /(^|[^\p{L}])(lấy|chốt|ship|gửi về|ck|chuyển khoản|stk|số tk|cọc|qua lấy|qua shop|địa chỉ|đ\/c)(?=$|[^\p{L}])|0\d{9}/iu;
function tgHot(pg, c, msgs) {
  const cid = String(c.id), last = msgs[msgs.length - 1], t = tags();
  if (t.mute?.[cid]) return;
  const sent = kvGet("tgHot", {}) || {};
  if (sent[cid] === String(last.id)) return;
  let i = msgs.length - 1; const run = [];
  while (i >= 0 && !fromPage(msgs[i], pg.page_id)) run.push(msgText(msgs[i--]));
  const hot = HOT_RE.test(run.join(" ")), back = i >= 0;
  if (!hot && !back) return;
  sent[cid] = String(last.id); const ks = Object.keys(sent); if (ks.length > 3000) for (const k of ks.slice(0, 1000)) delete sent[k];
  kvSet("tgHot", sent);
  const name = c.customers?.[0]?.name || last.from?.name || "";
  tg(`${hot ? "🔥 ĐANG CHỐT" : "🔥 Khách trả lời lại"} · ${name} (${pg.name})\n"${String(msgText(last) || "[ảnh]").slice(0, 200)}"`);
}
