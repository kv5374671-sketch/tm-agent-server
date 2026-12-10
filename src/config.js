// Mọi bí mật (token trang Pancake, mật khẩu, khoá API) chỉ đọc từ biến môi trường của Railway.
// Không bao giờ ghi chúng ra log hay trả về trang web.

function parsePages(raw) {
  if (!raw) return [];
  let list;
  try { list = JSON.parse(raw); } catch { throw new Error("Biến PAGES không phải JSON hợp lệ"); }
  if (!Array.isArray(list)) throw new Error("Biến PAGES phải là một danh sách [...]");
  return list
    .filter(p => p && p.page_id && p.token)
    .map(p => ({ name: String(p.name || p.page_id), page_id: String(p.page_id), token: String(p.token) }));
}

export const config = {
  pages: parsePages(process.env.PAGES),
  adminPass: process.env.ADMIN_PASS || "",
  webhookKey: process.env.WEBHOOK_KEY || "",
  pollSec: Math.max(5, Number(process.env.POLL_SEC) || 10),
  auditDays: Math.max(1, Number(process.env.AUDIT_DAYS) || 7),
  auditEveryHours: Math.max(1, Number(process.env.AUDIT_EVERY_HOURS) || 12),
  dataDir: process.env.DATA_DIR || "/data",
  port: Number(process.env.PORT) || 3000,
  pancakeBase: process.env.PANCAKE_BASE || "https://pages.fm/api/public_api",
  tz: process.env.TZ_OFFSET_MIN ? Number(process.env.TZ_OFFSET_MIN) : 420 // giờ Việt Nam = UTC+7
};

// Che mọi thứ giống token trước khi ghi log
export function redact(s) {
  let out = String(s);
  for (const p of config.pages) if (p.token) out = out.split(p.token).join("***");
  return out
    .replace(/(access_token|page_access_token)=[^&\s"]+/g, "$1=***")
    .replace(/sk-ant-[\w-]+/g, "sk-ant-***");
}
