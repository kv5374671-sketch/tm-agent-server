import { createHash } from "node:crypto";
import { runHoc, hocApprove, hocBusy } from "./hoc.js";
// API cho app điện thoại mới + cửa nhập dữ liệu từ app Mac.
import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";
import { db, kvGet, kvSet, logEvent } from "./db.js";
import { queueSend, processQueue, ttLeft, isTT } from "./send.js";
import { cardMsg, khoAll, khoCon, xungOf, blList } from "./shop.js";
import { askClaude } from "./ai.js";
import { vidNote } from "./agent.js";

const IMG_DIR = join(config.dataDir, "img"); mkdirSync(IMG_DIR, { recursive: true });
const json = (res, code, o) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(o)); };
const readBody = (req, max = 2e6) => new Promise((ok, no) => { let n = 0; const ch = []; req.on("data", c => { n += c.length; if (n > max) { no(new Error("quá lớn")); req.destroy(); } else ch.push(c); }); req.on("end", () => ok(Buffer.concat(ch))); req.on("error", no); });
const jbody = async req => JSON.parse((await readBody(req)).toString() || "{}");

// ---- đăng nhập: mật khẩu ADMIN_PASS -> cookie ký HMAC, giữ 180 ngày
const sign = v => createHmac("sha256", config.adminPass + ":tm").update(v).digest("hex");
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
export function authed(req) {
  if (!config.adminPass) return false;
  const h = req.headers.authorization || "";
  if (h.startsWith("Basic ")) { const p = Buffer.from(h.slice(6), "base64").toString().split(":").slice(1).join(":"); if (eq(p, config.adminPass)) return true; }
  const c = /(?:^|;\s*)tm=([^;]+)/.exec(req.headers.cookie || "")?.[1];
  if (!c) return false;
  const [v, s] = decodeURIComponent(c).split(".");
  return !!v && !!s && eq(s, sign(v)) && Date.now() - Number(v.split("-")[0]) < 180 * 864e5;
}
export async function login(req, res) {
  const { pass } = await jbody(req).catch(() => ({}));
  if (!config.adminPass || !eq(pass || "", config.adminPass)) { await new Promise(r => setTimeout(r, 800)); return json(res, 401, { error: "Sai mật khẩu" }); }
  const v = Date.now() + "-" + randomBytes(6).toString("hex");
  res.setHeader("set-cookie", `tm=${encodeURIComponent(v + "." + sign(v))}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${180 * 86400}`);
  json(res, 200, { ok: true });
}

