# T&M Agent — máy chủ

Phần lõi của T&M Agent chạy 24/7 trên máy chủ, thay cho cái Mac ở shop.

## Lộ trình

| Giai đoạn | Máy chủ làm gì | Mac |
|---|---|---|
| 1 | Chỉ đọc: kéo tin Pancake, đo khách chờ bao lâu, đối soát bình luận | Vẫn gửi như cũ |
| **2+3 (bản này)** | Gửi tin, trả lời bình luận, thẻ máy, AI tự hỏi nhu cầu, tình huống tự gửi, Telegram, app điện thoại `/app` | Làm chính cho tới khi bật `MODE=live` |

**Mặc định là TẬP DƯỢT** (`MODE` không đặt): máy chủ soạn và quyết định nhưng **không gửi** gì cho khách, chỉ ghi "định gửi" lên trang số liệu.
Chỉ khi đặt `MODE=live` mới gửi thật — lúc đó **phải tắt agent trên Mac** để khách không nhận 2 lần.

## Triển khai trên Railway

1. railway.com → **New Project** → **Deploy from GitHub repo** → chọn `tm-agent-server`.
2. Bấm vào dịch vụ vừa tạo → **Variables** → thêm:

   | Tên | Giá trị |
   |---|---|
   | `PAGES` | `[{"name":"TikTok tm.store.thumua","page_id":"...","token":"..."}, ...]` — chép từ Cài đặt app trên Mac, **mỗi trang một khối** |
   | `ADMIN_PASS` | mật khẩu mở trang số liệu (tự đặt, dài) |
   | `WEBHOOK_KEY` | một chuỗi ngẫu nhiên, dùng để thử webhook Pancake |
   | `DATA_DIR` | `/data` |
   | `ANTHROPIC_API_KEY` | khoá API Claude (để AI soạn tin) |
   | `CLAUDE_MODEL` | (không bắt buộc) mặc định `claude-sonnet-5-5` |
   | `TG_TOKEN`, `TG_CHAT` | bot Telegram báo khách đủ thông tin / cần mày |
   | `SYNC_KEY` | khoá để app Mac chuyển Kho, ảnh, luật, bài dạy lên máy chủ |
   | `MODE` | để trống = tập dượt; `live` = gửi thật |

3. Chuột phải dịch vụ (hoặc **Settings**) → **Add Volume** → đường dẫn gắn: `/data` (để dữ liệu không mất khi khởi động lại).
4. **Settings → Networking → Generate Domain** để có địa chỉ dạng `https://tm-agent-server-xxx.up.railway.app`.
5. Mở địa chỉ đó: tên đăng nhập gõ gì cũng được, mật khẩu là `ADMIN_PASS`.

Token và mật khẩu **chỉ dán trong Railway**, không dán vào chat, không đưa vào code.

## Trang số liệu

- Máy chủ đang chạy không, lần đọc Pancake gần nhất.
- **Phát hiện tin khách mới mất bao lâu** (để so với Mac).
- Theo ngày: số tin khách, bình luận, số khách, **khách chờ shop trả lời bao lâu**, số tin chưa ai trả lời quá 30 phút.
- Đối soát bình luận N ngày với Pancake (chỉ đếm).
- Số lần Pancake gọi webhook (nếu bật được webhook trong Pancake: `https://<địa chỉ>/webhook/pancake?k=<WEBHOOK_KEY>`).

## Chạy thử trên máy

```
npm test      # chạy với Pancake giả, không cần token
```

Cần Node 22.13 trở lên (dùng SQLite có sẵn trong Node, không cài thêm gói nào).
