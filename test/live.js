// Thử chế độ GỬI THẬT với Pancake + Claude + Telegram GIẢ. Kiểm tra đúng luật Khánh đã chốt.
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const PID = "ttm_page1", ZPID = "pzl_page2";
const iso = ms => new Date(ms).toISOString().replace("Z", "").slice(0, 19);
const now = Date.now();
const convs = { [PID]: [], [ZPID]: [] };
const msgs = {};
const posts = [], uploads = [], tgs = [];
let aiOut = {};
const conv = (pid, id, type, name) => { const c = { id, type, customers: [{ name }], updated_at: "0", post_id: type === "COMMENT" ? "p1" : undefined }; convs[pid].push(c); msgs[id] = []; return c; };
const say = (c, who, text, ago = 0) => { msgs[c.id].push({ id: c.id + "-" + msgs[c.id].length, from: { id: who }, message: text, inserted_at: iso(Date.now() - ago) }); c.updated_at = String(Date.now() + Math.random()); };

const fake = createServer(async (req, res) => {
  const u = new URL(req.url, "http://x"); let body = ""; for await (const ch of req) body += ch;
  res.setHeader("content-type", "application/json");
  if (u.pathname === "/v1/messages") { globalThis.lastAI = body; return res.end(JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ tra_loi: "cậu mua tay nam hay tay nữ đeo đó?", chuyen_khanh: false, ly_do: "x", loai_khach: "mua", nhu_cau: {}, goi_y_so: [], may_chinh_xac: "", giai_doan: "kham_pha", tu_gui: "", ...aiOut }) }], usage: { input_tokens: 100, cache_read_input_tokens: 5000, output_tokens: 50 } })); }
  if (u.pathname.includes("/sendMessage")) { tgs.push(JSON.parse(body).text); return res.end('{"ok":true}'); }
  if (u.pathname.endsWith("/upload_contents")) { uploads.push(body.length); return res.end(JSON.stringify({ success: true, id: "CID" + uploads.length })); }
  const mm = u.pathname.match(/pages\/([^/]+)\/conversations\/([^/]+)\/messages/);
  if (mm && req.method === "POST") {
    const b = JSON.parse(body); posts.push({ conv: decodeURIComponent(mm[2]), ...b });
    msgs[decodeURIComponent(mm[2])].push({ id: "s" + posts.length, from: { id: decodeURIComponent(mm[1]) }, message: b.message || "[ảnh]", inserted_at: iso(Date.now()) });
    return res.end('{"success":true}');
  }
  if (mm) return res.end(JSON.stringify({ messages: msgs[decodeURIComponent(mm[2])] || [] }));
  const pm = u.pathname.match(/pages\/([^/]+)\/conversations$/);
  if (pm) return res.end(JSON.stringify({ conversations: u.searchParams.get("page_number") > 1 ? [] : convs[decodeURIComponent(pm[1])] || [] }));
  res.end("{}");
});
await new Promise(r => fake.listen(0, r));
const base = `http://127.0.0.1:${fake.address().port}`;
Object.assign(process.env, { PANCAKE_BASE: base, CLAUDE_BASE: base, TG_BASE: base, ANTHROPIC_API_KEY: "sk-ant-test", TG_TOKEN: "1:x", TG_CHAT: "9", MODE: "live", AUTO_SEND: "on",
  PAGES: JSON.stringify([{ name: "TikTok", page_id: PID, token: "TK1" }, { name: "Zalo", page_id: ZPID, token: "TK2" }]), ADMIN_PASS: "pw", SYNC_KEY: "sk", DATA_DIR: mkdtempSync(join(tmpdir(), "tm-")), NO_AUTOSTART: "1" });

const { tick } = await import("../src/poller.js");
const { db, kvSet } = await import("../src/db.js");
const { processQueue } = await import("../src/send.js");
const { server } = await import("../src/server.js");
const wait = ms => new Promise(r => setTimeout(r, ms));
const settle = async () => { for (let i = 0; i < 30; i++) { await wait(50); await processQueue(); } };

