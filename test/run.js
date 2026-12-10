// Chạy thử toàn bộ máy chủ với một Pancake GIẢ (không gọi Pancake thật, không cần token thật).
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const now = Date.now();
const iso = ms => new Date(ms).toISOString().replace("Z", "").slice(0, 19);   // Pancake: UTC, không có "Z"
const PID = "page1";
const convs = [
  { id: "c1", type: "INBOX", customers: [{ name: "Lan" }], updated_at: "1" },
  { id: "c2", type: "COMMENT", post_id: "p9", customers: [{ name: "Tú" }], updated_at: "1" }
];
const msgs = {
  c1: [{ id: "m1", from: { id: "u1" }, message: "giá bn e", inserted_at: iso(now - 600e3) },
       { id: "m2", from: { id: PID }, message: "Dạ 8tr5 ạ", inserted_at: iso(now - 540e3) }],
  c2: [{ id: "x1", from: { id: "u2" }, message: "xin giá", inserted_at: iso(now - 3600e3) }]
};
let calls = 0;
const fake = createServer((req, res) => {
  calls++;
  const u = new URL(req.url, "http://x");
  assert.ok(!/reply_inbox|reply_comment/.test(req.url), "giai đoạn 1 không được gửi tin");
  assert.equal(req.method, "GET", "giai đoạn 1 chỉ được đọc (GET)");
  const m = u.pathname.match(/conversations\/([^/]+)\/messages/);
  res.setHeader("content-type", "application/json");
  if (m) return res.end(JSON.stringify({ messages: msgs[m[1]] || [] }));
  if (u.pathname.endsWith("/conversations")) {
    if (u.pathname.includes("/v1/") && u.searchParams.get("page_number") !== "1") return res.end(JSON.stringify({ conversations: [] }));
    return res.end(JSON.stringify({ conversations: convs }));
  }
  res.end("{}");
});
await new Promise(r => fake.listen(0, r));

process.env.PANCAKE_BASE = `http://127.0.0.1:${fake.address().port}`;
process.env.PAGES = JSON.stringify([{ name: "TikTok thử", page_id: PID, token: "SECRET-TOKEN-123" }]);
process.env.ADMIN_PASS = "matkhau";
process.env.WEBHOOK_KEY = "hk";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "tm-"));
process.env.NO_AUTOSTART = "1";
process.env.PORT = "0";

const { tick, status } = await import("../src/poller.js");
const { auditComments } = await import("../src/audit.js");
const { server, stats } = await import("../src/server.js");
const { db } = await import("../src/db.js");

await tick();                                              // lần đầu: nạp dữ liệu cũ
assert.equal(db.prepare("SELECT COUNT(*) n FROM msgs").get().n, 3);
assert.equal(status.errors, 0);

// khách nhắn tin mới -> máy chủ phải thấy và đo được độ trễ phát hiện
msgs.c1.push({ id: "m3", from: { id: "u1" }, message: "ship HN k e", inserted_at: iso(Date.now() - 4000) });
convs[0].updated_at = "2";
await tick();
const m3 = db.prepare("SELECT * FROM msgs WHERE id='m3'").get();
assert.ok(m3 && m3.found_at >= m3.at, "phải lưu tin mới m3");
const s = stats();
assert.ok(s.detectN >= 1, "phải đo được độ trễ phát hiện");
assert.ok(s.days[0].waitMedian === 60e3, "khách Lan chờ 1 phút");

// đối soát bình luận: 1 bình luận, chưa ai trả lời
const a = await auditComments(7);
assert.equal(a.pages[0].comments, 1); assert.equal(a.pages[0].missLast, 1); assert.equal(a.pages[0].replied, 0);

// trang web: không có mật khẩu -> 401; có -> thấy số; token không bao giờ lộ ra
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
assert.equal((await fetch(base + "/")).status, 401);
const html = await (await fetch(base + "/", { headers: { authorization: "Basic " + Buffer.from("k:matkhau").toString("base64") } })).text();
assert.ok(html.includes("Đối soát bình luận") && html.includes("Tú"));
assert.ok(!html.includes("SECRET-TOKEN-123"), "không được lộ token");
assert.equal((await fetch(base + "/health")).status, 200);
assert.equal((await fetch(base + "/webhook/pancake", { method: "POST", body: "{}" })).status, 403);
assert.equal((await fetch(base + "/webhook/pancake?k=hk", { method: "POST", body: JSON.stringify({ event_type: "messaging" }) })).status, 200);
assert.equal(stats().hooks.n, 1);

console.log(`OK — ${calls} lần gọi Pancake giả, toàn bộ là đọc (GET), không gửi tin nào.`);
server.close(); fake.close();
