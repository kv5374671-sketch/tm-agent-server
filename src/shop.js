// Luật bán hàng của Khánh dùng chung (chép nguyên từ app Mac): xưng hô, thẻ máy, giá, kho.
import { db, kvGet } from "./db.js";

const PW = w => new RegExp(`(^|[^\\p{L}])(${w})(?=$|[^\\p{L}])`, "iu");
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);

export const fmtGia = n => { n = +n || 0; if (!n) return ""; if (n % 1e5) return n.toLocaleString("vi-VN") + "đ"; const tr = Math.floor(n / 1e6), r = (n % 1e6) / 1e5; return tr ? `${tr}tr${r || ""}` : `${n / 1e3}k`; };

// msgs: [{me, t}] cũ -> mới; name: tên khách
export function xungOf(msgs, name) {
  const ms = (msgs || []).slice(-30);
  const mine = ms.filter(m => m.me).map(m => m.t || "").reverse(), cust = ms.filter(m => !m.me).map(m => m.t || "").reverse();
  const all = cust.join(" \n ");
  if (PW("cho anh|anh muốn|anh hỏi|anh lấy|anh xem|anh cần|anh ở|anh đang|anh mua|của anh|cho a|a muốn|a hỏi|a lấy|a cần|a xem|a mua").test(all)) return { y: "anh", m: "em" };
  if (PW("cho chị|chị muốn|chị hỏi|chị lấy|chị xem|chị cần|chị ở|chị đang|chị mua|của chị").test(all)) return { y: "chị", m: "em" };
  for (const t of mine) {
    if (PW("anh ơi|dạ anh|anh nhé|anh nha|anh ạ").test(t)) return { y: "anh", m: "em" };
    if (PW("chị ơi|dạ chị|chị nhé|chị nha|chị ạ").test(t)) return { y: "chị", m: "em" };
  }
  const goiEm = t => /(^|[^\p{L}])(e|em)\s*[?!.,~…:)(\p{Extended_Pictographic}]*\s*$/iu.test(t)
    || PW("e ơi|em ơi|e nhé|em nhé|e nha|em nha|e ạ|em ạ|e nhá|em nhá|shop e|shop em|bên e|bên em|e có|em có|e còn|em còn|nhé e|nha e|ạ e").test(t);
  if (cust.some(goiEm)) {
    const ten = String(name || "");
    if (/(^|\s)thị(\s|$)/iu.test(ten)) return { y: "chị", m: "em" };
    if (/(^|\s)văn(\s|$)/iu.test(ten)) return { y: "anh", m: "em" };
    return { y: "a/c", Y: "Anh/chị", m: "em" };
  }
  return { y: "c", Y: "Cậu", m: "tớ" };
}

const CARD_MO = [(m, x) => `Chiếc ${m} này ${x.m} bán {g} ${x.y} ơi`, (m, x) => `${cap(x.m)} gửi ${x.y} chiếc ${m} nhaa, giá {g} ạ`, (m, x) => `Chiếc ${m} này giá {g} nha ${x.y}`];
const CARD_BH = x => `Chiếc này ${x.m} bảo hành 12 tháng 1 đổi 1, lỗi đổi mới k sửa chữa nhaa`;
let cardRR = 0;

// lan2: đã gửi thẻ máy cho khách này rồi -> không hỏi "ở đâu nhỉ" nữa (Khánh 09/12)
export function cardMsg(k, msgs, name, lan2) {
  const x = xungOf(msgs, name);
  const ten = [k.doi, k.size ? k.size + "mm" : "", k.mau].filter(Boolean).join(" ");
  const i = cardRR++;
  const l1 = CARD_MO[i % CARD_MO.length](ten, x).replace("{g}", fmtGia(k.gia));
  const bh = String(k.bh || "").replace(/\s+,/g, ",").trim();
  const ct = [k.pin ? "pin " + k.pin + "%" : "", bh ? bh.charAt(0).toLowerCase() + bh.slice(1) : ""].filter(Boolean).join(", ");
  return [l1, ct ? cap(ct) : "", CARD_BH(x), lan2 ? "" : `${x.Y || cap(x.y)} ở đâu nhỉ`].filter(Boolean).join(" \n");
}

export const khoAll = () => db.prepare("SELECT * FROM kho ORDER BY CAST(so AS INTEGER), so").all().map(k => ({ ...k, anh: JSON.parse(k.anh || "[]"), vids: JSON.parse(k.vids || "[]") }));
export const khoCon = () => khoAll().filter(k => k.status !== "ban" && k.gia > 0);

export function khoText() {
  const kho = khoAll();
  const line = k => `${k.so || "-"} | ${k.doi} | ${k.size ? k.size + "mm" : ""} | ${k.mau || ""} | pin ${k.pin || "?"}% | ${k.bh || ""} | ${k.gia ? fmtGia(k.gia) : "CHƯA CÓ GIÁ (không báo giá, chuyển Khánh)"} | ${k.status === "ban" ? "ĐÃ BÁN" : "CÒN"}`;
  const gia = (kvGet("gia", []) || []).filter(x => x.tu || x.den);
  return (kho.length ? "so | đời | size | chất liệu, màu | pin | BH/ghi chú | giá | tình trạng\n" + kho.map(line).join("\n") : "(kho trống)")
    + (gia.length ? `\n\n# BẢNG GIÁ THAM KHẢO THEO ĐỜI — chỉ dùng khi máy khách hỏi KHÔNG có trong danh sách máy; nói "tầm … tuỳ chiếc", không hứa giá cố định\n` + gia.map(x => `${x.m}: ${[x.tu, x.den].filter(Boolean).join(" - ")}`).join("\n") : "");
}

// 5 câu trả lời bình luận, không xưng hô (Khánh chốt 08/12)
export const BL_DEFAULT = ["Ib shop nhaa, shop gửi giá với ảnh thật liền ạ", "Nhắn tin cho shop để xem giá chi tiết nha ạ", "Ib shop nhó, shop tư vấn chiếc hợp nhất ạ", "Inbox shop để nhận giá + video máy thật nhaa", "Ib shop nha ạ, shop báo giá liền luôn"];
export const blList = () => { const l = kvGet("bl", null); return Array.isArray(l) && l.length ? l : BL_DEFAULT; };
