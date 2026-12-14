// Máy chủ thật + Pancake/Claude/Telegram GIẢ để bấm thử app như trên điện thoại. Không chạm Pancake thật.
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const PID = "ttm_page1", ZPID = "pzl_page2";
const iso = ms => new Date(ms).toISOString().replace("Z", "").slice(0, 19);
const convs = { [PID]: [], [ZPID]: [] }, msgs = {}, posts = [], uploads = [], tgs = []; let lastSys = "";
const conv = (pid, id, type, name) => { const c = { id, type, customers: [{ name }], updated_at: "0", post_id: type === "COMMENT" ? "p1_7716123681663061268" : undefined }; convs[pid].push(c); msgs[id] = []; return c; };
const say = (c, who, text, ago = 0, att) => { msgs[c.id].push({ id: c.id + "-" + msgs[c.id].length, from: { id: who }, message: text, inserted_at: iso(Date.now() - ago), ...(att ? { attachments: att } : {}) }); c.updated_at = String(Date.now() + Math.random()); };
const fake = createServer(async (req, res) => {
  const u = new URL(req.url, "http://x"); let body = []; for await (const ch of req) body.push(ch); body = Buffer.concat(body);
  res.setHeader("content-type", "application/json");
  if (u.pathname === "/__log") return res.end(JSON.stringify({ posts, uploads, tgs, lastSys }));
  if (u.pathname === "/__say") { const c = Object.values(convs).flat().find(x => x.id === u.searchParams.get("c")); say(c, "u" + c.id, u.searchParams.get("t")); return res.end("{}"); }
  if (u.pathname === "/v1/messages") { const bj = JSON.parse(body); lastSys = JSON.stringify(bj.system || "");
    if (!bj.tools) return res.end(JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ tom_tat: "Khách hỏi màu không có thì bị báo sai màu.", diem_manh: ["Chốt gọn"], diem_yeu: ["Báo sai màu"], goi_y: ["Hỏi lại màu"], luat_moi: [{ luat: "LUẬT THỬ: khách hỏi màu không có thì nói thẳng màu đang có", vi_sao: "Sarah" }, { luat: "LUẬT BỎ: thử", vi_sao: "x" }] }) }], usage: {} }));
    return res.end(JSON.stringify({ content: [{ type: "tool_use", name: "ket_qua", input: { tra_loi: "cậu mua tay nam hay tay nữ đeo đó?", chuyen_khanh: false, ly_do: "thử", loai_khach: "mua", nhu_cau: {}, goi_y_so: [], may_chinh_xac: "", giai_doan: "kham_pha", tu_gui: "" } }], stop_reason: "tool_use", usage: { input_tokens: 100, output_tokens: 50 } })); }
  if (u.pathname.includes("/sendMessage")) { tgs.push(JSON.parse(body).text); return res.end('{"ok":true}'); }
  if (u.pathname.endsWith("/upload_contents")) { uploads.push(body.length); return res.end(JSON.stringify({ success: true, id: "CID" + uploads.length })); }
  const mm = u.pathname.match(/pages\/([^/]+)\/conversations\/([^/]+)\/messages/);
  if (mm && req.method === "POST") { const b = JSON.parse(body); const cid = decodeURIComponent(mm[2]); posts.push({ conv: cid, ...b });
    if (b.action !== "reply_comment") { Object.values(convs).flat().find(x => x.id === cid).updated_at = String(Date.now() + Math.random()); } if (b.action !== "reply_comment") msgs[cid].push({ id: "s" + posts.length, from: { id: decodeURIComponent(mm[1]) }, message: b.message || "", inserted_at: iso(Date.now()) });
    return res.end('{"success":true}'); }
  if (mm) return res.end(JSON.stringify({ messages: msgs[decodeURIComponent(mm[2])] || [] }));
  const pm = u.pathname.match(/pages\/([^/]+)\/conversations$/);
  if (pm) return res.end(JSON.stringify({ conversations: u.searchParams.get("page_number") > 1 ? [] : convs[decodeURIComponent(pm[1])] || [] }));
  res.end("{}");
});
await new Promise(r => fake.listen(8801, r));
const base = "http://127.0.0.1:8801";
Object.assign(process.env, { PANCAKE_BASE: base, CLAUDE_BASE: base, TG_BASE: base, ANTHROPIC_API_KEY: "sk-ant-test", TG_TOKEN: "1:x", TG_CHAT: "9", MODE: "live",
  PAGES: JSON.stringify([{ name: "TikTok tm.store.thumua", page_id: PID, token: "TK1" }, { name: "zalo chính", page_id: ZPID, token: "TK2" }]), ADMIN_PASS: "pw", SYNC_KEY: "sk", DATA_DIR: mkdtempSync(join(tmpdir(), "tmui-")), NO_AUTOSTART: "1", PORT: "8802" });
const SRC = process.argv[2];
const { tick } = await import(SRC + "/poller.js");
const { processQueue } = await import(SRC + "/send.js");
const { server } = await import(SRC + "/server.js");
await new Promise(r => server.listen(8802, r));
// khách có sẵn
const a = conv(PID, "a1", "INBOX", "Khách TikTok A"); say(a, "ua", "Shop ơi", 600e3);
const z = conv(ZPID, "z1", "INBOX", "Khách Zalo B"); say(z, "uz", "a hỏi con ultra 2 e", 900e3);
const cm = conv(PID, "c1", "COMMENT", "Người bình luận"); 
await tick();            // nạp lần đầu
say(a, "ua", "Giá ultra 2 bao nhiêu b");                // tin MỚI sau khi chạy
say(cm, "uc", "xin giá");
say(z, "uz", "", 0, [{ type: "video", payload: { url: "https://www.tiktok.com/player/v1/7716123681663061268?x=1" } }]);
setInterval(async () => { try { await tick(); await processQueue(); } catch (e) { console.error("tick", e.message); } }, 1500);
console.log("READY");
