// Gọi Claude (khoá API trong biến ANTHROPIC_API_KEY). Phần luật + kho + ví dụ đặt ở "system" có cache để rẻ hơn.
import { config, redact } from "./config.js";
import { db, kvGet, kvSet, logEvent } from "./db.js";
import { khoText } from "./shop.js";

export const OUT = `TRẢ LỜI DUY NHẤT BẰNG 1 KHỐI JSON, không viết gì khác:
{"tra_loi":"câu nhắn để gửi khách","chuyen_khanh":true/false,"ly_do":"1 câu tóm tắt tình huống / vì sao chuyển Khánh","dung_cau_rui_ro":true/false,"loai_khach":"mua/ban/chua_ro","nhu_cau":{"tay":"nam/nữ/chưa rõ","tai_chinh":"…/chưa rõ","may_quan_tam":"…/chưa rõ"},"goi_y_so":["số máy (cột so) trong kho nên gợi ý cho khách, tối đa 3, chỉ máy CÒN"],"may_chinh_xac":"số máy (cột so) khách đang hỏi ĐÚNG chiếc đó — CHỈ điền khi chắc chắn 100% và máy đó CÒN; không chắc thì để chuỗi rỗng","giai_doan":"kham_pha / du_thong_tin / tu_choi_thu / khac — theo mục GIAI ĐOẠN KHÁM PHÁ","tu_gui":"mã tình huống (vd T3) trong mục TÌNH HUỐNG KHÁNH CHO TỰ GỬI nếu tin cuối của khách KHỚP RÕ RÀNG với đúng 1 tình huống; không chắc, hoặc chuyen_khanh=true, thì để chuỗi rỗng"}`;

export const autoOn = () => (kvGet("auto", []) || []).filter(r => r && r.on !== false && r.khi);

function styleExamples() {
  const lines = [];
  const day = (kvGet("day", []) || []).filter(Boolean);
  if (day.length) lines.push(`# KHÁNH DẠY TRỰC TIẾP — LÀM ĐÚNG NHƯ VẬY (mới nhất ở trên)\n` + day.slice(0, 40).map(x => "- " + x).join("\n"));
  // 14/12: gộp lịch sử chuyển từ Mac (kv "hist": những lần Khánh sửa nháp AI + tin Khánh tự gõ) với dữ liệu của máy chủ, mới nhất trước
  const hist = (kvGet("hist", []) || []).filter(Boolean);
  const custBefore = (cid, at) => db.prepare("SELECT text FROM msgs WHERE conv_id=? AND from_page=0 AND at<=? AND text<>'' ORDER BY at DESC LIMIT 1").get(cid, at)?.text || "";
  const fix = [...db.prepare(`SELECT conv_id, asked_at at, ai_draft, final FROM drafts WHERE status IN ('sent','shadow') AND ai_draft<>'' AND final<>ai_draft ORDER BY asked_at DESC LIMIT 10`).all().map(d => ({ ...d, k: custBefore(d.conv_id, d.at) })),
    ...hist.filter(h => h.ai && h.f && h.ai.trim() !== h.f.trim()).map(h => ({ at: h.at, ai_draft: h.ai, final: h.f, k: h.k }))].sort((a, b) => b.at - a.at).slice(0, 10);
  if (fix.length) lines.push(`# NHỮNG LẦN AI SOẠN BỊ KHÁNH SỬA (mới nhất trước) — tìm ra Khánh đổi gì và làm như Khánh ngay từ đầu\n` + fix.map(d => `${d.k ? `Khách: ${d.k}\n` : ""}AI viết: ${d.ai_draft}\nKhánh sửa thành: ${d.final}`).join("\n---\n"));
  const mine = [...db.prepare(`SELECT conv_id, asked_at at, final FROM drafts WHERE status='sent' AND manual=1 AND kind='text' AND final<>'' ORDER BY asked_at DESC LIMIT 12`).all().map(d => ({ ...d, k: custBefore(d.conv_id, d.at) })),
    ...hist.filter(h => h.m && h.f).map(h => ({ at: h.at, final: h.f, k: h.k }))].sort((a, b) => b.at - a.at).slice(0, 12);
  if (mine.length) lines.push(`# CÁCH KHÁNH TỰ NHẮN GẦN ĐÂY (tin thật) — bắt chước giọng, độ dài, xưng hô\n` + mine.map(d => (d.k ? `Khách: ${d.k}\n` : "") + "Khánh gửi: " + d.final).join("\n---\n"));
  const a = autoOn();
  if (a.length) lines.push(`# TÌNH HUỐNG KHÁNH CHO TỰ GỬI (Khánh chưa trả lời sau ${config.autoWaitMin} phút thì câu của mày được gửi thẳng). Khớp tình huống nào thì làm ĐÚNG như câu mẫu (đổi xưng hô theo khách), ghi mã vào tu_gui.\n`
    + a.map(r => `- ${r.id}: KHI ${r.khi}${r.mau ? `\n  Câu mẫu của Khánh: ${r.mau}` : ""}`).join("\n"));
  return lines.join("\n\n");
}

