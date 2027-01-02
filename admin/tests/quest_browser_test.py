"""Exercise the exact Admin Studio quest UI against a deterministic API."""
import os
import re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
api = (ROOT / 'src/api.js').read_text().replace('export class AdminError', 'class AdminError').replace('export function createAdminApi', 'function createAdminApi')
editor = (ROOT / 'src/editor.js').read_text().replace('export const ', 'const ').replace('export function ', 'function ')
app = re.sub(r'^import .*\n', '', (ROOT / 'src/app.js').read_text(), flags=re.M)
fixture = r"""
let counter=0;
Object.defineProperty(crypto,'randomUUID',{configurable:true,value:()=>'00000000-0000-4000-8000-'+String(++counter).padStart(12,'0')});
const tid='10000000-0000-4000-8000-000000000001',sid='10000000-0000-4000-8000-000000000002';
const row={id:tid,name:'Draft walk',city:'Bangalore',is_published:false,draft_editable:true,content_version:1,price_paise:0,stops:[{id:sid,name:'Market',order_index:1,lat:12.9,lng:77.6,archived_at:null}],problems:[],stop_count:1};
window.saved=[];window.writes=0;window.conflict=false;
const response=(x,status=200)=> new Response(JSON.stringify(x),{status});
const payload=()=>({tour_id:tid,content_version:row.content_version,draft_editable:row.draft_editable,stops:row.stops,quests:window.saved});
window.fetch=async(url,opt)=>{
 const u=new URL(url),path=u.pathname.replace(/^\/api/,'');
 if(path==='/auth/admin/login') return response({access_token:'fixture',user:{role:'admin'}});
 if(opt.headers.Authorization!=='Bearer fixture') return response({},401);
 if(path==='/admin/tours') return response([row]);
 if(path===('/admin/tours/'+tid)) return response(row);
 if(path===('/admin/tours/'+tid+'/quests')){
   if(opt.method==='PUT'){
     window.writes++;
     if(window.conflict||Number(u.searchParams.get('draft_version'))!==row.content_version)return response({},409);
     window.saved=JSON.parse(opt.body).quests;row.content_version++;
   }
   return response(payload());
 }
 return response([],200);
};
"""
with sync_playwright() as p:
    exe = os.getenv('NOB_CHROMIUM')
    browser = p.chromium.launch(**({'executable_path': exe} if exe else {}))
    page = browser.new_page(viewport={'width': 1280, 'height': 900})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    page.set_content('<!doctype html><main id="app"></main>')
    page.add_style_tag(content=(ROOT / 'styles.css').read_text())
    page.add_script_tag(content='(()=>{'+fixture+'\nconst API_BASE="https://nob-admin.test/api",ADMIN_PEDESTRIAN_ROUTER_URL="";\n'+api+'\n'+editor+'\n'+app+'\n})()')
    def btn(n): return page.get_by_role('button', name=n, exact=True)
    def field(n): return page.get_by_label(n, exact=True)
    field('Admin email').fill('admin@example.test')
    field('Password').fill('test')
    btn('Sign in').click()
    btn('Draft walk').click()
    btn('Quests').click()
    expect(page.get_by_role('heading', name='Walk quests')).to_be_visible()
    btn('+ Add quest').click()
    field('Prompt 1').fill('Which tree?')
    field('Answer options 1 (one per line)').fill('Neem\nBanyan')
    field('Correct option number 1').fill('2')
    btn('+ Add quest').click()
    field('Quest type 2').select_option('observation')
    field('Prompt 2').fill('Find a carved doorway')
    btn('Move quest 2 up').click()
    btn('Save quests').click()
    expect(page.get_by_text('Quests saved. 2 stamp pieces.')).to_be_visible()
    assert page.evaluate('saved.map(q=>q.kind)') == ['observation','quiz']
    assert page.evaluate('saved[1].correct_option_index') == 1
    assert page.evaluate('writes') == 1
    field('Prompt 1').fill('Changed')
    page.evaluate('window.conflict=true')
    btn('Save quests').click()
    expect(page.get_by_role('alert')).to_contain_text('Close and reopen')
    expect(btn('Save quests')).to_be_disabled()
    assert page.evaluate('writes') == 2
    assert not errors, errors
    browser.close()
print('PASS quest editor ordering, confirmed versioned save and conflict recovery')
