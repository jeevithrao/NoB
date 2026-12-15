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
const row={id:tid,name:'Draft walk',city:'Bangalore',is_published:false,draft_editable:true,content_version:1,price_paise:10000,stops:[{id:aid,name:'Market',order_index:1,lat:12.9,lng:77.6,trigger_radius_m:30,archived_at:null,audio_filename:null},{id:bid,name:'Temple',order_index:2,lat:12.91,lng:77.61,trigger_radius_m:30,archived_at:null,audio_filename:null}],problems:['Audio missing'],stop_count:2};
window.mutations=[];window.conflict=false;window.audioReads=0;window.failAudioFile=null;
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
 if(window.conflict||Number(u.searchParams.get('draft_version'))!==row.content_version||(tail[1]==='audio'&&window.failAudioFile===body.file))return response({},409);
 let result;
 if(!tail.length){result={...body,id:cid,order_index:row.stops.filter(s=>!s.archived_at).length+1,archived_at:null,audio_filename:null};row.stops.push(result)}
 else if(tail[0]==='order'){result=body.stop_ids.map((id,i)=>{const x=row.stops.find(s=>s.id===id);x.order_index=i+1;return x})}
 else if(tail[1]==='archive'){s.archived_at='2026-12-01';row.stops.filter(x=>!x.archived_at).sort((a,b)=>a.order_index-b.order_index).forEach((x,i)=>x.order_index=i+1);result=s}
 else if(tail[1]==='restore'){s.order_index=row.stops.filter(x=>!x.archived_at).length+1;s.archived_at=null;result=s}
 else if(tail[1]==='audio'){s.audio_filename='fixture-'+row.content_version+'.mp3';result=s}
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
    def active():return page.get_by_role('list',name='Active stop order')
    def order(names):expect(active().locator('strong')).to_have_text(names)
    field('Admin email').fill('admin@example.test');field('Password').fill('test');btn('Sign in').click();heading('Walks');btn('Draft walk').click();heading('Draft walk');btn('Manage draft stops').click();heading('Manage draft stops');order(['Market','Temple']);count(0);mark('Open draft stop manager')
    btn('Move Temple up').click();order(['Temple','Market']);count(0);expect(btn('Add stop')).to_be_disabled();btn('Reset order').click();order(['Market','Temple']);mark('Keyboard order is local until saved; reset works')
    active().locator('.drag-handle').first.drag_to(active().locator('li').nth(1));order(['Temple','Market']);count(0);btn('Save order').click();expect(page.get_by_text('Stop order saved.',exact=True)).to_be_visible();count(1);assert page.evaluate('mutations[0].version')=='1';mark('Drag reorder and explicit version-guarded save')
    btn('Add stop').click();heading('Add stop');field('Stop name').fill('Park');field('Latitude').fill('91');field('Longitude').fill('77.6');btn('Save stop').click();expect(page.get_by_role('alert')).to_contain_text('Latitude');count(1);field('Latitude').fill('12.95');field('Narration text').fill('Story');btn('Save stop').click();expect(page.get_by_text('Stop added.',exact=True)).to_be_visible();order(['Temple','Market','Park']);count(2);mark('Validate and add stop')
    btn('Edit Park').click();heading('Edit stop');expect(field('Latitude')).to_have_value('12.95');field('Stop name').fill('Garden');page.once('dialog',lambda d:d.dismiss());btn('Purchases').click();heading('Edit stop');expect(field('Stop name')).to_have_value('Garden');btn('Save stop').click();expect(page.get_by_text('Stop updated.',exact=True)).to_be_visible();order(['Temple','Market','Garden']);count(3);mark('Edit stop and preserve unsaved data')
    page.once('dialog',lambda d:d.accept());btn('Archive Market').click();expect(page.get_by_text('Stop archived.',exact=True)).to_be_visible();order(['Temple','Garden']);expect(btn('Restore Market')).to_be_visible();count(4);page.once('dialog',lambda d:d.accept());btn('Restore Market').click();expect(page.get_by_text('Stop restored.',exact=True)).to_be_visible();order(['Temple','Garden','Market']);count(5);mark('Archive without deleting and restore to end')
    btn('Audio for Market').click();heading('Stop audio');field('MP3 narration (max 25 MB)').set_input_files({'name':'invalid.txt','mimeType':'text/plain','buffer':b'x'});btn('Upload narration').click();expect(page.get_by_role('alert')).to_contain_text('MP3');count(5);field('MP3 narration (max 25 MB)').set_input_files({'name':'sample.mp3','mimeType':'audio/mpeg','buffer':MP3});btn('Upload narration').click();expect(page.get_by_text('Narration uploaded.',exact=True)).to_be_visible();count(6);assert page.evaluate('mutations[5].body.file')=='sample.mp3';mark('Reject invalid file and upload multipart MP3')
    btn('Audio for Market').click();btn('Load audio preview').click();expect(page.locator('audio')).to_be_visible();page.wait_for_function("document.querySelector('audio')?.readyState >= 1");assert page.locator('audio').evaluate('a=>a.duration>0');assert page.evaluate('audioReads')==1;btn('Back to stops').click();expect(page.locator('audio')).to_have_count(0);mark('Authenticated audio preview decodes and closes')
    page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1');mark('Stop manager mobile width')
    btn('Upload multiple MP3s').click();heading('Upload narrations')
    audio=lambda name:{'name':name,'mimeType':'audio/mpeg','buffer':MP3}
    field('Select MP3 narrations').set_input_files({'name':'wrong.txt','mimeType':'text/plain','buffer':b'x'})
    expect(page.get_by_role('alert')).to_contain_text('MP3');expect(btn('Upload matched narrations')).to_be_disabled();count(6)
    field('Select MP3 narrations').set_input_files([audio('temple.mp3'),audio('garden.mp3')])
    expect(btn('Upload matched narrations')).to_be_disabled()
    field('Stop for temple.mp3').select_option(label='1. Temple')
    field('Stop for garden.mp3').select_option(label='1. Temple')
    expect(btn('Upload matched narrations')).to_be_disabled();count(6)
    field('Stop for garden.mp3').select_option(label='2. Garden')
    btn('Preview file temple.mp3').click();expect(page.locator('audio')).to_be_visible()
    page.wait_for_function("document.querySelector('audio')?.readyState >= 1")
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    page.evaluate("failAudioFile='garden.mp3'")
    page.once('dialog',lambda d:d.accept());btn('Upload matched narrations').click()
    expect(page.get_by_role('alert')).to_contain_text('1 of 2 narrations confirmed')
    expect(btn('Upload matched narrations')).to_be_disabled();count(8)
    assert page.evaluate('Number(mutations[7].version)===Number(mutations[6].version)+1')
    page.once('dialog',lambda d:d.accept());btn('Close stop manager').click();heading('Draft walk')
    page.evaluate('failAudioFile=null');btn('Manage draft stops').click();btn('Upload multiple MP3s').click()
    field('Select MP3 narrations').set_input_files([audio('garden.mp3'),audio('market-new.mp3')])
    field('Stop for garden.mp3').select_option(label='2. Garden')
    field('Stop for market-new.mp3').select_option(label='3. Market · audio attached')
    page.once('dialog',lambda d:d.dismiss());btn('Upload matched narrations').click();count(8)
    page.once('dialog',lambda d:d.accept());btn('Upload matched narrations').click()
    expect(page.get_by_text('2 of 2 narrations attached. Review the audio before publishing.',exact=True)).to_be_visible()
    count(10);assert page.evaluate('Number(mutations[9].version)===Number(mutations[8].version)+1')
    btn('Back to stops').click();expect(page.get_by_text('3 of 3 active stops have audio.',exact=True)).to_be_visible()
    mark('Bulk MP3 validation, explicit assignments, local preview, partial failure/reload, replacement confirmation and versioned save')
    btn('Edit Garden').click();field('Stop name').fill('Stale change');page.evaluate('conflict=true');btn('Save stop').click();expect(page.get_by_role('alert')).to_contain_text('Reload the walk');expect(btn('Save stop')).to_be_disabled();count(11);page.once('dialog',lambda d:d.accept());btn('Close stop manager').click();heading('Draft walk');mark('Version conflict blocks retry and refreshes on close')
    assert not errors,errors;assert page.evaluate("mutations.every(m=>!m.path.includes('publish'))");mark('No uncaught page errors or publish requests');browser.close()
print(f'{len(passed)} stop/audio browser scenarios passed')