// ---- dữ liệu cho app
const parseJ = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
function convList(limit = 200) {
  const rows = db.prepare(`SELECT c.*, (SELECT text FROM msgs WHERE conv_id=c.id ORDER BY at DESC LIMIT 1) last_text,
      (SELECT from_page FROM msgs WHERE conv_id=c.id ORDER BY at DESC LIMIT 1) last_me,
      (SELECT MAX(at) FROM msgs WHERE conv_id=c.id AND from_page=0) last_cust_at
    FROM convs c ORDER BY last_at DESC LIMIT ?`).all(limit);
  const dr = db.prepare("SELECT conv_id, status, auto_at, hand, draft, err FROM drafts WHERE status IN ('pending','send_requested','sending','send_failed') ORDER BY at DESC").all();
  const by = {}; for (const d of dr) (by[d.conv_id] ??= []).push(d);
  const t = kvGet("tags", {}) || {};
  // 14/12: thêm dữ liệu cho bộ lọc giống Mac (trả lời lại, đang chốt, mua/bán, đã bỏ qua)
  const ids = rows.map(c => c.id), tail = {};
  if (ids.length) for (const m of db.prepare(`SELECT conv_id, id, from_page, text, at FROM (SELECT conv_id, id, from_page, text, at, ROW_NUMBER() OVER (PARTITION BY conv_id ORDER BY at DESC) rn FROM msgs WHERE conv_id IN (${ids.map(() => "?").join(",")})) WHERE rn <= 12 ORDER BY at DESC`).all(...ids)) (tail[m.conv_id] ??= []).push(m);
  const loaiD = {}; for (const d of db.prepare("SELECT conv_id, loai FROM drafts WHERE loai IN ('mua','ban') ORDER BY at ASC").all()) loaiD[d.conv_id] = d.loai;
  return rows.map(c => {
    const ms = tail[c.id] || [], run = []; let i = 0;
    while (i < ms.length && !ms[i].from_page) run.push(ms[i++]);
    const lastCustId = run[0]?.id || null, shopBefore = i < ms.length && run.length ? ms[i] : null;
    return { id: c.id, page: c.page, page_id: c.page_id, type: c.type, name: c.name, last_at: c.last_at, last_text: c.last_text, last_me: !!c.last_me,
      last_cust_at: c.last_cust_at, drafts: by[c.id] || [], handoff: t.handoff?.[c.id] || null, quen: t.quen?.[c.id] || null, mute: t.mute?.[c.id] || null,
      run_text: run.map(m => m.text || "").reverse().join(" ").slice(-300), back_gap: shopBefore ? Math.max(0, run[run.length - 1].at - shopBefore.at) : null,
      last_cust_id: lastCustId, done: !!lastCustId && t.done?.[c.id] === lastCustId, skip_n: t.skipN?.[c.id] || 0, loai: t.loai?.[c.id] || loaiD[c.id] || "" };
  });
}
function convDetail(id) {
  const c = db.prepare("SELECT * FROM convs WHERE id=?").get(id); if (!c) return null;
  const msgs = db.prepare("SELECT id, from_page, text, imgs, at, att FROM msgs WHERE conv_id=? ORDER BY at DESC LIMIT 60").all(id).reverse().map(m => ({ ...m, att: parseJ(m.att, []) }));
  const drafts = db.prepare("SELECT * FROM drafts WHERE conv_id=? ORDER BY at DESC LIMIT 30").all(id).map(d => ({ ...d, imgs: parseJ(d.imgs, []), need: parseJ(d.need, {}) }));
  const x = xungOf(msgs.map(m => ({ me: !!m.from_page, t: m.text })), c.name);
  return { conv: c, msgs, drafts, xung: x, ttLeft: isTT(c.page_id, c.type) ? ttLeft(id) : null };
}
function cardFor(convId, so, manual) {
  const c = db.prepare("SELECT * FROM convs WHERE id=?").get(convId); const k = khoAll().find(x => String(x.so) === String(so) || x.id === so);
  if (!c || !k) throw new Error("Không thấy khách hoặc máy");
  if (!k.gia) throw new Error("Máy này chưa có giá");
  const msgs = db.prepare("SELECT from_page, text FROM msgs WHERE conv_id=? ORDER BY at").all(convId).map(m => ({ me: !!m.from_page, t: m.text }));
  const lan2 = !!db.prepare("SELECT 1 FROM drafts WHERE conv_id=? AND kind='card' AND status IN ('sent','shadow','send_requested')").get(convId);
  const last = db.prepare("SELECT id FROM msgs WHERE conv_id=? AND from_page=0 ORDER BY at DESC LIMIT 1").get(convId);
  return queueSend({ page_id: c.page_id, conv_id: convId, type: c.type, name: c.name, msg_id: last?.id || "", kind: "card", card_so: String(k.so || ""), final: cardMsg(k, msgs, c.name, lan2), imgs: (k.anh || []).slice(0, 6), manual, why: manual ? "Khánh gửi thẻ máy" : "" });
}

const MAU_DEFAULT = ["Ib shop nhaa, shop gửi giá với ảnh thật liền ạ","Nhắn tin cho shop để xem giá chi tiết nha ạ","Ib shop nhó, shop tư vấn chiếc hợp nhất ạ","Inbox shop để nhận giá + video máy thật nhaa","Ib shop nha ạ, shop báo giá liền luôn",
  "Tầm tài chính đó tớ lại k có chiếc nào ngon mà nguyên zin rùi, cậu nhích lên tầm 7tr hơn dùng seri 10 ổn hơn nhìu đó c",
  "cậu đeo tay nam hay nữ, tầm tài chính khoảng bao nhiêu để tớ tư vấn chiếc hợp nhất nha?"];
