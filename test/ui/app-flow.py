import json, time, urllib.request, sys
from playwright.sync_api import sync_playwright
H="http://127.0.0.1:8802"; LOG=lambda: json.loads(urllib.request.urlopen("http://127.0.0.1:8801/__log").read())
res=[]; errs=[]
def ok(name, cond, extra=""): res.append(("✅" if cond else "❌", name, extra)); print(("OK  " if cond else "FAIL"), name, extra, flush=True)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx=b.new_context(viewport={"width":390,"height":844}, device_scale_factor=2, is_mobile=True, has_touch=True, user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")
    pg=ctx.new_page(); pg.on("console", lambda m: m.type=="error" and errs.append(m.text)); pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(H+"/app"); pg.wait_for_timeout(800)
    pg.fill("#pw","pw"); pg.click("#lgo"); pg.wait_for_selector("#list .row", timeout=8000); pg.wait_for_timeout(1500)
    sw=pg.evaluate("[document.documentElement.scrollWidth, innerWidth]"); ok("Không tràn ngang trên điện thoại", sw[0]<=sw[1], str(sw))
    rows=pg.eval_on_selector_all("#list .row", "e=>e.map(x=>x.innerText.replace(/\\n/g,' | '))"); ok("Danh sách có khách", len(rows)>=2, rows[0][:60] if rows else "")
    pg.screenshot(path="1-list.png")
    # mở khách TikTok
    pg.click("#list .row:has-text('Khách TikTok A')"); pg.wait_for_selector("#chat:not(.hide)"); pg.wait_for_timeout(1200)
    pg.screenshot(path="2-chat.png")
    cards=pg.eval_on_selector_all(".sc[data-card]", "e=>e.map(x=>[x.dataset.card,x.innerText.replace(/\\n/g,' ')])"); ok("Hiện thẻ máy để bấm", len(cards)>=3, str(cards)[:200])
    n0=len(LOG()["posts"]); u0=len(LOG()["uploads"])
    pg.click(".sc[data-card='kU2']"); pg.wait_for_timeout(5000)
    L=LOG(); new=L["posts"][n0:]
    ok("Bấm thẻ máy KHÔNG có Số → gửi chữ", any("15tr5" in (x.get("message") or "") for x in new), str([x.get("message","")[:40] for x in new]))
    ok("… và gửi đủ 2 ảnh", len(L["uploads"])-u0==2 and sum(1 for x in new if x.get("content_ids"))>=1, f"upload {len(L['uploads'])-u0}")
    toast=pg.inner_text("#toast"); ok("Báo cho mày biết đang gửi", "thẻ" in toast.lower(), toast)
    # gửi chữ
    n0=len(LOG()["posts"]); pg.fill("#txt","Chiếc này tớ để c 15tr thôi nha"); pg.click("#send"); pg.wait_for_timeout(3000)
    new=LOG()["posts"][n0:]; ok("Gõ chữ + bấm Gửi", any(x.get("message")=="Chiếc này tớ để c 15tr thôi nha" for x in new), str(new)[:120])
    ok("Ô nhập trống sau khi gửi", pg.input_value("#txt")=="")
    # dạy: không được gửi khách
    n0=len(LOG()["posts"]); pg.fill("#txt","dạy: khách hỏi ultra thì hỏi tay nam nữ"); pg.click("#send"); pg.wait_for_timeout(2500)
    ok("'dạy:' KHÔNG gửi cho khách", len(LOG()["posts"])==n0)
    # gửi ảnh từ máy
    n0=len(LOG()["posts"]); u0=len(LOG()["uploads"])
    pg.click("#plus"); pg.wait_for_timeout(300); pg.set_input_files("#phIn", ["/home/claude/uitest/2-chat.png"]); pg.wait_for_timeout(1500)
    ok("Chọn ảnh hiện ở khung chờ", pg.eval_on_selector_all("#att img","e=>e.length")>=1)
    pg.click("#send"); pg.wait_for_timeout(5000)
    ok("Gửi ảnh tự chọn", len(LOG()["uploads"])-u0>=1 and len(LOG()["posts"])>n0, f"upload {len(LOG()['uploads'])-u0}")
    pg.screenshot(path="3-after-send.png")
    pg.wait_for_timeout(5000); msgs_ui=pg.inner_text("#msgs"); ok("Tin vừa gửi hiện trong khung chat", "15tr thôi" in msgs_ui)
    pg.click("#back"); pg.wait_for_timeout(800)
    # Zalo: thẻ số 1, xưng anh
    pg.click("#list .row:has-text('Khách Zalo B')"); pg.wait_for_timeout(1200)
    n0=len(LOG()["posts"]); pg.click(".sc[data-card='1']"); pg.wait_for_timeout(5000)
    new=LOG()["posts"][n0:]; m=" ".join(x.get("message","") for x in new)
    ok("Zalo: thẻ Số 1 gửi được", "15tr5" in m, m[:80]); ok("Zalo: khách xưng 'a…e' → thẻ xưng em/anh", (" em " in f" {m} " or "e bán" in m or "anh" in m), m[:120])
    pg.screenshot(path="4-zalo.png"); pg.click("#back"); pg.wait_for_timeout(500)
    # bộ lọc
    for f in ["need","hot","auto","hand","fail","quen","all"]:
        pg.click(f"#flt [data-f='{f}']"); pg.wait_for_timeout(250)
    ok("Bấm hết các bộ lọc không lỗi", True)
    # Bình luận
    pg.click("nav [data-v='cmt']"); pg.wait_for_timeout(1200); pg.screenshot(path="5-cmt.png")
    ok("Tab Bình luận mở được", pg.is_visible("#v-cmt"), pg.inner_text("#v-cmt")[:100].replace("\n"," | "))
    ok("Bình luận mới được trả lời đúng 1 lần", sum(1 for x in LOG()["posts"] if x.get("action")=="reply_comment")==1, str(sum(1 for x in LOG()['posts'] if x.get('action')=='reply_comment')))
    # Kho
    pg.click("nav [data-v='kho']"); pg.wait_for_timeout(1200); pg.screenshot(path="6-kho.png")
    nk=pg.eval_on_selector_all("#kgrid .k","e=>e.length"); ok("Kho hiện đủ máy", nk>=4, str(nk))
    pg.click("#kgrid .k >> nth=0"); pg.wait_for_timeout(800); pg.screenshot(path="7-kho-edit.png")
    ok("Mở sửa máy", pg.is_visible("#sheet"), pg.inner_text("#sheet")[:120].replace("\n"," | "))
    inputs=pg.eval_on_selector_all("#sheet input, #sheet select, #sheet textarea","e=>e.map(x=>(x.id||x.name||x.placeholder)+'='+x.value)")
    print("  fields:", inputs)
    pg.click("#shX"); pg.wait_for_timeout(400)
    # Cài đặt
    pg.click("nav [data-v='set']"); pg.wait_for_timeout(1200); pg.screenshot(path="8-set.png")
    ok("Tab Cài đặt mở được", len(pg.inner_text("#v-set"))>20, pg.inner_text("#v-set")[:150].replace("\n"," | "))
    errs2=[e for e in errs if "401" not in e]; ok("Không có lỗi JavaScript", not errs2, str(errs2)[:300])
    b.close()
print(json.dumps(res, ensure_ascii=False))
