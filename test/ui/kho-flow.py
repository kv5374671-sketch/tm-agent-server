import json, urllib.request
from playwright.sync_api import sync_playwright
H="http://127.0.0.1:8802"; errs=[]
def kho(): 
    return None
def ok(n,c,e=""): print(("OK  " if c else "FAIL"), n, e, flush=True)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx=b.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True)
    pg=ctx.new_page(); pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: m.type=="error" and "401" not in m.text and errs.append(m.text))
    pg.goto(H+"/app"); pg.fill("#pw","pw"); pg.click("#lgo"); pg.wait_for_selector("#list .row"); pg.wait_for_timeout(800)
    K=lambda: pg.evaluate("fetch('/api/kho').then(r=>r.json()).then(j=>j.kho)")
    pg.click("nav [data-v='kho']"); pg.wait_for_timeout(800)
    # sửa giá + điền Số cho máy Ultra 2
    pg.click("#kgrid .k:has-text('Ultra 2')"); pg.wait_for_timeout(500)
    pg.fill("#kSo","7"); pg.fill("#kGia","12tr5")
    save=pg.query_selector("#sheet button:has-text('Lưu')"); ok("Có nút Lưu khi sửa máy", bool(save))
    save.click(); pg.wait_for_timeout(1200)
    u2=[k for k in K() if k["id"]=="kU2"][0]; ok("Sửa giá + Số lưu được", u2["gia"]==12500000 and u2["so"]=="7", f'{u2["so"]} {u2["gia"]}')
    ok("Ảnh máy còn nguyên sau khi sửa", len(u2.get("anh") or [])==2, str(len(u2.get("anh") or [])))
    # thêm máy mới có ảnh
    n0=len(K()); pg.click("#kAdd"); pg.wait_for_timeout(500)
    pg.fill("#kSo","9"); pg.fill("#kDoi","Series 10"); pg.fill("#kSize","46"); pg.fill("#kMau","titan vàng"); pg.fill("#kPin","99"); pg.fill("#kGia","11tr")
    pg.set_input_files("#kPhI", ["/home/claude/uitest/1-list.png","/home/claude/uitest/2-chat.png"]); pg.wait_for_timeout(2500)
    pg.click("#sheet button:has-text('Lưu')"); pg.wait_for_timeout(2500)
    ks=K(); new=[k for k in ks if k.get("so")=="9"]
    ok("Thêm máy mới", len(ks)==n0+1 and new, str([(k['so'],k['doi'],k['gia']) for k in new]))
    ok("Máy mới có 2 ảnh", new and len(new[0].get("anh") or [])==2, str(new and new[0].get('anh')))
    if new:
        st=pg.evaluate(f"Promise.all({json.dumps(new[0]['anh'])}.map(a=>fetch('/img/'+encodeURIComponent(a)).then(r=>[r.status, r.headers.get('content-type')])))"); ok("Ảnh máy mới mở được", all(s[0]==200 for s in st), str(st))
    pg.screenshot(path="9-kho-after.png")
    # đánh dấu đã bán
    pg.click("#kgrid .k:has-text('Series 10')"); pg.wait_for_timeout(500)
    ban=pg.query_selector("#kBan"); 
    print("  kBan type:", pg.evaluate("[$('kBan').type, $('kBan').checked, $('kBan').parentElement.innerText]"))
    if ban: ban.click(); pg.wait_for_timeout(300); pg.click("#sheet button:has-text('Lưu')"); pg.wait_for_timeout(1500)
    s10=[k for k in K() if k.get("so")=="9"][0]; ok("Bấm Đã bán", s10["status"]=="ban", s10["status"])
    pg.click("#shX") if pg.is_visible("#shX") else None; pg.wait_for_timeout(300)
    # khay: Đã mua, Bỏ qua
    pg.click("nav [data-v='list']"); pg.wait_for_timeout(600); pg.click("#list .row:has-text('Khách Zalo B')"); pg.wait_for_timeout(1000)
    cards=pg.eval_on_selector_all(".sc[data-card]","e=>e.map(x=>x.innerText.replace(/\\n/g,' '))"); ok("Máy đã bán KHÔNG hiện trong thẻ để gửi", not any("titan vàng" in c for c in cards), str(cards)[:160])
    pg.click("#plus"); pg.click("#tQuen"); pg.wait_for_timeout(800)
    t=pg.evaluate("fetch('/api/convs?limit=50').then(r=>r.json()).then(j=>j.convs.find(c=>c.id==='z1'))"); ok("Nút Đã mua", bool(t.get("quen")), str(t.get("quen")))
    pg.click("#back"); pg.wait_for_timeout(500); pg.click("#flt [data-f='quen']"); pg.wait_for_timeout(400)
    ok("Lọc Đã mua thấy khách", "Khách Zalo B" in pg.inner_text("#list"))
    ok("Không lỗi JavaScript", not errs, str(errs)[:300])
    b.close()