function mauList() {
  const list = (kvGet("mau", null) || []).filter(Boolean); const L = list.length ? list : MAU_DEFAULT;
  const sent = db.prepare("SELECT lower(trim(final)) f FROM drafts WHERE status='sent' AND kind='text' AND asked_at>?").all(Date.now() - 30 * 864e5).map(x => x.f);
  const cards = {}; for (const d of db.prepare("SELECT card_so FROM drafts WHERE status='sent' AND kind='card' AND asked_at>?").all(Date.now() - 30 * 864e5)) cards[d.card_so] = (cards[d.card_so] || 0) + 1;
  return { list: L.map((t, i) => { const k = t.trim().toLowerCase().slice(0, 40); return { t, i, u: sent.filter(x => x.includes(k)).length }; }), cards };
}
function addListItem(key, item) { const l = (kvGet(key, []) || []).slice(); l.unshift(item); kvSet(key, l.slice(0, 80)); }
function nextAutoId(list) { let n = 0; for (const r of list) { const k = +String(r.id || "").replace(/\D/g, ""); if (k > n) n = k; } return "T" + (n + 1); }

export async function api(req, res, url) {
  const p = url.pathname, m = req.method;
  if (p === "/api/convs") {        // 13/12: có ETag -> danh sách không đổi thì trả 304, điện thoại khỏi tải lại
    const body = JSON.stringify({ mode: config.mode, autoSend: config.autoSend, convs: convList(Number(url.searchParams.get("limit")) || 200) });
    const tag = 'W/"' + createHash("sha1").update(body).digest("base64").slice(0, 20) + '"';
    if (req.headers["if-none-match"] === tag) { res.writeHead(304, { etag: tag, "cache-control": "private, no-cache" }); return res.end(); }
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", etag: tag, "cache-control": "private, no-cache" }); return res.end(body);
  }
  if (p.startsWith("/api/conv/")) { const d = convDetail(decodeURIComponent(p.slice(10))); return d ? json(res, 200, d) : json(res, 404, { error: "không có" }); }
  if (p === "/api/send" && m === "POST") {
    const b = await jbody(req), t = String(b.text || "").trim(), c = db.prepare("SELECT * FROM convs WHERE id=?").get(b.conv_id);
    if (!c) return json(res, 404, { error: "Không thấy cuộc trò chuyện" });
    const day = t.match(/^d[ạa]y\s*[:：]\s*([\s\S]+)/i), tu = t.match(/^t[ựu]\s*g[ửu]i\s*[:：]\s*([\s\S]+)/i);
    if (day) { addListItem("day", day[1].trim()); return json(res, 200, { ok: true, note: "Đã lưu bài dạy (không gửi khách)" }); }
    if (tu) { const l = kvGet("auto", []) || []; const id = nextAutoId(l); l.push({ id, khi: tu[1].trim(), mau: "", on: true, n: 0, at: Date.now() }); kvSet("auto", l); return json(res, 200, { ok: true, note: `Đã thêm tình huống tự gửi ${id}` }); }
    if (!t && !(b.imgs || []).length) return json(res, 400, { error: "Chưa có nội dung" });
    db.prepare("UPDATE drafts SET status='skipped' WHERE conv_id=? AND status='pending'").run(c.id);
    const last = db.prepare("SELECT id FROM msgs WHERE conv_id=? AND from_page=0 ORDER BY at DESC LIMIT 1").get(c.id);
    const id = queueSend({ page_id: c.page_id, conv_id: c.id, type: c.type, name: c.name, msg_id: last?.id || "", kind: c.type === "COMMENT" ? "comment" : "text", final: t, imgs: b.imgs || [], manual: true, ai_draft: b.ai_draft || "", edited: !!b.ai_draft && b.ai_draft.trim() !== t });
    return json(res, 200, { ok: true, id });
  }
  if (p === "/api/card" && m === "POST") { const b = await jbody(req); try { return json(res, 200, { ok: true, id: cardFor(b.conv_id, b.so, true) }); } catch (e) { return json(res, 400, { error: e.message }); } }
  if (p === "/api/ai" && m === "POST") {
    const b = await jbody(req), msgs = db.prepare("SELECT from_page, text, imgs, vid FROM msgs WHERE conv_id=? ORDER BY at DESC LIMIT 20").all(b.conv_id).reverse();
    try { const out = await askClaude(msgs.map(x => `${x.from_page ? "SHOP" : "KHÁCH"}: ${x.text}${x.imgs ? ` [gửi ${x.imgs} ảnh]` : ""}${x.from_page ? "" : vidNote(x.vid)}`)); return out ? json(res, 200, out) : json(res, 400, { error: "Máy chủ chưa có khoá API Claude" }); }
    catch (e) { return json(res, 500, { error: e.message }); }
  }
  if (p.startsWith("/api/draft/") && m === "POST") {
    const [, , , id, act] = p.split("/");
    if (act === "off") db.prepare("UPDATE drafts SET auto_at=NULL, auto_off='Khánh bấm Đừng tự gửi' WHERE id=?").run(id);
    if (act === "skip") db.prepare("UPDATE drafts SET status='skipped' WHERE id=? AND status IN ('pending','send_failed')").run(id);
    if (act === "retry") { db.prepare("UPDATE drafts SET status='send_requested', err='', rn=0, asked_at=? WHERE id=? AND status='send_failed'").run(Date.now(), id); processQueue(); }
    return json(res, 200, { ok: true });
  }
  if (p === "/api/tag" && m === "POST") {        // {conv_id, k: 'quen'|'mute'|'handoff', v}
    const b = await jbody(req), t = kvGet("tags", {}) || {};
    if (!["quen", "mute", "handoff", "done", "skipN", "loai"].includes(b.k)) return json(res, 400, { error: "nhãn không hợp lệ" });
    t[b.k] = { ...(t[b.k] || {}) };
    if (b.v == null || b.v === false) delete t[b.k][b.conv_id]; else t[b.k][b.conv_id] = b.v === true ? new Date().toISOString() : b.v;
    kvSet("tags", t); return json(res, 200, { ok: true });
  }
  if (p === "/api/kho" && m === "GET") return json(res, 200, { kho: khoAll() });
  if (p === "/api/kho" && m === "POST") {
    const k = await jbody(req), id = k.id || "k" + Date.now();
    db.prepare(`INSERT INTO kho(id,so,doi,size,mau,pin,bh,gia,status,anh,vids,vlink,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET so=excluded.so,doi=excluded.doi,size=excluded.size,mau=excluded.mau,pin=excluded.pin,bh=excluded.bh,gia=excluded.gia,status=excluded.status,anh=excluded.anh,vids=excluded.vids,vlink=excluded.vlink`)
      .run(id, String(k.so || ""), k.doi || "", String(k.size || ""), k.mau || "", String(k.pin || ""), k.bh || "", +k.gia || 0, k.status || "con", JSON.stringify(k.anh || []), JSON.stringify(k.vids || []), k.vlink || "", Date.now());
    return json(res, 200, { ok: true, id });
  }
  if (p.startsWith("/api/kho/") && m === "DELETE") { db.prepare("DELETE FROM kho WHERE id=?").run(decodeURIComponent(p.slice(9))); return json(res, 200, { ok: true }); }
  if (p === "/api/img" && m === "POST") {      // app điện thoại đã nén ảnh (<500KB) trước khi gửi lên
    const buf = await readBody(req, 3e6), mime = String(req.headers["content-type"] || "image/jpeg").split(";")[0];
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) return json(res, 400, { error: "Chỉ nhận ảnh jpg/png/webp" });
    const id = "i" + Date.now() + randomBytes(3).toString("hex");
    writeFileSync(join(IMG_DIR, id), buf); db.prepare("INSERT INTO imgs(id,mime,bytes,at) VALUES(?,?,?,?)").run(id, mime, buf.length, Date.now());
    return json(res, 200, { id });
  }
  if (p === "/api/mau" && m === "GET") return json(res, 200, mauList());
  if (p === "/api/hoc" && m === "GET") return json(res, 200, { hoc: kvGet("hoc", null), busy: hocBusy() });
  if (p === "/api/hoc/run" && m === "POST") { runHoc().catch(() => {}); return json(res, 200, { ok: true, started: true }); }
  if (p === "/api/hoc/ap" && m === "POST") { const b = await jbody(req); return json(res, 200, hocApprove(Number(b.i), !!b.yes)); }
  const setKeys = { "/api/set/hist": "hist", "/api/set/hoc": "hoc", "/api/set/mau": "mau", "/api/set/bl": "bl", "/api/set/day": "day", "/api/set/auto": "auto", "/api/set/gia": "gia", "/api/set/kien_thuc": "kien_thuc", "/api/set/autoDiscover": "autoDiscover" };
  if (setKeys[p] && m === "GET") return json(res, 200, { v: kvGet(setKeys[p], null) ?? (p.endsWith("/bl") ? blList() : null) });
  if (setKeys[p] && m === "POST") { const b = await jbody(req); kvSet(setKeys[p], b.v); logEvent("setting", `${setKeys[p]} cập nhật`); return json(res, 200, { ok: true }); }
  return json(res, 404, { error: "không có" });
}

