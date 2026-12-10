import { config, redact } from "./config.js";

const sleep = ms => new Promise(r => setTimeout(r, ms));
const qs = o => new URLSearchParams(o).toString();

// Đọc (GET) an toàn để thử lại: lỗi mạng / 429 / 5xx thì thử lại tối đa 3 lần
export async function getJson(url, { tries = 4, timeoutMs = 40000 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      const text = await r.text();
      if (r.status === 429 || r.status >= 500) throw Object.assign(new Error(`HTTP ${r.status}`), { retry: true });
      let j;
      try { j = JSON.parse(text); } catch { throw new Error(`Pancake trả về không đọc được (HTTP ${r.status}): ${text.slice(0, 120)}`); }
      if (j && j.success === false) throw new Error(`Pancake từ chối: ${j.message || j.error || "không rõ"}`);
      return j;
    } catch (e) {
      last = e;
      const transient = e.retry || e.name === "TimeoutError" || e.name === "AbortError" || /fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|socket/i.test(String(e.message) + String(e.cause?.code || ""));
      if (!transient || i === tries - 1) break;
      await sleep(1500 * (i + 1));
    }
  }
  throw new Error(redact(last?.message || last));
}

// 60 cuộc trò chuyện mới cập nhật nhất của 1 trang
export async function listConvs(pg) {
  const j = await getJson(`${config.pancakeBase}/v2/pages/${encodeURIComponent(pg.page_id)}/conversations?${qs({ page_access_token: pg.token })}`);
  return j.conversations || j.data || [];
}

// Cuộc trò chuyện cập nhật trong khoảng thời gian (phân trang) — dùng cho đối soát
export async function listConvsRange(pg, since, until, page) {
  const j = await getJson(`${config.pancakeBase}/v1/pages/${encodeURIComponent(pg.page_id)}/conversations?${qs({ page_access_token: pg.token, since, until, page_number: page, order_by: "updated_at" })}`);
  return j.conversations || j.data || [];
}

export async function listMsgs(pg, c) {
  const cid = c.customer_id || c.customers?.[0]?.id || "";
  const j = await getJson(`${config.pancakeBase}/v1/pages/${encodeURIComponent(pg.page_id)}/conversations/${encodeURIComponent(c.id)}/messages?${qs({ page_access_token: pg.token, customer_id: cid })}`);
  return (j.messages || j.data || []).slice().sort((a, b) => String(a.inserted_at || "").localeCompare(String(b.inserted_at || "")));
}

// --- tiện ích đọc dữ liệu Pancake ---
export const fromPage = (m, pid) => String(m.from?.id) === String(pid);

export function msgText(m) {
  return String(m.message || "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/div>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .trim();
}

export function imgUrls(m) {
  return (m.attachments || []).map(a => ({ t: String(a.type || a.mime_type || "").toLowerCase(), u: a.url || a.payload?.url || a.preview_url || "" }))
    .filter(a => /^https:\/\//.test(a.u) && !a.t.includes("sticker") && (a.t.includes("photo") || a.t.includes("image") || /\.(jpe?g|png|webp)$/i.test(a.u.split("?")[0]))).map(a => a.u).slice(0, 6);
}
// mã video TikTok khách chia sẻ (để biết khách hỏi máy nào)
export const vidIds = m => [...new Set([...JSON.stringify([m.attachments, m.message] || "").matchAll(/(?:\/video\/|\/player\/v1\/|item_id=|video_id=|"item_id":"?|"video_id":"?)(\d{15,})/g)].map(x => x[1]))];
export function imgCount(m) {
  return (m.attachments || []).filter(a => {
    const t = String(a.type || a.mime_type || "").toLowerCase(), u = a.url || a.payload?.url || a.preview_url || "";
    return u && !t.includes("sticker") && (t.includes("photo") || t.includes("image") || /\.(jpe?g|png|webp)$/i.test(u.split("?")[0]));
  }).length;
}

// Pancake trả giờ UTC không kèm múi giờ -> đổi sang mốc thời gian (ms)
export function toMs(a) {
  a = String(a || "").trim();
  if (!a) return 0;
  const hasTz = /([zZ]|[+-]\d\d:?\d\d)$/.test(a);
  const d = new Date(hasTz ? a : a.replace(" ", "T") + "Z");
  return isNaN(d) ? 0 : d.getTime();
}

export const custName = (c, msgs, pid) =>
  c.customers?.[0]?.name || msgs.slice().reverse().find(m => !fromPage(m, pid))?.from?.name || "Khách";
