# Test các tính năng mới chuyển từ Mac sang (14/12)
import json, urllib.request
from playwright.sync_api import sync_playwright
H="http://127.0.0.1:8802"; F="http://127.0.0.1:8801"; errs=[]; R=[]
LOG=lambda: json.loads(urllib.request.urlopen(F+"/__log").read())
say=lambda c,t: urllib.request.urlopen(F+"/__say?"+urllib.parse.urlencode({"c":c,"t":t}))
import urllib.parse
def ok(n,c,e=""): R.append(bool(c)); print(("OK  " if c else "FAIL"), n, str(e)[:160], flush=True)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    pg=b.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True).new_page()
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: m.type=="error" and "401" not in m.text and errs.append(m.text))
    pg.goto(H+"/app"); pg.fill("#pw","pw"); pg.click("#lgo"); pg.wait_for_selector("#list .row"); pg.wait_for_timeout(1500)
    # Telegram khách nóng: khách A nhắn "lấy"
    t0=len(LOG()["tgs"]); say("a1","ok tớ lấy chiếc này, ship về hà nội nhé"); pg.wait_for_timeout(4000)
    tg=LOG()["tgs"][t0:]; ok("Báo Telegram khi khách đang chốt", any("ĐANG CHỐT" in x for x in tg), tg)
    pg.wait_for_timeout(6500)
    ok("Dòng khách hiện '🔥 Đang chốt'", "Đang chốt" in pg.inner_text("#list"))
    # bộ lọc mới
    for f,lb in [("hot","Nóng"),("back","Trả lời lại"),("mua","Khách mua"),("today","Hôm nay"),("skip","Đã bỏ qua"),("mute","Đã ẩn")]:
        ok(f"Có bộ lọc {lb}", pg.query_selector(f"#flt [data-f='{f}']") is not None)
    pg.click("#flt [data-f='hot']"); pg.wait_for_timeout(300); ok("Lọc Nóng thấy khách A", "Khách TikTok A" in pg.inner_text("#list"))
    pg.select_option("#chf","zl"); pg.click("#flt [data-f='all']"); pg.wait_for_timeout(300)
    ok("Lọc kênh Zalo chỉ còn khách Zalo", "Khách Zalo B" in pg.inner_text("#list") and "Khách TikTok A" not in pg.inner_text("#list"))
    pg.select_option("#chf","all"); pg.wait_for_timeout(300)
    # câu mẫu
    pg.click("#list .row:has-text('Khách TikTok A')"); pg.wait_for_timeout(2000)
    q=pg.eval_on_selector_all("#qr button","e=>e.map(x=>x.innerText)"); ok("Hiện câu mẫu bấm nhanh", len(q)>=5, q[:3])
    pg.click("#qr button >> nth=0"); pg.wait_for_timeout(300); ok("Bấm câu mẫu → điền vào ô nhập", pg.input_value("#txt")==q[0], pg.input_value("#txt"))
    pg.fill("#txt",""); pg.type("#txt","/nhích"); pg.wait_for_timeout(400)
    q2=pg.eval_on_selector_all("#qr button:not(.e)","e=>e.map(x=>x.innerText)"); ok("Gõ / để tìm câu mẫu", len(q2)==1 and "nhích" in q2[0], q2)
    pg.click("#qr button:not(.e) >> nth=0"); n0=len(LOG()["posts"]); pg.click("#send"); pg.wait_for_timeout(3000)
    ok("Gửi câu mẫu", any("nhích" in (x.get("message") or "") for x in LOG()["posts"][n0:]))
    # sửa câu mẫu
    pg.click("#qr button.e"); pg.wait_for_timeout(500); pg.click("#mAdd"); pg.fill("#mList .it:last-child textarea","Câu mẫu thử 123"); pg.click("#mSave"); pg.wait_for_timeout(1500)
    ok("Thêm câu mẫu mới", any("thử 123" in x for x in pg.eval_on_selector_all("#qr button","e=>e.map(x=>x.innerText)")))
    q3=pg.eval_on_selector_all("#qr button:not(.e)","e=>e.map(x=>x.innerText)"); ok("Câu vừa dùng lên đầu", "nhích" in q3[0], q3[:2])
    # khách mua
    pg.click("#plus"); pg.wait_for_timeout(200); pg.click("#tMua"); pg.wait_for_timeout(1500)
    pg.click("#back"); pg.wait_for_timeout(1000); pg.click("#flt [data-f='mua']"); pg.wait_for_timeout(300)
    ok("Gắn Khách mua + lọc thấy", "Khách TikTok A" in pg.inner_text("#list")); ok("Dòng có nhãn Mua", "Mua" in pg.inner_text("#list"))
    pg.click("#flt [data-f='all']")
    # bỏ qua: lần 1 ẩn khỏi Chưa trả lời, khách nhắn lại thì hiện; lần 2 ẩn hẳn
    say("z1","alo e ơi"); pg.wait_for_timeout(8000)
    pg.click("#flt [data-f='need']"); pg.wait_for_timeout(300); ok("Khách Zalo đang ở Chưa trả lời", "Khách Zalo B" in pg.inner_text("#list"))
    pg.click("#list .row:has-text('Khách Zalo B')"); pg.wait_for_timeout(1500); pg.click("#plus"); pg.wait_for_timeout(200); pg.click("#tSkip"); pg.wait_for_timeout(1500)
    pg.wait_for_timeout(6500); pg.click("#flt [data-f='need']"); pg.wait_for_timeout(300)
    ok("Bỏ qua lần 1 → rời Chưa trả lời", "Khách Zalo B" not in pg.inner_text("#list"))
    pg.click("#flt [data-f='skip']"); pg.wait_for_timeout(300); ok("… nằm ở Đã bỏ qua", "Khách Zalo B" in pg.inner_text("#list"))
    say("z1","sao e k trả lời"); pg.wait_for_timeout(8500); pg.click("#flt [data-f='need']"); pg.wait_for_timeout(300)
    ok("Khách nhắn thêm → hiện lại", "Khách Zalo B" in pg.inner_text("#list"))
    pg.click("#list .row:has-text('Khách Zalo B')"); pg.wait_for_timeout(1500); pg.click("#plus"); pg.wait_for_timeout(200); pg.click("#tSkip"); pg.wait_for_timeout(1500); pg.wait_for_timeout(6500)
    pg.click("#flt [data-f='all']"); pg.wait_for_timeout(300); ok("Bỏ qua lần 2 → ẩn hẳn khỏi Tất cả", "Khách Zalo B" not in pg.inner_text("#list"))
    pg.click("#flt [data-f='mute']"); pg.wait_for_timeout(300); ok("… nằm ở Đã ẩn", "Khách Zalo B" in pg.inner_text("#list"))
    pg.click("#list .row:has-text('Khách Zalo B')"); pg.wait_for_timeout(1200); pg.click("#plus"); pg.wait_for_timeout(200)
    ok("Nút đổi thành Bỏ ẩn", "Bỏ ẩn" in pg.inner_text("#tSkip")); pg.click("#tSkip"); pg.wait_for_timeout(1500); pg.click("#back"); pg.wait_for_timeout(7000)
    pg.click("#flt [data-f='all']"); pg.wait_for_timeout(300); ok("Bỏ ẩn → hiện lại", "Khách Zalo B" in pg.inner_text("#list"))
    # lướt
    say("a1","còn chiếc nào khác k"); pg.wait_for_timeout(8000)
    pg.click("#luot"); pg.wait_for_timeout(2000)
    ok("▶ Lướt mở khách đang chờ", pg.is_visible("#chat") and pg.is_visible("#next"), pg.inner_text("#cname"))
    first=pg.inner_text("#cname"); pg.click("#next"); pg.wait_for_timeout(2000)
    ok("Tiếp › sang khách khác hoặc báo hết", pg.inner_text("#cname")!=first or "Hết" in pg.inner_text("#toast"), pg.inner_text("#cname")+" | "+pg.inner_text("#toast"))
    if pg.is_visible("#chat"): pg.click("#back"); pg.wait_for_timeout(500)
    # bảng giá
    pg.click("nav [data-v='set']"); pg.wait_for_timeout(1200)
    pg.fill("#sGia tr:last-child .gm","Series 10"); pg.fill("#sGia tr:last-child .gt","7tr"); pg.fill("#sGia tr:last-child .gd","8tr5"); pg.click("#sGiaSave"); pg.wait_for_timeout(1000)
    g=pg.evaluate("fetch('/api/set/gia').then(r=>r.json())"); ok("Lưu bảng giá", g.get("v") and g["v"][0]["m"]=="Series 10", g)
    pg.screenshot(path="10-set.png", full_page=True)
    ok("Không lỗi JavaScript", not errs, errs)
    b.close()
print(f"\n{sum(R)}/{len(R)} OK")
