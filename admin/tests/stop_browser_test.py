"""Exact source in isolated Chromium, with deterministic admin API mock."""
import os, re, base64
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from stop_audio_fixture import MP3
ROOT=Path(__file__).resolve().parents[1]
api=(ROOT/'src/api.js').read_text().replace('export class AdminError','class AdminError').replace('export function createAdminApi','function createAdminApi')
editor=(ROOT/'src/editor.js').read_text().replace('export const ','const ').replace('export function ','function ')
app=re.sub(r'^import .*\n','',(ROOT/'src/app.js').read_text(),flags=re.M)
css=(ROOT/'styles.css').read_text()
fixture=r'''
Object.defineProperty(crypto,'randomUUID',{configurable:true,value:()=> 'stop-fixture-device'});
const tid='00000000-0000-0000-0000-000000000001',aid='00000000-0000-0000-0000-000000000002',bid='00000000-0000-0000-0000-000000000003',cid='00000000-0000-0000-0000-000000000004';
const row={id:tid,name:'Draft walk',city:'Bangalore',is_published:false,draft_editable:true,content_version:1,price_paise:10000,stops:[{id:aid,name:'Market',narrative_text:'Preserve old story',blurb:'Old blurb',order_index:1,lat:12.9,lng:77.6,trigger_radius_m:30,archived_at:null,audio_filename:null},{id:bid,name:'Temple',order_index:2,lat:12.91,lng:77.61,trigger_radius_m:30,archived_at:null,audio_filename:null}],problems:['Audio missing'],stop_count:2};
// The fixture lives in an IIFE; expose only the test state read by page.evaluate.
window.row=row;window.aid=aid;
window.mutations=[];window.conflict=false;window.audioReads=0;
const response=(x,status=200)=>new Response(status===204?null:JSON.stringify(x),{status});
window.fetch=async(url,opt)=>{
 const u=new URL(url),path=u.pathname.replace(/^\/api/,''),m=opt.method;
 if(path==='/auth/admin/login')return response({access_token:'fixture',user:{role:'admin'}});
 if(opt.headers.Authorization!=='Bearer fixture')return response({},401);
 if(path==='/auth/logout')return response(null,204);
 if(path==='/admin/tours')return response([row]);
 if(path===`/admin/tours/${tid}`)return response(row);
 const prefix=`/admin/tours/${tid}/stops`;if(!path.startsWith(prefix))return response([],200);
 const tail=path.slice(prefix.length).split('/').filter(Boolean);const s=row.stops.find(x=>x.id===tail[0]);
 if(m==='GET'&&tail[1]==='audio'){window.audioReads++;return new Response(Uint8Array.from(atob(AUDIO64),c=>c.charCodeAt(0)),{headers:{'Content-Type':'audio/mpeg'}})}
 const body=opt.body instanceof FormData?{file:opt.body.get('file').name}:opt.body?JSON.parse(opt.body):null;
 window.mutations.push({path,m,body,version:u.searchParams.get('draft_version')});
 if(window.conflict||Number(u.searchParams.get('draft_version'))!==row.content_version)return response({},409);
 let result;
 if(!tail.length){result={...body,id:cid,order_index:row.stops.filter(s=>!s.archived_at).length+1,archived_at:null,audio_filename:null};row.stops.push(result)}
 else if(tail[0]==='order'){result=body.stop_ids.map((id,i)=>{const x=row.stops.find(s=>s.id===id);x.order_index=i+1;return x})}
 else if(tail[1]==='archive'){s.archived_at='2026-12-01';row.stops.filter(x=>!x.archived_at).sort((a,b)=>a.order_index-b.order_index).forEach((x,i)=>x.order_index=i+1);result=s}
 else if(tail[1]==='restore'){s.order_index=row.stops.filter(x=>!x.archived_at).length+1;s.archived_at=null;result=s}
 else if(tail[1]==='audio'){s.audio_filename=m==='DELETE'?null:'fixture-'+row.content_version+'.mp3';result=s}
 else{Object.assign(s,body);result=s}
 row.content_version++;row.stop_count=row.stops.filter(x=>!x.archived_at).length;return response(result);
};
'''
passed=[]
def mark(s):passed.append(s);print('PASS',s,flush=True)
with sync_playwright() as p:
    exe=os.getenv('NOB_CHROMIUM');browser=p.chromium.launch(**({'executable_path':exe} if exe else {}));page=browser.new_page(viewport={'width':1280,'height':900});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto('about:blank');page.set_content('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main id="app"></main></body></html>');page.add_style_tag(content=css);page.add_script_tag(content='(()=>{const AUDIO64="'+base64.b64encode(MP3).decode()+'";\n'+fixture+'\nconst API_BASE="https://nob-admin.test/api";\n'+api+'\n'+editor+'\n'+app+'\n})()')
    def btn(n):return page.get_by_role('button',name=n,exact=True)
    def field(n):return page.get_by_label(n,exact=True)
    def heading(n):expect(page.get_by_role('heading',name=n,exact=True)).to_be_visible()
    def count(n):assert page.evaluate('mutations.length')==n
    def order(names):
        assert page.locator('.route-stop-row input[aria-label^="Stop name"]').evaluate_all("(a)=>a.map(x=>x.value)")==names
    def save():
        btn('Save walk route').click()
        expect(page.get_by_text('Walk route saved.',exact=False)).to_be_visible(timeout=15000)
    field('Admin email').fill('admin@example.test');field('Password').fill('test');btn('Sign in').click();heading('Walks');btn('Draft walk').click();heading('Draft walk')
    expect(btn('Manage draft stops')).to_have_count(0);expect(btn('Edit draft route')).to_have_count(0)
    btn('Walk route').click();heading('Walk route');order(['Market','Temple']);count(0)
    expect(page.locator('[data-stop-marker]')).to_have_count(2);expect(page.get_by_text('Dashed line:',exact=False)).to_be_visible();expect(field('Narration text')).to_have_count(0);mark('Unified route table and automatic numbered map')
    btn('Move Temple up').click();order(['Temple','Market']);count(0)
    save();count(1);assert page.evaluate('mutations[0].version')=='1';mark('Reorder and version-guarded save')
    field('Number of stops').fill('3');btn('Set stops').click();order(['Temple','Market','']);field('Stop name 3').fill('Park');field('Latitude 3').fill('91');field('Longitude 3').fill('77.6');btn('Save walk route').click();expect(page.get_by_role('alert')).to_contain_text('Latitude');count(1)
    field('Google Maps location 3').fill('https://maps.app.goo.gl/example')
    expect(page.get_by_text('Short share link:',exact=False)).to_be_visible()
    btn('Save walk route').click();expect(page.get_by_role('alert')).to_contain_text('Latitude');count(1)
    field('Google Maps location 3').fill('https://www.google.com/maps/search/?api=1&query=12.95%2C77.6')
    expect(page.locator('[data-stop-marker]')).to_have_count(3)
    assert field('Latitude 3').input_value()=='12.95';assert field('Longitude 3').input_value()=='77.6';count(1)
    # Optional unusable link never blocks valid manually entered coordinates.
    field('Longitude 3').fill('77.6');field('Google Maps location 3').fill('https://maps.app.goo.gl/example')
    expect(page.get_by_text('Short share link:',exact=False)).to_be_visible()
    field('Stop name 2').fill('Market updated');save();count(3);assert page.evaluate("row.stops.find(s=>s.id===aid).narrative_text")== 'Preserve old story';assert page.evaluate("row.stops.find(s=>s.id===aid).blurb")== 'Old blurb';assert page.evaluate("mutations.every(m=>!m.body||!('narrative_text' in m.body))");mark('Count, coordinate validation, inline edit and hidden content preservation')
    page.once('dialog',lambda d:d.accept());btn('Remove stop 2').click();page.once('dialog',lambda d:d.accept());save();count(4);order(['Temple','Park']);page.locator('.route-archived summary').click();btn('Restore Market updated').click();save();count(5);order(['Temple','Park','Market updated']);mark('Archive and restore preserve stop identity')
    field('Audio file 3').set_input_files({'name':'invalid.txt','mimeType':'text/plain','buffer':b'x'});expect(page.get_by_role('alert')).to_contain_text('MP3');count(5)
    field('Upload multiple audio files').set_input_files([{'name':'garden.mp3','mimeType':'audio/mpeg','buffer':MP3},{'name':'market.mp3','mimeType':'audio/mpeg','buffer':MP3}])
    field('Assign file 1').select_option(label='2. Park');field('Assign file 2').select_option(label='3. Market updated');btn('Assign files').click();btn('Preview audio 3').click();expect(page.locator('audio')).to_be_visible();save();count(7)
    assert page.evaluate("mutations[5].body.file")=='garden.mp3';assert page.evaluate("mutations[6].body.file")=='market.mp3';mark('Explicit multi-file assignment and uploads')
    btn('Preview audio 3').click();expect(page.locator('audio')).to_be_visible();page.wait_for_function("document.querySelector('audio')?.readyState >= 1");assert page.locator('audio').evaluate('a=>a.duration>0');assert page.evaluate('audioReads')==1
    btn('Remove audio 3').click();page.once('dialog',lambda d:d.accept());save();count(8);assert page.evaluate("row.stops.find(s=>s.id===aid).audio_filename===null");mark('Authenticated preview, detach audio')
    page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1');mark('Route editor mobile width')
    field('Stop name 2').fill('Stale change');page.evaluate('conflict=true');btn('Save walk route').click();expect(page.get_by_role('alert')).to_contain_text('Close and reopen');expect(btn('Save walk route')).to_be_disabled();count(9)
    page.once('dialog',lambda d:d.accept());btn('Back to walk').click();heading('Draft walk');mark('Version conflict blocks retry and refreshes on close')
    assert not errors,errors;assert page.evaluate("mutations.every(m=>!m.path.includes('publish'))");mark('No uncaught page errors or publish requests');browser.close()
print(f'{len(passed)} unified route browser scenarios passed')

