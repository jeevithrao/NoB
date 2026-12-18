"""Real Chromium UI tests with deterministic mocked API responses. Never calls a real backend."""
import json
import os
import mimetypes
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
ID = '00000000-0000-0000-0000-000000000001'
ID2 = '00000000-0000-0000-0000-000000000002'
TOURS = [dict(id=ID, name='Gandhi Bazaar', city='Bengaluru', is_published=True, content_version=3, stop_count=2, price_paise=19900), dict(id=ID2,name='Cubbon Park <script>window.xss=1</script>',city='Bengaluru',is_published=False,content_version=1,stop_count=1,price_paise=0)]
DETAIL = dict(TOURS[0], description='A walk through the market.', problems=['Stop 2 needs audio.'], route={'type':'LineString','coordinates':[[77.5,12.9],[77.51,12.91]]}, stops=[{'order_index':1,'name':'Market','audio_filename':'market.mp3','archived_at':None},{'order_index':2,'name':'Old stop','audio_filename':None,'archived_at':'2026-10-01'}])
url = 'https://nob-admin.test/'
passed=[]
def mark(name): passed.append(name); print('PASS',name)

try:
    with sync_playwright() as p:
        executable = os.getenv('NOB_CHROMIUM')
        browser = p.chromium.launch(**({'executable_path':executable} if executable else {}))
        ctx = browser.new_context(viewport={'width':1280,'height':900})
        page = ctx.new_page(); errors=[]; calls=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        mode={'role':'admin','probe_denied':False,'expire':False,'fail':False,'many':False,'logout_fail':False,'slow':False}
        def mock(route):
            req=route.request; path=req.url.split('/api',1)[1]; calls.append((req.method,path,req.headers.get('authorization')))
            headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Cache-Control':'no-store'}
            def send(data,status=200): route.fulfill(status=status,headers=headers,content_type='application/json',body='' if status==204 else json.dumps(data))
            if req.method=='OPTIONS': return send({},204)
            if path=='/auth/admin/login':
                payload=req.post_data_json
                assert payload['email']=='admin@example.test' and payload['device_identifier'].startswith('admin-')
                if payload['password']!='test-only': return send({},401)
                return send({'access_token':'fixture-token','refresh_token':'fixture-refresh','user':{'role':mode['role'],'email':'admin@example.test','full_name':'Admin Tester'}})
            if req.headers.get('authorization')!='Bearer fixture-token': return send({},401)
            if path=='/auth/logout': return send({},503 if mode['logout_fail'] else 204)
            if mode['expire']: return send({},401)
            if mode['probe_denied']: return send({},403)
            if mode['fail'] and path.startswith('/admin/purchases'): return send({},503)
            if path.startswith('/admin/tours?'):
                if 'limit=1&' in path: return send(TOURS[:1])
                if mode['many']: return send([dict(TOURS[0],name=f'Walk {i}') for i in range(25)] if 'offset=0' in path else [])
                return send(TOURS)
            if path==f'/admin/tours/{ID}': return send(DETAIL)
            if path.startswith('/admin/purchases?'): return send([{'booking_ref':'TEST-01','status':'completed','amount_paise':19900,'is_locked':True,'created_at':'2026-10-01T00:00:00Z'}])
            if path.startswith('/admin/audit?'): return send([{'action':'tour.publish','entity_type':'tour','entity_id':ID,'created_at':'2026-10-01T00:00:00Z'}])
            return send({},404)
        def static(route):
            relative=route.request.url.removeprefix(url).split('?',1)[0] or 'index.html'
            file=(ROOT/relative).resolve()
            if (relative not in ('index.html','styles.css','src/app.js','src/api.js','src/config.js','src/editor.js') and not file.is_relative_to(ROOT/'assets')) or not file.is_relative_to(ROOT) or not file.is_file(): return route.fulfill(status=404,body='Not found')
            route.fulfill(status=200,content_type=mimetypes.guess_type(file.name)[0] or 'text/plain',body=file.read_bytes())
        page.route(url+'**',static)
        page.route(url+'api/**',mock)
        def login(password='test-only'):
            page.get_by_label('Admin email').fill('admin@example.test'); page.get_by_label('Password').fill(password); page.get_by_role('button',name='Sign in',exact=True).click()
        def heading(name): expect(page.get_by_role('heading',name=name,exact=True)).to_be_visible(timeout=10000)
        def login_visible(): expect(page.get_by_role('button',name='Sign in',exact=True)).to_be_enabled(timeout=10000)
        page.goto(url); login_visible(); assert not calls; mark('Unauthenticated UI makes no API call')
        page.wait_for_function('document.querySelector(".login-logo").naturalWidth > 0')
        page.evaluate('document.fonts.ready')
        assert page.evaluate("Array.from(document.fonts).some(f=>f.family.includes('DM Sans')&&f.status==='loaded')")
        mark('Actual Footnotes logo and bundled typography load')
        login('wrong'); expect(page.get_by_role('alert')).to_contain_text('Sign-in failed'); login_visible(); mark('Invalid credentials rejected')
        mode['role']='user'; login(); expect(page.get_by_role('alert')).to_contain_text('Administrator access'); login_visible(); mark('Non-admin denied in UI')
        mode['role']='admin';mode['probe_denied']=True;login();login_visible();expect(page.get_by_role('alert')).to_contain_text('Administrator access');mode['probe_denied']=False;mark('Server authorization failure denies access')
        login();heading('Walks');expect(page.get_by_role('button',name='Gandhi Bazaar',exact=True)).to_be_visible();mark('Admin login and live/draft walk list')
        assert page.evaluate('localStorage.length===0 && sessionStorage.length===0'); assert not ctx.cookies();mark('No tokens in local/session storage or cookies')
        assert page.evaluate('window.xss===undefined');expect(page.get_by_text('Cubbon Park <script>window.xss=1</script>',exact=True)).to_be_visible();mark('Server text rendered literally, no script injection')
        page.get_by_label('Filter publication status').select_option('draft');expect(page.get_by_role('button',name='Gandhi Bazaar',exact=True)).to_have_count(0);page.get_by_label('Filter publication status').select_option('all');page.get_by_role('searchbox').fill('nothing');expect(page.get_by_text('No walks match this page.',exact=False)).to_be_visible();page.get_by_role('searchbox').fill('Gandhi');expect(page.get_by_role('button',name='Gandhi Bazaar',exact=True)).to_be_visible();mark('Search and live/draft filter')
        page.get_by_role('button',name='Gandhi Bazaar',exact=True).click();heading('Gandhi Bazaar');expect(page.get_by_text('Stop 2 needs audio.')).to_be_visible();expect(page.get_by_role('cell',name='Archived',exact=True)).to_be_visible();expect(page.get_by_text('2 recorded points')).to_be_visible();page.get_by_role('button',name='Close details').click();expect(page.get_by_role('button',name='Gandhi Bazaar',exact=True)).to_be_focused();mark('Publishing blockers, archived stops and route count; focus restoration')
        mode['fail']=True;page.get_by_role('button',name='Purchases',exact=True).click();expect(page.get_by_role('alert')).to_contain_text('Server request failed');mode['fail']=False;page.get_by_role('button',name='Retry').click();expect(page.get_by_text('TEST-01')).to_be_visible();mark('Purchases error state and retry')
        page.get_by_role('button',name='Audit log',exact=True).click();expect(page.get_by_text('tour.publish')).to_be_visible();mark('Audit log')
        mode['many']=True;page.get_by_role('button',name='Walks',exact=True).click();expect(page.get_by_role('button',name='Next page')).to_be_enabled();page.get_by_role('button',name='Next page').click();expect(page.get_by_text('Page 2')).to_be_visible();expect(page.get_by_role('button',name='Next page')).to_be_disabled();page.get_by_role('button',name='Previous page').click();expect(page.get_by_text('Page 1')).to_be_visible();mode['many']=False;mark('Pagination boundaries')
        page.set_viewport_size({'width':390,'height':844});page.get_by_role('button',name='Walks',exact=True).click();expect(page.get_by_role('button',name='Gandhi Bazaar',exact=True)).to_be_visible();assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1');page.emulate_media(reduced_motion='reduce');assert page.get_by_role('button',name='Sign out').evaluate("el=>getComputedStyle(el).transitionDuration==='0s'");mark('Mobile width and reduced motion')
        page.reload();login_visible();assert not page.evaluate('localStorage.length || sessionStorage.length');mark('Reload loses in-memory session')
        login();heading('Walks');mode['expire']=True;page.get_by_role('button',name='Audit log',exact=True).click();login_visible();expect(page.get_by_role('alert')).to_contain_text('session expired');mode['expire']=False;mark('Expired token clears UI')
        login();heading('Walks');mode['logout_fail']=True;page.get_by_role('button',name='Sign out').click();login_visible();expect(page.get_by_role('alert')).to_contain_text('Server logout could not be confirmed');mode['logout_fail']=False;mark('Logout clears local state even when server fails')
        login();heading('Walks');page.get_by_role('button',name='Sign out').click();login_visible();mark('Successful logout')
        assert not errors, errors
        assert all(m in ('GET','OPTIONS') or path in ('/auth/admin/login','/auth/logout') for m,path,_ in calls)
        mark('No unexpected page errors or content mutation requests')
        browser.close()
finally:
    pass
print(f'{len(passed)} browser scenarios passed (mock API; not live integration)')
