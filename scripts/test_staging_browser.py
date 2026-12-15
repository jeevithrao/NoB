"""Actual staging gateway and restart persistence; disposable GitHub CI only."""
import base64
import json
import os
import re
import subprocess
import sys
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

if os.environ.get("NOB_STAGING_TEST")!="disposable-ci" or os.environ.get("COMPOSE_PROJECT_NAME")!="nob-staging-ci":
    raise SystemExit("Refusing non-CI execution")
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"admin/tests"))
from stop_audio_fixture import MP3

W="https://walker.nob.test:8443"
A="https://admin.nob.test:9443"
COMPOSE=["docker","compose","-f","compose.staging.yml"]
EMAIL="ci-staging-admin@example.com"
PASSWORD="ci-staging-only-password-123"
ROUTE={"type":"LineString","coordinates":[[77.5951,12.9774],[77.5946,12.9781],[77.594,12.9788]]}

def data(response,status=200):
    assert response.status==status,(response.status,response.text()[:300])
    return response.json()

# Pin only the ephemeral test certificate's public key in Chromium. curl smoke
# separately verifies TLS chain and hostname; no browser-wide TLS bypass.
cert=Path(os.environ["NOB_CERT_DIR"])/"cert.pem"
key=subprocess.check_output(["openssl","x509","-in",str(cert),"-pubkey","-noout"])
der=subprocess.check_output(["openssl","pkey","-pubin","-outform","DER"],input=key)
import hashlib
spki=base64.b64encode(hashlib.sha256(der).digest()).decode()

