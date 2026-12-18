"""Isolated Chromium regression of exact admin source with deterministic mock API.
No live accounts, payments, or tours are touched. Real integration is tested separately.
"""
import os
import re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
api = (ROOT/'src/api.js').read_text().replace('export class AdminError','class AdminError').replace('export function createAdminApi','function createAdminApi')
editor = (ROOT/'src/editor.js').read_text().replace('export const ', 'const ').replace('export function ', 'function ')
app = re.sub(r'^import .*\n','',(ROOT/'src/app.js').read_text(),flags=re.M)
css = (ROOT/'styles.css').read_text()
fixture = r'''
Object.defineProperty(crypto,'randomUUID',{configurable:true,value:()=> 'draft-fixture-device'});
const liveId='00000000-0000-0000-0000-000000000001', usedId='00000000-0000-0000-0000-000000000002', newId='00000000-0000-0000-0000-000000000003', hoodId='00000000-0000-0000-0000-000000000004';
const records=[{id:liveId,name:'Live walk',city:'Bangalore',is_published:true,content_version:2,stop_count:1,price_paise:15000,draft_editable:false,problems:[],stops:[]},{id:usedId,name:'Previously purchased draft',city:'Bangalore',is_published:false,content_version:3,stop_count:1,price_paise:20000,draft_editable:false,problems:[],stops:[]}];
window.mutations=[];window.conflict=false;window.failCreate=false;window.hoodFailure=false;
const response=(x,status=200)=>new Response(status===204?null:JSON.stringify(x),{status});
window.fetch=async(url,opt)=>{
 const u=new URL(url),p=u.pathname.replace(/^\/api/,''),m=opt.method;
 if(p==='/auth/admin/login')return response({access_token:'fixture',user:{role:'admin',email:'admin@example.test'}});
 if(opt.headers.Authorization!=='Bearer fixture')return response({},401);
 if(p==='/auth/logout')return response(null,204);
 if(p==='/neighbourhoods')return window.hoodFailure?response({},503):response(u.searchParams.get('city')==='Bangalore'?[{id:hoodId,name:'Gandhi Bazaar'}]:[]);
 if(p==='/admin/tours'&&m==='GET')return response(records.slice(0,Number(u.searchParams.get('limit'))||25));
 if(p==='/admin/tours'&&m==='POST'){
   const body=JSON.parse(opt.body);window.mutations.push({m,p,body});
   if(window.failCreate)return response({},503);
   const row={...body,id:newId,is_published:false,content_version:1,stop_count:0,draft_editable:true,problems:['Add at least one stop.'],stops:[],route:null};records.unshift(row);return response(row,201);
 }
 if(p.startsWith('/admin/tours/')){
   const row=records.find(x=>x.id===p.split('/').at(-1));if(!row)return response({},404);
   if(m==='GET')return response(row);
   const body=JSON.parse(opt.body);window.mutations.push({m,p,body,version:u.searchParams.get('draft_version')});
   if(window.conflict||row.is_published||!row.draft_editable||Number(u.searchParams.get('draft_version'))!==row.content_version)return response({},409);
   Object.assign(row,body,{content_version:row.content_version+1});return response(row);
 }
 return response([]);
};
'''
passed=[]
def mark(n):passed.append(n);print('PASS',n,flush=True)
with sync_playwright() as p:
    exe=os.getenv('NOB_CHROMIUM');browser=p.chromium.launch(**({'executable_path':exe} if exe else {}));ctx=browser.new_context(viewport={'width':1280,'height':900});page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto('about:blank');page.set_content('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main id="app"></main></body></html>');page.add_style_tag(content=css);page.add_script_tag(content='(()=>{'+fixture+'\nconst API_BASE="https://nob-admin.test/api";\n'+api+'\n'+editor+'\n'+app+'\n})()')
    def heading(n):expect(page.get_by_role('heading',name=n,exact=True)).to_be_visible()
    def btn(n):return page.get_by_role('button',name=n,exact=True)
    def field(n):return page.get_by_label(n,exact=True)
    def count(n):assert page.evaluate('mutations.length')==n
    def new():btn('+ Add walk').click();heading('Add walk');expect(btn('Save changes')).to_be_enabled()
    page.get_by_label('Admin email').fill('admin@example.test');page.get_by_label('Password').fill('test-only');btn('Sign in').click();heading('Walks')
    for name in ['Live walk','Previously purchased draft']:
        btn(name).click();heading(name);expect(btn('Walk details')).to_have_count(0);btn('Close details').click()
    count(0);mark('Live and previously purchased drafts remain read-only')
    new();field('Walk name').fill('Test walk');field('Price (₹)').fill('1e2');btn('Save changes').click();expect(page.get_by_role('alert')).to_contain_text('valid price');count(0);mark('Invalid currency blocked before network request')
    field('Price (₹)').fill('199.05');field('Duration (minutes)').fill('1441');btn('Save changes').click();expect(page.get_by_role('alert')).to_contain_text('Duration');count(0);mark('Invalid duration rejected')
    field('Duration (minutes)').fill('60');field('Distance (km)').fill('1.50');field('Description').fill('Original <script>window.xss=1</script>');page.locator('.walk-extra summary').click();field('Difficulty').select_option('Easy');field('Neighbourhood').select_option(label='Gandhi Bazaar')
    field('City').fill('Mysuru');btn('Save changes').click();expect(page.get_by_role('alert')).to_contain_text('Load neighbourhoods');count(0);field('City').fill('Bangalore');mark('City and neighbourhood consistency before save')
    page.once('dialog',lambda d:d.dismiss());btn('Purchases').click();heading('Add walk');expect(field('Walk name')).to_have_value('Test walk');count(0);mark('Unsaved navigation can be cancelled without losing fields')
    page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1');page.emulate_media(reduced_motion='reduce');mark('Draft form fits mobile viewport')
    btn('Save changes').click();heading('Test walk');expect(btn('Walk details')).to_be_visible();count(1);body=page.evaluate('mutations[0].body');assert body['price_paise']==19905 and body['neighbourhood_id'].endswith('004') and 'is_published' not in body;assert page.evaluate('window.xss===undefined');mark('Draft creation, exact price, literal text, no publish')
    btn('Walk details').click();heading('Walk details');expect(btn('Save changes')).to_be_enabled();expect(field('Walk name')).to_have_value('Test walk');expect(field('Price (₹)')).to_have_value('199.05');page.locator('.walk-extra summary').click();expect(field('Neighbourhood')).to_have_value('00000000-0000-0000-0000-000000000004');mark('Existing draft fields prefilled')
    field('Walk name').fill('Updated draft');field('Free walk').check();expect(field('Price (₹)')).to_be_disabled();btn('Save changes').click();heading('Updated draft');count(2);m=page.evaluate('mutations[1]');assert m['m']=='PUT' and m['version']=='1' and m['body']['is_free'] is True and m['body']['price_paise']==0;mark('Guarded update and free-price normalization')
    btn('Walk details').click();heading('Walk details');expect(btn('Save changes')).to_be_enabled();field('Walk name').fill('Stale edit');page.evaluate('conflict=true');btn('Save changes').click();expect(page.get_by_role('alert')).to_contain_text('Reload the walk');expect(btn('Save changes')).to_be_disabled();expect(field('Walk name')).to_have_value('Stale edit');count(3);mark('Conflict retains input and blocks blind retry')
    page.once('dialog',lambda d:d.accept());btn('Cancel').click();heading('Updated draft');count(3);mark('Explicit discard returns to saved draft')
    new();field('Walk name').fill('Uncertain create');field('Free walk').check();page.evaluate('failCreate=true');btn('Save changes').click();expect(page.get_by_role('alert')).to_contain_text('check the latest server state');expect(btn('Save changes')).to_be_disabled();count(4);mark('Uncertain create cannot duplicate via retry')
    assert not errors,errors;assert page.evaluate("mutations.every(m=>['POST','PUT'].includes(m.m)&&!m.p.includes('publish'))");mark('No publish requests or uncaught page errors')
    browser.close()
print(f'{len(passed)} draft editor browser scenarios passed (mock API)')
