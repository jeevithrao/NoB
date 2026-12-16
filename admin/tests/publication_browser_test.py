"""Mocked browser test of publication confirmations, rehearsal and conflict handling."""
import os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
api=(ROOT/'src/api.js').read_text().replace('export class AdminError','class AdminError').replace('export function createAdminApi','function createAdminApi')
editor=(ROOT/'src/editor.js').read_text().replace('export const ','const ').replace('export function ','function ')
app=re.sub(r'^import .*\n','',(ROOT/'src/app.js').read_text(),flags=re.M)
fixture=r'''
Object.defineProperty(crypto,'randomUUID',{configurable:true,value:()=> 'preview-fixture'});
const tid='00000000-0000-0000-0000-000000000001',sid='00000000-0000-0000-0000-000000000002';
const row={id:tid,name:'Draft walk',city:'Bangalore',is_published:false,draft_editable:true,content_version:1,price_paise:10000,description:'Test',stops:[{id:sid,name:'Market',order_index:1,lat:12.9,lng:77.6,trigger_radius_m:30,narrative_text:'Story',archived_at:null}],problems:['Missing narration'],stop_count:1,route:null};
window.mutations=[];window.ready=()=>{row.problems=[];row.route={type:'LineString',coordinates:[[77.6,12.9],[77.61,12.91]]}};window.conflict=false;
window.fetch=async(url,opt)=>{
 const u=new URL(url),p=u.pathname.replace(/^\/api/,''),m=opt.method;
 const res=(v,status=200)=>new Response(JSON.stringify(v),{status});
 if(p==='/auth/admin/login')return res({access_token:'fixture',user:{role:'admin'}});
 if(opt.headers.Authorization!=='Bearer fixture')return res({},401);
 if(p==='/admin/tours')return res([row]);
 if(p===`/admin/tours/${tid}`)return res(row);
 if(m==='POST'&&p.startsWith(`/admin/tours/${tid}/`)){
  mutations.push({p,version:u.searchParams.get('draft_version')});
  if(conflict)return res({},409);
  row.is_published=p.endsWith('/publish');row.draft_editable=false;row.content_version++;return res(row)
 }
 return res({},404)
};
'''
with sync_playwright() as p:
    exe=os.getenv('NOB_CHROMIUM')
    browser=p.chromium.launch(**({'executable_path':exe} if exe else {}))
    page=browser.new_page(viewport={'width':1280,'height':900});errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto('about:blank');page.set_content('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main id="app"></main></body></html>')
    page.add_style_tag(content=(ROOT/'styles.css').read_text())
    page.add_script_tag(content='(()=>{'+fixture+'\nconst API_BASE="https://nob-admin.test/api";\n'+api+'\n'+editor+'\n'+app+'\n})()')
    def btn(n):return page.get_by_role('button',name=n,exact=True)
    def field(n):return page.get_by_label(n,exact=True)
    field('Admin email').fill('admin@example.test');field('Password').fill('test-only');btn('Sign in').click();btn('Draft walk').click();btn('Preview').click()
    expect(btn('Publish walk')).to_have_count(0)
    btn('Rehearse first stop').click();expect(page.get_by_role('heading',name='Market',exact=True)).to_be_visible();expect(page.get_by_text('Story',exact=True)).to_have_count(0)
    btn('Finish rehearsal').click();expect(page.get_by_role('heading',name='Rehearsal complete')).to_be_visible()
    assert page.evaluate('mutations.length')==0
    btn('Close preview').click();page.evaluate('ready()');btn('Draft walk').click();btn('Preview').click()
    expect(btn('Publish walk')).to_be_disabled()
    field('I reviewed this version and intend to publish it.').check()
    page.once('dialog',lambda d:d.dismiss());btn('Publish walk').click()
    assert page.evaluate('mutations.length')==0
    page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    page.once('dialog',lambda d:d.accept());btn('Publish walk').click();expect(page.get_by_text('Walk published.',exact=True)).to_be_visible()
    assert page.evaluate('mutations[0].version')=='1'
    expect(btn('Withdraw walk')).to_be_disabled()
    field('I intend to withdraw this walk.').check();page.evaluate('conflict=true')
    page.once('dialog',lambda d:d.accept());btn('Withdraw walk').click();expect(page.get_by_role('alert')).to_contain_text('Publication is paused')
    expect(btn('Withdraw walk')).to_be_disabled()
    assert page.evaluate('mutations.length')==2
    btn('Close preview').click();page.evaluate('conflict=false');btn('Preview').click()
    field('I intend to withdraw this walk.').check();page.once('dialog',lambda d:d.accept());btn('Withdraw walk').click()
    expect(page.get_by_text('Walk withdrawn.',exact=True)).to_be_visible()
    expect(btn('Publish walk')).to_have_count(0)
    assert not errors,errors
    browser.close()
print('PASS: rehearsal is read-only, blockers, confirmation/cancellation, mobile, stale withdrawal, historical read-only')
