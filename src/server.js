import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { config, redact } from "./config.js";
import { db, logEvent } from "./db.js";
import { start, status } from "./poller.js";
import { auditComments, auditState, scheduleAudit } from "./audit.js";

const BUILD = "s1-1012";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const vnDay = ms => new Date(ms + config.tz * 60e3).toISOString().slice(0, 10);
const vnTime = ms => ms ? new Date(ms + config.tz * 60e3).toISOString().slice(11, 16) + " " + new Date(ms + config.tz * 60e3).toISOString().slice(8, 10) + "/" + new Date(ms + config.tz * 60e3).toISOString().slice(5, 7) : "—";
const median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const dur = ms => ms == null ? "—" : ms < 60e3 ? Math.round(ms / 1000) + " giây" : ms < 3600e3 ? Math.round(ms / 60e3) + " phút" : (ms / 3600e3).toFixed(1) + " giờ";

function authOk(req) {
  if (!config.adminPass) return false;
  const h = req.headers.authorization || "";
  if (!h.startsWith("Basic ")) return false;
  const pass = Buffer.from(h.slice(6), "base64").toString().split(":").slice(1).join(":");
  const a = Buffer.from(pass), b = Buffer.from(config.adminPass);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function stats() {
  const now = Date.now(), d7 = now - 7 * 864e5;
  const rows = db.prepare(`SELECT m.id, m.conv_id, m.from_page, m.at, m.found_at, c.type FROM msgs m JOIN convs c ON c.id = m.conv_id WHERE m.at >= ? ORDER BY m.conv_id, m.at`).all(d7);
  const days = {};
  const dayRow = k => (days[k] ??= { day: k, inbox: 0, cmt: 0, people: new Set(), shop: 0, waits: [], noReply: 0 });
  const detect = [];
  // tính trước "tin shop kế tiếp trong cùng cuộc" cho mỗi tin (quét ngược 1 lượt, không lặp lồng)
  const nextShop = new Array(rows.length).fill(null);
  for (let i = rows.length - 1, nx = null, conv = null; i >= 0; i--) {
    if (rows[i].conv_id !== conv) { conv = rows[i].conv_id; nx = null; }
    nextShop[i] = nx;
    if (rows[i].from_page) nx = rows[i].at;
  }
  let prev = null;
  // theo từng cuộc: tin khách -> tin shop kế tiếp = thời gian khách phải chờ
  for (let i = 0; i < rows.length; i++) {
    const m = rows[i], d = dayRow(vnDay(m.at));
    if (m.from_page) { d.shop++; prev = m; continue; }
    if (m.type === "COMMENT") d.cmt++; else d.inbox++;
    d.people.add(m.conv_id);
    if (m.found_at > m.at && now - m.at < 864e5) detect.push(m.found_at - m.at);
    // chỉ tính chờ cho tin khách đầu tiên của 1 lượt (bỏ qua tin khách nhắn liên tiếp)
    if (prev && prev.conv_id === m.conv_id && !prev.from_page) { prev = m; continue; }
    const next = nextShop[i];
    if (next != null) d.waits.push(next - m.at);
    else if (now - m.at > 30 * 60e3) d.noReply++;
    prev = m;
  }
  const list = Object.values(days).sort((a, b) => b.day.localeCompare(a.day)).map(d => ({
    day: d.day, inbox: d.inbox, cmt: d.cmt, people: d.people.size, shop: d.shop, waitMedian: median(d.waits), noReply: d.noReply
  }));
  const convs = db.prepare("SELECT COUNT(*) n FROM convs").get().n, msgs = db.prepare("SELECT COUNT(*) n FROM msgs").get().n;
  const hooks = db.prepare("SELECT COUNT(*) n, MAX(at) last FROM events WHERE kind='webhook'").get();
  return { build: BUILD, now, convs, msgs, detectMedian: median(detect), detectN: detect.length, days: list, hooks, poll: status, audit: auditState };
}

function page(s) {
  const P = Object.values(s.poll.pages);
  const A = s.audit;
  const ev = db.prepare("SELECT kind, at, info FROM events ORDER BY id DESC LIMIT 15").all();
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>T&amp;M máy chủ</title><meta http-equiv="refresh" content="60">
<style>body{font:15px/1.5 system-ui,-apple-system,sans-serif;margin:16px;color:#1d2433;background:#f6f7f9}h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:22px 0 8px}
.k{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.k div{background:#fff;border-radius:10px;padding:10px 12px;border:1px solid #e3e6ec}.k b{display:block;font-size:22px}
table{border-collapse:collapse;width:100%;background:#fff;border-radius:10px;overflow:hidden;border:1px solid #e3e6ec}th,td{padding:7px 9px;border-bottom:1px solid #eef0f4;text-align:left;font-size:14px}th{background:#f0f2f6}
.bad{color:#b42318}.ok{color:#067647}.m{color:#667085;font-size:13px}</style></head><body>
<h1>T&amp;M Agent · máy chủ (giai đoạn 1: chỉ đọc)</h1>
<div class="m">Bản ${esc(s.build)} · cập nhật ${esc(vnTime(s.now))} · trang tự làm mới mỗi phút · máy chủ KHÔNG gửi gì cho khách</div>
<h2>Tình trạng</h2><div class="k">
<div><b class="${s.poll.running && s.now - s.poll.lastPollAt < 120e3 ? "ok" : "bad"}">${s.poll.running ? "Đang chạy" : "Đang dừng"}</b>Lần đọc gần nhất ${esc(vnTime(s.poll.lastPollAt))} (${esc(dur(s.poll.lastPollMs))})</div>
<div><b>${esc(dur(s.detectMedian))}</b>Phát hiện tin khách mới (trung vị 24h, ${s.detectN} tin)</div>
<div><b>${s.convs}</b>Cuộc trò chuyện đã lưu</div>
<div><b>${s.msgs}</b>Tin đã lưu</div>
<div><b>${s.hooks.n}</b>Webhook Pancake nhận được${s.hooks.last ? " · lần cuối " + esc(vnTime(s.hooks.last)) : ""}</div>
</div>
${P.map(p => `<div class="m">${esc(p.name)}: đọc ${p.ok} lần · lỗi ${p.err}${p.lastError ? ` · <span class="bad">${esc(p.lastError)}</span>` : ""}</div>`).join("")}
<h2>Theo ngày (giờ Việt Nam)</h2>
<table><tr><th>Ngày</th><th>Tin nhắn khách</th><th>Bình luận</th><th>Số khách</th><th>Shop trả lời</th><th>Khách chờ (trung vị)</th><th>Chưa ai trả lời &gt;30 phút</th></tr>
${s.days.map(d => `<tr><td>${esc(d.day.slice(8, 10) + "/" + d.day.slice(5, 7))}</td><td>${d.inbox}</td><td>${d.cmt}</td><td>${d.people}</td><td>${d.shop}</td><td>${esc(dur(d.waitMedian))}</td><td class="${d.noReply ? "bad" : ""}">${d.noReply}</td></tr>`).join("") || `<tr><td colspan="7">Chưa có dữ liệu</td></tr>`}
</table>
<div class="m">Số liệu tính từ lúc máy chủ bắt đầu chạy; những ngày trước đó có thể thiếu.</div>
<h2>Đối soát bình luận với Pancake</h2>
${A ? A.pages.map(p => `<div class="k"><div><b>${p.convs}</b>Cuộc bình luận (${A.days} ngày)</div><div><b>${p.comments}</b>Câu bình luận</div><div><b class="ok">${p.replied}</b>Đã trả lời</div><div><b class="${p.missLast ? "bad" : "ok"}">${p.missLast}</b>Còn sót</div></div>
${p.miss.length ? `<table><tr><th>Khách</th><th>Bình luận</th><th>Lúc</th></tr>${p.miss.slice(0, 50).map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.t)}</td><td>${esc(vnTime(x.at))}</td></tr>`).join("")}</table>` : ""}`).join("")
    + `<div class="m">${A.done ? "Xong" : A.error ? "Lỗi: " + esc(A.error) : "Đang chạy…"} · bắt đầu ${esc(vnTime(A.at))}</div>` : `<div class="m">Chưa chạy (tự chạy sau khi máy chủ bật 1 phút).</div>`}
<form method="post" action="/audit"><button>Đối soát lại ngay</button></form>
<h2>Nhật ký gần đây</h2><table>${ev.map(e => `<tr><td class="m">${esc(vnTime(e.at))}</td><td>${esc(e.kind)}</td><td>${esc(e.info)}</td></tr>`).join("")}</table>
</body></html>`;
}

const readBody = req => new Promise((ok, no) => { let n = 0; const ch = []; req.on("data", c => { n += c.length; if (n > 1e6) { no(new Error("too big")); req.destroy(); } else ch.push(c); }); req.on("end", () => ok(Buffer.concat(ch).toString())); req.on("error", no); });

export const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  try {
    if (url.pathname === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true, build: BUILD, lastPollAt: status.lastPollAt, pages: config.pages.length }));
    }
    // Pancake báo tin mới (thử xem gói Pancake có webhook không). Chỉ ghi nhận, chưa xử lý.
    if (url.pathname === "/webhook/pancake" && req.method === "POST") {
      if (!config.webhookKey || url.searchParams.get("k") !== config.webhookKey) { res.writeHead(403); return res.end("forbidden"); }
      const body = await readBody(req);
      let info = "";
      try { const j = JSON.parse(body); info = `keys=${Object.keys(j).join(",")} event=${j.event_type || j.type || j.event || ""}`; } catch { info = "không phải JSON, dài " + body.length; }
      logEvent("webhook", redact(info));
      res.writeHead(200, { "content-type": "application/json" }); return res.end('{"success":true}');
    }
    if (!authOk(req)) {
      res.writeHead(401, { "WWW-Authenticate": 'Basic realm="TM Agent", charset="UTF-8"' });
      return res.end("Cần mật khẩu");
    }
    if (url.pathname === "/audit" && req.method === "POST") { auditComments(); res.writeHead(303, { location: "/" }); return res.end(); }
    if (url.pathname === "/api/stats") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify(stats())); }
    if (url.pathname === "/") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(page(stats())); }
    res.writeHead(404); res.end("không có");
  } catch (e) {
    res.writeHead(500); res.end("lỗi: " + redact(e.message));
  }
});

if (process.env.NO_AUTOSTART !== "1") {
  if (!config.adminPass) console.warn("Chưa đặt ADMIN_PASS: trang số liệu sẽ khoá hoàn toàn.");
  if (!config.pages.length) console.warn("Chưa đặt PAGES: máy chủ không đọc trang nào.");
  server.listen(config.port, () => console.log(`T&M Agent máy chủ ${BUILD} chạy ở cổng ${config.port}, ${config.pages.length} trang, đọc mỗi ${config.pollSec}s`));
  start();
  scheduleAudit();
}