// khách cũ có sẵn trước khi máy chủ chạy -> KHÔNG được trả lời
const old = conv(PID, "old", "INBOX", "Khách cũ"); say(old, "u0", "giá bn", 3600e3);
await tick(); await settle();
assert.equal(posts.length, 0, "không trả lời tin cũ lúc nạp lần đầu");

// 1) bình luận mới -> trả lời bằng câu xoay vòng
const cm = conv(PID, "cm1", "COMMENT", "Tú"); say(cm, "u1", "xin giá");
await tick(); await settle();
assert.equal(posts.at(-1).action, "reply_comment"); assert.ok(/shop/i.test(posts.at(-1).message));

// 2) khách nhắn mới, AI ở giai đoạn khám phá -> tự gửi ngay
const a = conv(PID, "a1", "INBOX", "Lan"); say(a, "u2", "còn máy không shop");
await tick(); await wait(200); await settle();
assert.equal(posts.at(-1).conv, "a1"); assert.equal(posts.at(-1).message, "cậu mua tay nam hay tay nữ đeo đó?");

// 3) khách trả lời đủ -> du_thong_tin: KHÔNG gửi, báo Telegram, đánh dấu handoff
aiOut = { giai_doan: "du_thong_tin", chuyen_khanh: true, ly_do: "ĐỦ NHU CẦU: tay nữ, 9tr", tra_loi: "c đợi tớ xíu nhaa" };
const before = posts.length; say(a, "u2", "tay nữ tầm 9tr");
await tick(); await wait(200); await settle();
assert.equal(posts.length, before, "đủ thông tin thì không tự gửi");
assert.ok(tgs.some(t => t.includes("ĐỦ THÔNG TIN")), "phải báo Telegram");
assert.ok(db.prepare("SELECT 1 FROM drafts WHERE conv_id='a1' AND status='pending'").get());

// 4) sau handoff, khách nhắn tiếp ở giai đoạn khám phá -> agent vẫn KHÔNG tự gửi (để Khánh)
aiOut = {}; say(a, "u2", "có ship ko");
await tick(); await wait(200); await settle();
assert.equal(posts.length, before, "đã chuyển Khánh thì agent không chen vào");

// 5) Khánh gửi từ app (API) -> gửi; "dạy:" thì KHÔNG gửi
const login = await fetch(`http://127.0.0.1:${(await new Promise(r => server.listen(0, () => r(server.address())))).port}/health`);
const H = `http://127.0.0.1:${server.address().port}`, auth = { authorization: "Basic " + Buffer.from("k:pw").toString("base64"), "content-type": "application/json" };
let r = await fetch(H + "/api/send", { method: "POST", headers: auth, body: JSON.stringify({ conv_id: "a1", text: "dạy: luôn hỏi tay trước" }) });
assert.equal((await r.json()).note.includes("bài dạy"), true); await settle(); assert.equal(posts.length, before);
r = await fetch(H + "/api/send", { method: "POST", headers: auth, body: JSON.stringify({ conv_id: "a1", text: "Chiếc S10 nữ 8tr5 c nhé" }) }); await settle();
assert.equal(posts.at(-1).message, "Chiếc S10 nữ 8tr5 c nhé");