export function serveImg(res, id0) {
  const id = String(id0).replace(/[^\w-]/g, ""), f = join(IMG_DIR, id);
  const meta = db.prepare("SELECT mime FROM imgs WHERE id=?").get(id);
  if (!meta || !existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": meta.mime, "cache-control": "private, max-age=31536000, immutable" }); res.end(readFileSync(f));
}

// ---- cửa nhập dữ liệu từ app Mac (khoá SYNC_KEY). Chỉ ghi kho / cài đặt, không gửi gì cho khách.
export async function importData(req, res, url) {
  if (!config.syncKey || !eq(req.headers["x-sync-key"] || "", config.syncKey)) return json(res, 403, { error: "sai khoá đồng bộ" });
  if (url.pathname === "/import/img" && req.method === "POST") {
    const id = String(url.searchParams.get("id") || "").replace(/[^\w-]/g, ""), mime = String(req.headers["content-type"] || "image/jpeg").split(";")[0];
    if (!id) return json(res, 400, { error: "thiếu id" });
    const buf = await readBody(req, 3e6);
    writeFileSync(join(IMG_DIR, id), buf); db.prepare("INSERT INTO imgs(id,mime,bytes,at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET mime=excluded.mime, bytes=excluded.bytes").run(id, mime, buf.length, Date.now());
    return json(res, 200, { ok: true, id, bytes: buf.length });
  }
  if (url.pathname === "/import/data" && req.method === "POST") {
    const b = JSON.parse((await readBody(req, 8e6)).toString());
    const done = [];
    // 14/12: máy chủ đã làm chính -> dữ liệu từ Mac chỉ ĐƯỢC THÊM, không ghi đè thứ Khánh đã sửa trên máy chủ
    const live = config.mode === "live", has = k => { const v = kvGet(k, null); return v != null && !(Array.isArray(v) && !v.length) && v !== ""; };
    for (const k of ["kien_thuc", "bl", "auto", "gia"]) if (b[k] != null) { if (!live || !has(k)) { kvSet(k, b[k]); done.push(k); } else done.push(k + "(giữ bản máy chủ)"); }
    if (Array.isArray(b.day)) { const cur = kvGet("day", []) || [], add = b.day.filter(x => x && !cur.includes(x)); kvSet("day", [...cur, ...add]); done.push(`day(+${add.length})`); }
    if (b.tags && typeof b.tags === "object") { const cur = kvGet("tags", {}) || {}; for (const [k, m] of Object.entries(b.tags)) if (m && typeof m === "object") cur[k] = { ...m, ...(cur[k] || {}) }; kvSet("tags", cur); done.push("tags(gộp)"); }
    if (Array.isArray(b.hist)) { kvSet("hist", b.hist.slice(0, 200)); done.push(`hist(${b.hist.length})`); }
    if (b.hoc?.at) { const cur = kvGet("hoc", null); if (!cur || String(cur.at) < String(b.hoc.at)) { kvSet("hoc", b.hoc); done.push("hoc"); } }
    if (Array.isArray(b.kho) && live && db.prepare("SELECT COUNT(*) n FROM kho").get().n) { done.push("kho(giữ bản máy chủ)"); b.kho = null; }
    if (Array.isArray(b.kho)) {
      const up = db.prepare(`INSERT INTO kho(id,so,doi,size,mau,pin,bh,gia,status,anh,vids,vlink,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET so=excluded.so,doi=excluded.doi,size=excluded.size,mau=excluded.mau,pin=excluded.pin,bh=excluded.bh,gia=excluded.gia,status=excluded.status,anh=excluded.anh,vids=excluded.vids,vlink=excluded.vlink`);
      for (const k of b.kho) up.run(String(k.id), String(k.so || ""), k.doi || "", String(k.size || ""), k.mau || "", String(k.pin || ""), k.bh || "", +k.gia || 0, k.status || "con", JSON.stringify(k.anh || []), JSON.stringify(k.vids || []), k.vlink || "", Date.now());
      done.push(`kho(${b.kho.length})`);
    }
    logEvent("import", done.join(", "));
    return json(res, 200, { ok: true, done });
  }
  return json(res, 404, { error: "không có" });
}
