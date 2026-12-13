import json, urllib.request, sys
from playwright.sync_api import sync_playwright
H="http://127.0.0.1:8802"
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx=b.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True); pg=ctx.new_page()
    cdp=ctx.new_cdp_session(pg); cdp.send("Emulation.setCPUThrottlingRate",{"rate":6})   # giả lập điện thoại yếu
    reqs=[]; pg.on("response", lambda r: "/api/convs" in r.url and reqs.append(r.status))
    pg.goto(H+"/app"); pg.fill("#pw","pw"); pg.click("#lgo"); pg.wait_for_selector("#list .row"); pg.wait_for_timeout(1500)
    pg.evaluate("""window.__m={list:0,msgs:0,sug:0,qr:0}; for (const k of ['list','msgs','sug']) new MutationObserver(()=>__m[k]++).observe(document.getElementById(k),{childList:true});""")
    pg.wait_for_timeout(13000); L=pg.evaluate("__m.list")
    pg.click("#list .row:has-text('Khách TikTok A')"); pg.wait_for_timeout(2500)
    pg.evaluate("__m.msgs=0;__m.sug=0;__m.qr=0; document.getElementById('sug').scrollLeft=200; window.__sl=document.getElementById('sug').scrollLeft")
    r0=len(reqs); pg.wait_for_timeout(13000)
    m=pg.evaluate("[__m.msgs,__m.sug,__sl,document.getElementById('sug').scrollLeft,__m.qr]")
    print(json.dumps({"list_rewrites_13s":L,"chat_msgs_rewrites_13s":m[0],"card_row_rewrites_13s":m[1],"card_row_scroll_before_after":m[2:],"list_fetch_while_in_chat":len(reqs)-r0,"list_status_codes":reqs}))
    b.close()