// 6) nhập dữ liệu từ Mac (SYNC_KEY), rồi gửi thẻ máy có 2 ảnh
assert.equal((await fetch(H + "/import/data", { method: "POST", body: "{}" })).status, 403);
await fetch(H + "/import/img?id=A1", { method: "POST", headers: { "x-sync-key": "sk", "content-type": "image/jpeg" }, body: Buffer.alloc(1000, 1) });
await fetch(H + "/import/img?id=A2", { method: "POST", headers: { "x-sync-key": "sk", "content-type": "image/jpeg" }, body: Buffer.alloc(1000, 2) });
r = await fetch(H + "/import/data", { method: "POST", headers: { "x-sync-key": "sk" }, body: JSON.stringify({ kho: [{ id: "k1", so: "12", doi: "Series 10", size: "42", mau: "nhôm hồng", pin: "100", bh: "", gia: 8500000, status: "con", anh: ["A1", "A2"], vids: ["7716123681663061268"] }, { id: "k2", so: "", doi: "Ultra 2", size: "49", mau: "titan đen", pin: "100", bh: "", gia: 15500000, status: "con", anh: ["A1"] }], bl: ["Ib shop nha ạ"], kien_thuc: "LUẬT THỬ" }) });
assert.ok((await r.json()).ok);
const z = conv(ZPID, "z1", "INBOX", "Ba Khang"); say(z, "u9", "a xem máy nào", 60e3); await tick(); await settle();
r = await fetch(H + "/api/card", { method: "POST", headers: auth, body: JSON.stringify({ conv_id: "z1", so: "12" }) }); await settle();
const zp = posts.filter(p => p.conv === "z1");
assert.ok(zp.some(p => /8tr5/.test(p.message || "") && /anh/.test(p.message)), "thẻ máy xưng anh khi khách tự xưng a");
assert.equal(zp.filter(p => p.content_ids).length, 2, "gửi đủ 2 ảnh");
// 13/12: máy CHƯA có "Số" vẫn phải gửi được thẻ (app gửi id máy)
const nz = posts.length;
r = await fetch(H + "/api/card", { method: "POST", headers: auth, body: JSON.stringify({ conv_id: "z1", so: "k2" }) }); assert.equal(r.status, 200, "thẻ máy không Số: " + (await r.clone().text())); await settle();
assert.ok(posts.slice(nz).some(p => /15tr5/.test(p.message || "")), "gửi chữ thẻ Ultra 2");
assert.ok(posts.slice(nz).some(p => p.content_ids), "gửi ảnh thẻ Ultra 2");

// 7) TikTok: không vượt 10 tin khi khách chưa trả lời
const t = conv(PID, "t1", "INBOX", "Tiktoker"); say(t, "u8", "hi", 60e3); await tick(); await settle();
for (let i = 0; i < 12; i++) await fetch(H + "/api/send", { method: "POST", headers: auth, body: JSON.stringify({ conv_id: "t1", text: "tin " + i }) });
await settle(); await tick(); await settle();
const shopT = msgs.t1.filter(m => m.from.id === PID).length;
assert.ok(shopT <= 10, "TikTok tối đa 10 tin, đã gửi " + shopT);

// 8) khách gửi video của shop -> AI được báo đúng máy
const v = conv(PID, "v1", "INBOX", "Video Khách"); msgs.v1.push({ id: "v1-0", from: { id: "u7" }, message: "", attachments: [{ type: "video", payload: { url: "https://www.tiktok.com/player/v1/7716123681663061268?x=1" } }], inserted_at: iso(Date.now()) });
say(v, "u7", "E xin giá ạ"); await tick(); await wait(300); await settle();
assert.ok(String(globalThis.lastAI).includes("máy số 12"), "AI phải biết khách gửi video máy số 12");

// 9) quét bù bình luận 72h (giống Mac "BÙ BL"): bình luận chưa ai trả lời -> trả lời đúng 1 lần
const { catchUp } = await import("../src/poller.js");
const cb = conv(PID, "cb1", "COMMENT", "Bình luận sót"); say(cb, "u9", "giá sao shop", 3600e3);
const nb = posts.filter(p => p.conv === "cb1").length;
await catchUp(true); await settle(); await catchUp(true); await settle();
assert.equal(posts.filter(p => p.conv === "cb1" && p.action === "reply_comment").length - nb, 1, "quét bù trả lời bình luận sót đúng 1 lần");

// 10) không lộ token
const page = await (await fetch(H + "/", { headers: auth })).text();
assert.ok(!page.includes("TK1") && !page.includes("sk-ant-test"));

console.log(`OK live — ${posts.length} lệnh gửi, ${uploads.length} ảnh, ${tgs.length} tin Telegram`);
server.close(); fake.close(); process.exit(0);