export function buildSystem() {
  const rules = kvGet("kien_thuc", "") || "(chưa có luật — chuyển dữ liệu từ app Mac lên)";
  return `${rules}\n\n# DANH SÁCH MÁY ĐANG BÁN\n${khoText()}\n\n${styleExamples()}`;
}

export const parseOut = text => {
  const m = String(text || "").match(/\{[\s\S]*\}/);
  if (!m) throw new Error("AI không trả về JSON");
  return JSON.parse(m[0]);
};

let lastWarn = 0;
export async function askClaude(chatLines, { images = [] } = {}) {
  if (!config.claudeKey) { if (Date.now() - lastWarn > 3600e3) { lastWarn = Date.now(); logEvent("ai_off", "Chưa có ANTHROPIC_API_KEY — máy chủ chưa soạn nháp"); } return null; }
  const content = [];
  for (const b of images) content.push({ type: "image", source: { type: "base64", media_type: b.mime || "image/jpeg", data: b.data } });
  content.push({ type: "text", text: `# ĐOẠN CHAT (cũ → mới)\n${chatLines.join("\n")}\n\nSoạn câu trả lời cho tin cuối của KHÁCH.\n\n${OUT}\n\nTrả kết quả bằng cách GỌI CÔNG CỤ ket_qua (không viết chữ ngoài công cụ).` });
  // 11/12: bắt AI trả qua công cụ "ket_qua" -> luôn ra JSON đúng dạng (trước đó ~10 lần/giờ AI trả chữ thường, khách đó mất nháp)
  const body = { model: config.claudeModel, max_tokens: 2000,
    tools: [{ name: "ket_qua", description: "Trả kết quả soạn tin, đủ các trường được yêu cầu trong tin người dùng.", input_schema: { type: "object", additionalProperties: true } }],
    tool_choice: { type: "auto" }, system: [{ type: "text", text: buildSystem(), cache_control: { type: "ephemeral" } }], messages: [{ role: "user", content }] };
  const t0 = Date.now();
  const r = await fetch(`${config.claudeBase}/v1/messages`, {
    method: "POST", signal: AbortSignal.timeout(90000),
    headers: { "x-api-key": config.claudeKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error(redact(`Claude API HTTP ${r.status}: ${j?.error?.message || ""}`)); if (r.status === 429) e.code = "rate_limited"; throw e; }
  const u = j.usage || {};
  // cộng dồn số token theo ngày (giờ VN) để tính tiền AI thật
  const day = new Date(Date.now() + config.tz * 60e3).toISOString().slice(0, 10), k = "usage:" + day, us = kvGet(k, { n: 0, in: 0, cw: 0, cr: 0, out: 0, ms: 0 });
  us.n++; us.in += u.input_tokens || 0; us.cw += u.cache_creation_input_tokens || 0; us.cr += u.cache_read_input_tokens || 0; us.out += u.output_tokens || 0; us.ms += Date.now() - t0;
  kvSet(k, us);
  const tool = (j.content || []).find(x => x.type === "tool_use" && x.input && typeof x.input === "object");
  if (tool) return tool.input;
  const txt = (j.content || []).filter(x => x.type === "text").map(x => x.text).join("");
  try { return parseOut(txt); }
  catch (e) { throw new Error(`${e.message} (stop=${j.stop_reason || "?"}; ${redact(txt.slice(0, 120))})`); }
}
