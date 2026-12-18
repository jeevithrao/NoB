"""Offline Chromium DOM fixture. Inlines exact app and CSS, replaces only imports/config,
uses a deterministic fetch mock, and instruments storage. Not an HTTP/live integration test."""
import json, os, re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[1]
api=(ROOT/'src/api.js').read_text().replace('export class AdminError','class AdminError').replace('export function createAdminApi','function createAdminApi')
app=re.sub(r'^import .*\n','',(ROOT/'src/app.js').read_text(),flags=re.M)
editor=(ROOT/'src/editor.js').read_text().replace('export const ', 'const ').replace('export function ', 'function ')
css=(ROOT/'styles.css').read_text()
fixture=r'''
window.mode={role:'admin',denied:false,expire:false,fail:false,many:false,logoutFail:false};
window.calls=[];window.storageReads=0;
for(const key of ['localStorage','sessionStorage']) Object.defineProperty(window,key,{configurable:true,get(){window.storageReads++;throw Error('Storage not permitted in fixture')}});
Object.defineProperty(crypto,'randomUUID',{configurable:true,value:()=> 'test-fixture-device'});
const ID='00000000-0000-0000-0000-000000000001',ID2='00000000-0000-0000-0000-000000000002';
const tours=[{id:ID,name:'Gandhi Bazaar',city:'Bengaluru',is_published:true,content_version:3,stop_count:2,price_paise:19900},{id:ID2,name:'Cubbon Park <script>window.xss=1</script>',city:'Bengaluru',is_published:false,content_version:1,stop_count:1,price_paise:0}];
const detail={...tours[0],description:'A walk through the market.',problems:['Stop 2 needs audio.'],route:{type:'LineString',coordinates:[[77.5,12.9],[77.51,12.91]]},stops:[{order_index:1,name:'Market',audio_filename:'market.mp3',archived_at:null},{order_index:2,name:'Old stop',audio_filename:null,archived_at:'2026-10-01'}]};
window.fetch=async(url,opt)=>{
  const u=new URL(url),path=u.pathname.replace(/^\/api/,''),mode=window.mode;
  window.calls.push({method:opt.method,path,auth:opt.headers.Authorization??null});
  const res=(x,status=200)=>new Response(status===204?null:JSON.stringify(x),{status});
  if(path==='/auth/admin/login'){
    const b=JSON.parse(opt.body);if(b.password!=='test-only')return res({},401);
    if(b.email!=='admin@example.test'||!b.device_identifier.startsWith('admin-'))throw Error('Bad login contract');
    return res({access_token:'fixture-token',refresh_token:'fixture-refresh',user:{role:mode.role,email:b.email,full_name:'Admin Tester'}});
  }
  if(opt.headers.Authorization!=='Bearer fixture-token')return res({},401);
  if(path==='/auth/logout')return res({},mode.logoutFail?503:204);
  if(mode.expire)return res({},401);if(mode.denied)return res({},403);
  if(path==='/admin/tours'){
    if(u.searchParams.get('limit')==='1')return res(tours.slice(0,1));
    if(mode.many)return res(u.searchParams.get('offset')==='0'?Array.from({length:25},(_,i)=>({...tours[0],name:`Walk ${i}`})):[]);
    return res(mode.cleanPreview?tours.map(x=>({...x,name:x.id===ID2?'Cubbon Park':x.name})):tours);
  }
  if(path===`/admin/tours/${ID}`)return res(detail);
  if(path==='/admin/purchases')return mode.fail?res({},503):res([{booking_ref:'TEST-01',status:'completed',amount_paise:19900,is_locked:true,created_at:'2026-10-01T00:00:00Z'}]);
  if(path==='/admin/audit')return res([{action:'tour.publish',entity_type:'tour',entity_id:ID,created_at:'2026-10-01T00:00:00Z'}]);
  return res({},404);
};
'''
passed=[]
def mark(n):passed.append(n);print('PASS',n,flush=True)
with sync_playwright() as p:
    exe=os.getenv('NOB_CHROMIUM');browser=p.chromium.launch(**({'executable_path':exe} if exe else {}));ctx=browser.new_context(viewport={'width':1280,'height':900});page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    def boot():
        page.goto('about:blank');page.set_content('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main id="app"></main></body></html>');page.add_style_tag(content=css);page.add_script_tag(content='(()=>{'+fixture+'\nconst API_BASE="https://nob-admin.test/api";\n'+api+'\n'+editor+'\n'+app+'\n})()')
    def mode(**kwargs):page.evaluate('(v)=>Object.assign(window.mode,v)',kwargs)
    def login(password='test-only'):
        page.get_by_label('Admin email').fill('admin@example.test');page.get_by_label('Password').fill(password);page.get_by_role('button',name='Sign in',exact=True).click()
    def heading(n):expect(page.get_by_role('heading',name=n,exact=True)).to_be_visible()
    def login_visible():expect(page.get_by_role('button',name='Sign in',exact=True)).to_be_enabled()
    boot();login_visible();assert page.evaluate('calls.length===0');mark('Unauthenticated UI makes no API call')
    login('wrong');expect(page.get_by_role('alert')).to_contain_text('Sign-in failed');login_visible();mark('Invalid credentials rejected')
    mode(role='user');login();expect(page.get_by_role('alert')).to_contain_text('Administrator access');login_visible();mark('Non-admin denied in UI')
    mode(role='admin',denied=True);login();expect(page.get_by_role('alert')).to_contain_text('Administrator access');login_visible();mode(denied=False);mark('Server authorization denial blocks dashboard')
    login();heading('Walks');expect(page.get_by_role('button',name='Gandhi Bazaar',exact=True)).to_be_visible();mark('Admin login and live/draft list')
    assert page.evaluate('storageReads===0');mark('No local/session storage access (instrumented)')
    assert page.evaluate('window.xss===undefined');expect(page.get_by_text('Cubbon Park <script>window.xss=1</script>',exact=True)).to_be_visible();mark('Server text is literal; script not executed')
    if os.getenv('NOB_PREVIEW_PATH'):
        # Capture a normal sample title, not the hostile test string. No app code changes.
        mode(cleanPreview=True)
        page.get_by_role('button',name='Walks',exact=True).click();expect(page.get_by_role('button',name='Cubbon Park',exact=True)).to_be_visible();page.screenshot(path=os.environ['NOB_PREVIEW_PATH'],full_page=True)
        mode(cleanPreview=False);page.get_by_role('button',name='Walks',exact=True).click();expect(page.get_by_text('Cubbon Park <script>window.xss=1</script>',exact=True)).to_be_visible()
    page.get_by_label('Filter publication status').select_option('draft');expect(page.get_by_role('button',name='Gandhi Bazaar',exact=True)).to_have_count(0);page.get_by_label('Filter publication status').select_option('all');page.get_by_role('searchbox').fill('nothing');expect(page.get_by_text('No walks match this page.',exact=False)).to_be_visible();page.get_by_role('searchbox').fill('Gandhi');expect(page.get_by_role('button',name='Gandhi Bazaar',exact=True)).to_be_visible();mark('Search and publication filter')
    page.get_by_role('button',name='Gandhi Bazaar',exact=True).click();heading('Gandhi Bazaar');expect(page.get_by_text('Stop 2 needs audio.')).to_be_visible();expect(page.get_by_role('cell',name='Archived',exact=True)).to_be_visible();expect(page.get_by_text('2 recorded points')).to_be_visible();page.get_by_role('button',name='Close details').click();expect(page.get_by_role('button',name='Gandhi Bazaar',exact=True)).to_be_focused();mark('Publishing blockers, archived stops, route and focus restoration')
    mode(fail=True);page.get_by_role('button',name='Purchases',exact=True).click();expect(page.get_by_role('alert')).to_contain_text('Server request failed');mode(fail=False);page.get_by_role('button',name='Retry').click();expect(page.get_by_text('TEST-01')).to_be_visible();mark('Purchases error recovery')
    page.get_by_role('button',name='Audit log',exact=True).click();expect(page.get_by_text('tour.publish')).to_be_visible();mark('Audit log')
    mode(many=True);page.get_by_role('button',name='Walks',exact=True).click();expect(page.get_by_role('button',name='Next page')).to_be_enabled();page.get_by_role('button',name='Next page').click();expect(page.get_by_text('Page 2')).to_be_visible();expect(page.get_by_role('button',name='Next page')).to_be_disabled();page.get_by_role('button',name='Previous page').click();expect(page.get_by_text('Page 1')).to_be_visible();mode(many=False);mark('Pagination boundaries')
    page.set_viewport_size({'width':390,'height':844});page.get_by_role('button',name='Walks',exact=True).click();expect(page.get_by_role('button',name='Gandhi Bazaar',exact=True)).to_be_visible();assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1');page.emulate_media(reduced_motion='reduce');assert page.get_by_role('button',name='Sign out').evaluate("el=>getComputedStyle(el).transitionDuration==='0s'");mark('Mobile width and reduced motion')
    assert page.evaluate("calls.every(c=>c.method==='GET'||['/auth/admin/login','/auth/logout'].includes(c.path))");mark('No content mutation requests')
    boot();login_visible();assert page.evaluate('storageReads===0');mark('Fresh document has no remembered session')
    login();heading('Walks');mode(expire=True);page.get_by_role('button',name='Audit log',exact=True).click();login_visible();expect(page.get_by_role('alert')).to_contain_text('session expired');mode(expire=False);mark('Expired session clears UI')
    login();heading('Walks');mode(logoutFail=True);page.get_by_role('button',name='Sign out').click();login_visible();expect(page.get_by_role('alert')).to_contain_text('Server logout could not be confirmed');mode(logoutFail=False);mark('Logout failure clears local state')
    login();heading('Walks');page.get_by_role('button',name='Sign out').click();login_visible();mark('Successful logout')
    assert not errors,errors;mark('No uncaught page errors')
    browser.close()
print(f'{len(passed)} isolated browser scenarios passed')