with sync_playwright() as p:
    browser=p.chromium.launch(args=["--use-angle=swiftshader","--enable-unsafe-swiftshader",
                                    "--ignore-certificate-errors-spki-list="+spki,
                                    "--no-proxy-server"])
    def outside(route):
        if route.request.url.startswith((A+"/",W+"/")):route.continue_()
        else:route.abort()
    admin_ctx=browser.new_context(viewport={"width":1280,"height":900})
    admin_ctx.route("**/*",outside)
    admin_ctx.add_init_script("""window.nobCspViolations=[];document.addEventListener('securitypolicyviolation',e=>window.nobCspViolations.push({directive:e.effectiveDirective,disposition:e.disposition}))""")
    pg=admin_ctx.new_page()
    errors=[]
    pg.on("pageerror",lambda e:errors.append(str(e)))
    pg.goto(A)
    pg.get_by_label("Admin email").fill(EMAIL)
    pg.get_by_label("Password").fill(PASSWORD)
    pg.get_by_role("button",name="Sign in",exact=True).click()
    expect(pg.get_by_role("heading",name="Walks",exact=True)).to_be_visible(timeout=30000)
    pg.locator("[data-tour]").first.click()
    expect(pg.get_by_role("heading",name="Publishing checklist")).to_be_visible()
    assert pg.evaluate("localStorage.length===0 && sessionStorage.length===0")
    pg.get_by_role("button",name="Close details").click()
    pg.get_by_role("button",name="Sign out",exact=True).click()
    expect(pg.get_by_role("button",name="Sign in",exact=True)).to_be_enabled()
    assert not errors,errors
    assert pg.evaluate("window.nobCspViolations")==[],pg.evaluate("window.nobCspViolations")
    # Verify the policy actually blocks an inline script instead of only
    # asserting its header text. No real content or credentials are used.
    pg.evaluate("""()=>{const s=document.createElement('script');s.textContent='window.nobUnexpectedInline=true';document.head.append(s)}""")
    pg.wait_for_function("window.nobCspViolations.some(v=>v.directive==='script-src-elem'&&v.disposition==='enforce')")
    assert not pg.evaluate("Boolean(window.nobUnexpectedInline)")
    admin_ctx.close()
    print("PASS: actual Admin Studio through HTTPS gateway",flush=True)

    # API requests are restricted to the disposable fixed hostnames. TLS has
    # already been verified by curl; Playwright's request client has no SPKI option.
    api=p.request.new_context(ignore_https_errors=True)
    admin=data(api.post(A+"/api/auth/admin/login",data={"email":EMAIL,"password":PASSWORD,"device_identifier":"ci-staging-browser-admin"}))
    ah={"Authorization":"Bearer "+admin["access_token"]}
    hoods=data(api.get(A+"/api/neighbourhoods?include_empty=true",headers=ah))
    name="CI staging walk "+uuid.uuid4().hex[:8]
    tour=data(api.post(A+"/api/admin/tours",headers=ah,data={"name":name,"city":"Bangalore","neighbourhood_id":hoods[0]["id"],"is_free":True,"price_paise":0,"duration_min":30,"distance_km":1.2}),201)
    tid=tour["id"]
    for i,(lng,lat) in enumerate((ROUTE["coordinates"][0],ROUTE["coordinates"][-1])):
        stop=data(api.post(A+f"/api/admin/tours/{tid}/stops",headers=ah,data={"name":f"CI stop {i+1}","lat":lat,"lng":lng}),201)
        data(api.post(A+f"/api/admin/tours/{tid}/stops/{stop['id']}/audio",headers=ah,multipart={"file":{"name":"silence.mp3","mimeType":"audio/mpeg","buffer":MP3}}),201)
    data(api.put(A+f"/api/admin/tours/{tid}/route",headers=ah,data=ROUTE))
    published=data(api.post(A+f"/api/admin/tours/{tid}/publish",headers=ah))
    device="ci-staging-walker-"+uuid.uuid4().hex
    tokens=data(api.post(W+"/api/auth/signup",data={"email":uuid.uuid4().hex+"@example.com","password":"ci-staging-walker-password-123","full_name":"CI Walker","device_identifier":device,"accepted_terms":True}),201)
    wh={"Authorization":"Bearer "+tokens["access_token"],"X-Device-Id":device}
    data(api.post(W+"/api/purchases",headers=wh,data={"tour_id":tid}),201)
    package=data(api.get(W+f"/api/tours/{tid}/package",headers=wh))
    signed=package["stops"][0]["audio_url"]
    assert signed.startswith(W+"/media/audio/"),"unexpected media origin"
    def check_audio():
        full=api.get(signed)
        assert full.status==200 and full.body()==MP3
        assert full.headers.get("cache-control")=="no-store"
        partial=api.get(signed,headers={"Range":"bytes=0-15"})
        assert partial.status==206 and partial.body()==MP3[:16],(partial.status,len(partial.body()),partial.headers.get("content-range"))
        assert partial.headers.get("content-range")==f"bytes 0-15/{len(MP3)}"
        assert partial.headers.get("cache-control")=="no-store"
        suffix=api.get(signed,headers={"Range":"bytes=-16"})
        assert suffix.status==206 and suffix.body()==MP3[-16:],(suffix.status,len(suffix.body()))
        assert suffix.headers.get("content-range")==f"bytes {len(MP3)-16}-{len(MP3)-1}/{len(MP3)}"
        outside=api.get(signed,headers={"Range":f"bytes={len(MP3)}-"})
        assert outside.status==416,outside.status
        assert outside.headers.get("content-range")==f"bytes */{len(MP3)}"
        invalid=signed.split("?")[0]+"?exp=1&sig=invalid"
        assert api.get(invalid).status==403
        assert api.get(invalid,headers={"Range":"bytes=0-15"}).status==403
        assert api.get(signed.split("?")[0],headers={"Range":"bytes=0-15"}).status in (403,422)
    check_audio()
    print("PASS: authorized MP3, byte range and signature rejection through gateway",flush=True)
    ctx=browser.new_context(viewport={"width":390,"height":844},geolocation={"latitude":12.9774,"longitude":77.5951,"accuracy":3},permissions=["geolocation"],reduced_motion="reduce",service_workers="allow")
    ctx.route("**/*",outside)
    ctx.add_init_script("""window.nobCspViolations=[];document.addEventListener('securitypolicyviolation',e=>window.nobCspViolations.push({directive:e.effectiveDirective,disposition:e.disposition}))""")
    store={"nob.seenIntro":"1","nob.access":tokens["access_token"],"nob.refresh":tokens["refresh_token"],"nob.device":device}
    ctx.add_init_script("for(const [k,v] of Object.entries("+json.dumps(store)+"))localStorage.setItem(k,v)")
    pg=ctx.new_page()
    errors=[]
    pg.on("pageerror",lambda e:errors.append(str(e)))
    pg.goto(W)
    pg.wait_for_function("navigator.serviceWorker.controller!==null",timeout=30000)
    pg.locator(".tabbar").get_by_role("button",name="Profile",exact=True).click(timeout=30000)
    pg.get_by_role("button",name="Settings, Privacy, location, legal",exact=True).click()
    settings=pg.get_by_role("region",name="Offline maps")
    expect(settings.get_by_text("Not downloaded",exact=True)).to_be_visible()
    settings.get_by_role("button",name="Check map availability").click()
    settings.get_by_role("button",name="Download offline map").click(timeout=30000)
    expect(settings.get_by_text("Saved on this device ·",exact=False)).to_be_visible(timeout=60000)
    pg.get_by_role("button",name="Back to Profile",exact=True).click()
    pg.locator(".tabbar").get_by_role("button",name="Bookings",exact=True).click()
    ticket=pg.locator(".ticket-card").filter(has_text=name)
    expect(ticket).to_have_count(1,timeout=30000)
    ticket.locator(".ticket-top").click()
    ticket.get_by_role("button",name="Start walk",exact=True).click()
    # The simulated context was created before the map download. Supply a new
    # GPS reading after the start gate mounts, rather than asking the app to
    # accept an old cached mock timestamp. A weak reading must not auto-confirm.
    # Exercise weak GPS on initialization as well as refreshing it after mount.
    ctx.set_geolocation({"latitude":12.9774,"longitude":77.5951,"accuracy":120})
    try:
        pg.get_by_role("region",name="Map to the starting point",exact=True).wait_for(timeout=30000)
    except Exception:
        # This environment only contains synthetic CI accounts and walks. Do not log
        # headers, signed URLs, local storage, or request bodies.
        print("Start gate screen:", pg.locator("body").inner_text()[:1500], flush=True)
        print("Page errors:", errors, flush=True)
        print("CSP directives:", pg.evaluate("window.nobCspViolations"), flush=True)
        raise
    ctx.set_geolocation({"latitude":12.977401,"longitude":77.5951,"accuracy":120})
    expect(pg.get_by_text("GPS accuracy is low. Confirm only if you are at the starting point.",exact=True)).to_be_visible(timeout=15000)
    expect(pg.get_by_role("button",name="Start walk",exact=True)).to_have_count(0)
    expect(pg.get_by_role("button",name="I'm at the start",exact=True)).to_be_visible()
    ctx.set_geolocation({"latitude":12.977402,"longitude":77.5951,"accuracy":3})
    try:
        expect(pg.get_by_role("button",name="Start walk",exact=True)).to_be_visible(timeout=15000)
    except Exception:
        print("Start gate status:",pg.locator(".nsh-dist").inner_text(),flush=True)
        raise
    pg.get_by_role("button",name="Start walk",exact=True).click(timeout=30000)
    active=pg.get_by_role("region",name="Walk map",exact=True)
    expect(active).to_have_attribute("data-map-mode","offline-vector",timeout=60000)
    expect(active.get_by_text("Offline map · labels unavailable",exact=True)).to_be_visible(timeout=60000)
    expect(pg.locator("audio")).to_have_attribute("src",re.compile(r"^blob:"))
    pg.wait_for_function("document.querySelector('audio').readyState>=2",timeout=30000)
    saved=pg.evaluate('(tid)=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith("nob.pkg.")&&k.endsWith("."+tid))))',tid)
    assert saved["sessionVersion"]==published["content_version"] and saved["route"]==ROUTE
    ctx.set_offline(True)
    active.get_by_role("button",name="Fit whole route").click()
    ctx.set_geolocation({"latitude":12.9788,"longitude":77.594,"accuracy":3})
    expect(active.locator(".nob-vector-stop.now")).to_have_text("2",timeout=30000)
    pg.wait_for_function("document.querySelector('audio').readyState>=2",timeout=30000)
    pg.once("dialog",lambda d:d.accept())
    pg.get_by_role("button",name="End walk early",exact=True).click()
    expect(pg.get_by_text("Saved on this device · sync pending",exact=True)).to_be_visible(timeout=30000)
    # Restart the isolated API and DB without recreating/removing data volumes.
    subprocess.run(COMPOSE+["restart","db","backend","gateway"],check=True,timeout=120)
    for _ in range(60):
        try:
            if api.get(W+"/api/health/ready",timeout=2000).status==200:break
        except Exception:pass
        time.sleep(1)
    else:raise AssertionError("gateway did not recover")
    ctx.set_offline(False)
    pg.evaluate("window.dispatchEvent(new Event('online'))")
    pg.wait_for_function('(uid)=>localStorage.getItem("nob.pending."+uid)===null',arg=tokens["user"]["id"],timeout=30000)
    summary=data(api.get(W+f"/api/sessions/{saved['sessionId']}/summary",headers=wh))
    assert summary["completed"] and summary["stops_visited"]>=2
    check_audio()
    assert not errors,errors
    print("Walker CSP diagnostics (directive only):",pg.evaluate("window.nobCspViolations"),flush=True)
    print("PASS: actual staging PWA map/audio offline, GPS progression, restart recovery and synchronized completion",flush=True)
    ctx.close()
    api.dispose()
    browser.close()
