import json, urllib.request, urllib.parse, time
from playwright.sync_api import sync_playwright
H="http://127.0.0.1:8802"; F="http://127.0.0.1:8801"; errs=[]; R=[]
LOG=lambda: json.loads(urllib.request.urlopen(F+"/__log").read())
def ok(n,c,e=""): R.append(bool(c)); print(("OK  " if c else "FAIL"), n, str(e)[:200], flush=True)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    pg=b.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True).new_page()
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: m.type=="error" and "401" not in m.text and errs.append(m.text))
    pg.goto(H+"/app"); pg.fill("#pw","pw"); pg.click("#lgo"); pg.wait_for_selector("#list .row"); pg.wait_for_timeout(1000)
    # nạp lịch sử như từ Mac
    now=int(time.time()*1000)
    hist=[{"k":"giá ultra 2 bn e","ai":"Chiếc Ultra 2 giá 15tr5 cậu ơi","f":"Dạ Ultra 2 em bán 15tr5 anh ạ","at":now-3600e3},{"k":"còn k","f":"tớ còn c ơi","m":1,"at":now-7200e3}]
    r=pg.evaluate("h => fetch('/api/set/hist',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({v:h})}).then(r=>r.json())", hist); ok("Nạp lịch sử Mac lên máy chủ", r.get("ok"))
    pg.click("#list .row:has-text('Khách TikTok A')"); pg.wait_for_timeout(1500)
    pg.click("#sug .sc.ai"); pg.wait_for_timeout(2500)
    sysp=LOG()["lastSys"]; ok("AI soạn có dùng 'AI viết → Khánh sửa' từ Mac", "Dạ Ultra 2 em bán 15tr5 anh ạ" in sysp and "giá ultra 2 bn e" in sysp)
    ok("AI soạn có dùng 'cách Khánh tự nhắn' từ Mac", "tớ còn c ơi" in sysp)
    pg.click("#back"); pg.wait_for_timeout(300)
    pg.click("nav [data-v='set']"); pg.wait_for_timeout(1500)
    ok("Có mục Học từ tin thật", "Học từ tin thật" in pg.inner_text("#v-set"))
    pg.click("#hocRun"); pg.wait_for_timeout(11000)
    t=pg.inner_text("#sHoc"); ok("Phân tích ra luật để duyệt", "LUẬT THỬ" in t and "Duyệt" in t, t[:200])
    pg.click("[data-hap='0']"); pg.wait_for_timeout(1200)
    kt=pg.evaluate("fetch('/api/set/kien_thuc').then(r=>r.json())").get("v",""); ok("Duyệt → luật vào kiến thức agent", "LUẬT THỬ" in kt and "Khánh duyệt" in kt, kt[-160:])
    ok("Hiện 'Đã duyệt'", "Đã duyệt" in pg.inner_text("#sHoc"))
    pg.click("[data-hbo='1']"); pg.wait_for_timeout(1200)
    kt=pg.evaluate("fetch('/api/set/kien_thuc').then(r=>r.json())").get("v",""); ok("Bỏ → KHÔNG thêm vào kiến thức", "LUẬT BỎ" not in kt)
    pg.click("[data-hap='0']") if pg.query_selector("[data-hap='0']") else None
    kt2=pg.evaluate("fetch('/api/set/kien_thuc').then(r=>r.json())").get("v",""); ok("Không thêm trùng luật", kt2.count("LUẬT THỬ")==1)
    pg.screenshot(path="11-hoc.png", full_page=True)
    ok("Không lỗi JavaScript", not errs, errs)
    b.close()
print(f"\n{sum(R)}/{len(R)} OK")
