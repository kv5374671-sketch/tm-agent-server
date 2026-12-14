// 14/12 — HỌC TỪ TIN THẬT (chuyển từ app Mac): mỗi tối 22h (giờ VN) phân tích các cuộc chat 36 giờ qua + khách đã mua,
// so cuộc chốt được với cuộc khách im lặng, đề xuất tối đa 3 luật mới. Khánh duyệt luật nào thì luật đó được thêm vào kiến thức agent.
import { config, redact } from "./config.js";
import { db, kvGet, kvSet, logEvent } from "./db.js";

let busy = false;
export const hocBusy = () => busy;
const vnDay = (t = Date.now()) => new Date(t + config.tz * 60e3).toISOString().slice(0, 10);

export async function runHoc() {
  if (busy || !config.claudeKey) return { ok: false, error: busy ? "đang phân tích" : "chưa có khoá AI" };
  busy = true;
  try {
    const t = kvGet("tags", {}) || {}, since = Date.now() - 36 * 3600e3;
    const all = db.prepare("SELECT id, name, page, type, last_at, last_from_page FROM convs WHERE type<>'COMMENT' ORDER BY last_at DESC LIMIT 400").all();
    const recent = [...all.filter(c => t.quen?.[c.id]).slice(0, 15), ...all.filter(c => !t.quen?.[c.id] && c.last_at >= since)].slice(0, 60);
    const blocks = recent.map(c => {
      const ms = db.prepare("SELECT from_page, text, imgs FROM msgs WHERE conv_id=? ORDER BY at DESC LIMIT 14").all(c.id).reverse();
      const out = t.quen?.[c.id] ? "ĐÃ MUA" : (c.last_from_page && Date.now() - c.last_at > 6 * 3600e3 ? "KHÁCH IM LẶNG SAU TIN SHOP" : "đang nói chuyện");
      const ed = db.prepare("SELECT ai_draft, final FROM drafts WHERE conv_id=? AND status='sent' AND ai_draft<>'' AND final<>ai_draft").all(c.id).map(d => `  [Nháp AI] ${d.ai_draft}\n  [Khánh sửa thành] ${d.final}`).join("\n");
      return `### ${c.name} (${c.page}, ${t.loai?.[c.id] || "chưa rõ"}) → ${out}\n${ms.map(m => `${m.from_page ? "SHOP" : "KHÁCH"}: ${m.text || (m.imgs ? "[ảnh]" : "[đính kèm]")}`).join("\n")}${ed ? `\nNHÁP BỊ SỬA:\n${ed}` : ""}`;
    });
    if (!blocks.length) return { ok: false, error: "Chưa có đoạn chat nào trong 36 giờ qua để phân tích." };
    const rules = kvGet("kien_thuc", "") || "";
    const prompt = `ĐẶC BIỆT CHÚ Ý: so sánh các cuộc "→ ĐÃ MUA" với các cuộc khách im lặng: Khánh đã nói gì, hỏi gì, theo thứ tự nào ở những cuộc chốt được; rút ra điều làm khác biệt.\n\nMày là chuyên gia bán hàng qua tin nhắn cho T&M Store (Apple Watch cũ). Đây là luật hiện tại của agent:\n${rules.slice(0, 12000)}\n\nĐây là các đoạn chat thật trong 36 giờ qua, kèm kết quả và chỗ Khánh sửa nháp của AI:\n\n${blocks.join("\n\n").slice(0, 60000)}\n\nPhân tích để TĂNG TỈ LỆ CHỐT. Chỉ dựa vào dữ liệu trên, không bịa số. Viết tiếng Việt, ngắn gọn, cụ thể, có ví dụ câu thật.\nTRẢ LỜI DUY NHẤT 1 KHỐI JSON:\n{"tom_tat":"2-3 câu","diem_manh":["..."],"diem_yeu":["chỗ làm khách lặn hoặc nháp hay bị sửa, kèm ví dụ"],"goi_y":["việc Khánh nên làm khác, kèm câu mẫu"],"luat_moi":[{"luat":"1 luật ngắn có thể thêm vào kiến thức cho agent","vi_sao":"dựa trên dữ liệu nào"}]}\nTối đa 4 mục mỗi danh sách, tối đa 3 luật mới.`;
    const r = await fetch(`${config.claudeBase}/v1/messages`, { method: "POST", signal: AbortSignal.timeout(180000),
      headers: { "x-api-key": config.claudeKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: config.claudeModel, max_tokens: 4000, messages: [{ role: "user", content: prompt }] }) });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`Claude API HTTP ${r.status}: ${j?.error?.message || ""}`);
    const u = j.usage || {}, k = "usage:" + vnDay(), us = kvGet(k, { n: 0, in: 0, cw: 0, cr: 0, out: 0, ms: 0 });
    us.n++; us.in += u.input_tokens || 0; us.out += u.output_tokens || 0; kvSet(k, us);
    const txt = (j.content || []).filter(x => x.type === "text").map(x => x.text).join(""), a = txt.indexOf("{"), b = txt.lastIndexOf("}");
    const out = JSON.parse(txt.slice(a, b + 1));
    const hoc = { ...out, at: new Date().toISOString(), n: blocks.length, ap: {} };
    kvSet("hoc", hoc); kvSet("hocDay", vnDay()); logEvent("hoc", `phân tích ${blocks.length} cuộc, đề xuất ${(out.luat_moi || []).length} luật`);
    return { ok: true, hoc };
  } catch (e) { logEvent("hoc_error", redact(e.message)); return { ok: false, error: redact(e.message) }; }
  finally { busy = false; }
}

// Khánh bấm Duyệt -> thêm luật vào kiến thức (đúng mục "LUẬT HỌC ĐƯỢC TỪ TIN THẬT" như Mac); Bỏ -> ghi nhận, không thêm
export function hocApprove(i, yes) {
  const hoc = kvGet("hoc", null); if (!hoc?.luat_moi?.[i]) return { ok: false, error: "không có luật này" };
  hoc.ap = { ...(hoc.ap || {}) };
  if (hoc.ap[i] === "ok") return { ok: true, hoc };
  if (yes) {
    const l = hoc.luat_moi[i], line = `- ${l.luat || l} *(học ngày ${vnDay()}, Khánh duyệt)*`;
    let txt = kvGet("kien_thuc", "") || "", H = "## LUẬT HỌC ĐƯỢC TỪ TIN THẬT (Khánh duyệt)";
    txt = txt.includes(H) ? txt.replace(H, H + "\n" + line) : txt.trimEnd() + "\n\n" + H + "\n" + line + "\n";
    kvSet("kien_thuc", txt); hoc.ap[i] = "ok"; logEvent("hoc", "Khánh duyệt luật: " + String(l.luat || l).slice(0, 80));
  } else hoc.ap[i] = "bo";
  kvSet("hoc", hoc); return { ok: true, hoc };
}

// gọi trong vòng đọc tin: từ 22h giờ VN, mỗi ngày 1 lần
export function hocDue() {
  const h = new Date(Date.now() + config.tz * 60e3).getUTCHours();
  if (h >= 22 && kvGet("hocDay", "") !== vnDay() && !busy) runHoc().catch(() => {});
}
