"""Verify the real compiled prototype splash, replay and reduced motion."""
import os
from playwright.sync_api import sync_playwright, expect

url=os.environ.get("NOB_URL","http://127.0.0.1:5173")
with sync_playwright() as p:
    exe=os.getenv("NOB_CHROMIUM")
    browser=p.chromium.launch(**({"executable_path":exe} if exe else {}))
    page=browser.new_page(viewport={"width":390,"height":844})
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.goto(url)
    intro=page.locator(".brand-intro")
    expect(intro).to_be_visible()
    expect(intro.locator(".brand-intro-layer")).to_have_count(5)
    assert intro.locator("video").count()==0
    page.wait_for_function("document.querySelector('.brand-intro-final') && Number(getComputedStyle(document.querySelector('.brand-intro-final')).opacity) === 1 && document.querySelector('.brand-intro-final').naturalWidth > 0",timeout=4000)
    expect(page.get_by_role("button",name="Skip",exact=True)).to_be_visible(timeout=5000)
    page.get_by_role("button",name="Skip",exact=True).click()
    page.get_by_role("button",name="↺ Replay intro",exact=True).click()
    expect(intro).to_be_visible()
    expect(page.get_by_role("button",name="Skip",exact=True)).to_be_visible(timeout=5000)
    assert not errors, errors
    reduced=browser.new_page(viewport={"width":390,"height":844},reduced_motion="reduce")
    reduced.add_init_script("""window.reducedLogo=false;
      new MutationObserver(()=>{const logo=document.querySelector('.brand-intro-final');
        if(logo) window.reducedLogo=getComputedStyle(logo).opacity==='1' &&
          getComputedStyle(document.querySelector('.brand-intro-layer')).display==='none';
      }).observe(document,{childList:true,subtree:true});""")
    reduced.goto(url)
    expect(reduced.get_by_role("button",name="Skip",exact=True)).to_be_visible(timeout=5000)
    assert reduced.evaluate("window.reducedLogo")
    browser.close()
print("PASS: layered logo ends complete, replay and reduced motion")
