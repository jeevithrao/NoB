"""Consent screen: an account made with an emailed code (no sign-up checkbox) must accept the Terms and Privacy
Policy before using the app; after accepting it is not asked again.
Needs the API on :8000 (EXPOSE_DEV_OTP=true) and the frontend on :5173 with VITE_API_URL=http://localhost:8000.
    python3 frontend/e2e/consent_gate.py
"""
import json, random, time, urllib.request
from playwright.sync_api import sync_playwright

API = 'http://localhost:8000'
email = f"cons_{int(time.time())}_{random.randint(0, 999)}@example.com"
device = f"dev-{random.randint(0, 10**9)}"
def call(path, body):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode(), headers={'content-type': 'application/json'})
    return json.load(urllib.request.urlopen(req))
def ok(label, cond): print(('PASS ' if cond else 'FAIL ') + label); assert cond, label

otp = call('/auth/request-otp', {'email': email})['_dev_otp']
tokens = call('/auth/verify-otp', {'email': email, 'otp': otp, 'device_identifier': device})

with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/opt/pw-browsers/chromium')
    ctx = br.new_context(**p.devices['Pixel 7'])
    ctx.add_init_script(f"""localStorage.setItem('nob.seenIntro','1');localStorage.setItem('nob.access','{tokens['access_token']}');
        localStorage.setItem('nob.refresh','{tokens['refresh_token']}');localStorage.setItem('nob.device','{device}')""")
    pg = ctx.new_page(); pg.on('pageerror', lambda e: print('PAGEERR', str(e)[:300]))
    pg.goto('http://localhost:5173/'); pg.wait_for_selector('text=Loading walks…', state='detached', timeout=15000)
    pg.wait_for_selector('text=One last step', timeout=10000)
    ok('signed-in account without consent lands on the consent screen, not Home', not pg.is_visible('text=Search walks'))
    ok('version is shown next to the checkbox', pg.is_visible('text=version 20'))
    pg.click('text=Accept and continue'); pg.wait_for_timeout(600)
    ok('cannot continue without ticking the box', pg.is_visible('text=Please tick the box to continue.'))
    pg.check('#consentAccept'); pg.click('text=Accept and continue')
    pg.wait_for_selector('text=Search walks', timeout=10000)
    ok('after accepting, the app opens Home', True)
    me = json.load(urllib.request.urlopen(urllib.request.Request(API + '/me', headers={'authorization': 'Bearer ' + tokens['access_token']})))
    ok('server recorded it (consent_required is now false)', me['consent_required'] is False and me['privacy_version'])
    pg.reload(); pg.wait_for_selector('text=Loading walks…', state='detached', timeout=15000); pg.wait_for_timeout(1500)
    ok('reload: not asked again', pg.is_visible('text=Search walks') and not pg.is_visible('text=One last step'))
    br.close()

# "Not now · Sign out" leaves the account signed out
otp = call('/auth/request-otp', {'email': 'x' + email})['_dev_otp']
t2 = call('/auth/verify-otp', {'email': 'x' + email, 'otp': otp, 'device_identifier': device + 'b'})
with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/opt/pw-browsers/chromium')
    ctx = br.new_context(**p.devices['Pixel 7'])
    ctx.add_init_script(f"""localStorage.setItem('nob.seenIntro','1');localStorage.setItem('nob.access','{t2['access_token']}');
        localStorage.setItem('nob.refresh','{t2['refresh_token']}');localStorage.setItem('nob.device','{device}b')""")
    pg = ctx.new_page(); pg.goto('http://localhost:5173/'); pg.wait_for_selector('text=One last step', timeout=15000)
    pg.click('text=Not now · Sign out'); pg.wait_for_timeout(1200)
    ok('declining signs the user out', pg.evaluate("localStorage.getItem('nob.access')") is None)
    br.close()
print('ALL PASSED')
