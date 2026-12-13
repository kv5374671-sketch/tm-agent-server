# Test bấm app như trên điện thoại (Pancake GIẢ, không chạm khách thật)
1. `node test/ui/sim.mjs $PWD/src &`  → máy chủ thật ở :8802, Pancake giả ở :8801
2. Nạp Kho + ảnh giả qua /import (xem đầu kho-flow.py hoặc app-flow.py)
3. `python3 test/ui/app-flow.py` (tin nhắn, thẻ máy, ảnh, dạy:, bình luận, bộ lọc, cài đặt)
4. `python3 test/ui/kho-flow.py` (sửa máy, thêm máy có ảnh, đã bán, đã mua) — chạy trên sim mới
Cần Chrome + Python Playwright.
