"""Browser interaction and strict GPX parsing on the exact admin source."""
import os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
api=(ROOT/'src/api.js').read_text().replace('export class AdminError','class AdminError').replace('export function createAdminApi','function createAdminApi')
editor=(ROOT/'src/editor.js').read_text().replace('export const ','const ').replace('export function ','function ')
app=re.sub(r'^import .*\n','',(ROOT/'src/app.js').read_text(),flags=re.M)
fixture=r'''
Object.defineProperty(crypto,'randomUUID',{configurable:true,value:()=> 'route-fixture'});
const tid='00000000-0000-0000-0000-000000000001';
const row={id:tid,name:'Draft walk',city:'Bangalore',is_published:false,draft_editable:true,content_version:1,price_paise:10000,stops:[{id:'00000000-0000-0000-0000-000000000002',name:'First',order_index:1,lat:12.9,lng:77.6,trigger_radius_m:30},{id:'00000000-0000-0000-0000-000000000003',name:'Second',order_index:2,lat:12.91,lng:77.61,trigger_radius_m:30}],problems:[],stop_count:2,route:null};
window.mutations=[];window.conflict=false;
window.fetch=async(url,opt)=>{
 const u=new URL(url),p=u.pathname.replace(/^\/api/,''),m=opt.method;
 const res=(v,status=200)=>new Response(JSON.stringify(v),{status});
 if(p==='/auth/admin/login')return res({access_token:'fixture',user:{role:'admin'}});
 if(p==='/admin/tours')return res([row]);
 if(p===`/admin/tours/${tid}`)return res(row);
 if(p===`/admin/tours/${tid}/route`&&m==='PUT'){
  const body=JSON.parse(opt.body);mutations.push({body,version:u.searchParams.get('draft_version')});
  if(conflict||Number(u.searchParams.get('draft_version'))!==row.content_version)return res({},409);
  row.route=body;row.content_version++;return res(row)
 }
 return res({},404);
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
    def gpx(s):field('Import verified GPX route').set_input_files({'name':'route.gpx','mimeType':'application/gpx+xml','buffer':s.encode()})
    field('Admin email').fill('admin@example.test');field('Password').fill('test-only');btn('Sign in').click();btn('Draft walk').click();btn('Walk route').click()
    expect(btn('Save walk route')).to_be_disabled();expect(btn('Generate walking route')).to_be_disabled()
    expect(page.locator('.walk-map-path.approximate')).to_have_count(1)
    # Map requests are explicitly opt-in and restricted to visible tiles. Stub rather than contact OSM in CI.
    tiles=[]
    page.route('https://tile.openstreetmap.org/**',lambda r:(tiles.append(r.request.url),r.abort()))
    assert not tiles
    btn('Show street map').click();expect(page.get_by_text('© OpenStreetMap contributors')).to_be_visible();page.wait_for_timeout(250);assert 0<len(tiles)<=24,tiles
    btn('Hide street map').click();expect(page.get_by_text('© OpenStreetMap contributors')).to_have_count(0)
    # Drawing and coordinate import are geometry only, not audio stops.
    field('Map action').select_option('route-point')
    draw=page.get_by_role('group',name='Click map to place route point, or press Enter to place at map centre')
    draw.click(position={'x':100,'y':100})
    draw.click(position={'x':200,'y':150})
    expect(page.locator('[data-route-point]')).to_have_count(2)
    btn('Undo last route point').click()
    expect(page.locator('[data-route-point]')).to_have_count(1)
    page.get_by_text('Paste ordered route coordinates',exact=True).click()
    field('Route points (latitude, longitude, one per line)').fill('12.9,77.6\n12.905,77.603\n12.91,77.61')
    page.once('dialog',lambda d:d.accept());btn('Replace path from list').click()
    expect(page.get_by_text('3 route points loaded.',exact=False)).to_be_visible()
    expect(page.locator('[data-route-point]')).to_have_count(3)
    expect(page.locator('[data-stop-marker]')).to_have_count(2)
    assert page.evaluate('mutations.length')==0
    page.once('dialog',lambda d:d.accept());btn('Restore saved path').click()
    field('Map action').select_option('browse')
    gpx('<!DOCTYPE gpx><gpx/>');expect(page.get_by_role('alert')).to_contain_text('without DTDs')
    gpx('<gpx><trk><trkseg/><trkseg/></trk></gpx>');expect(page.get_by_role('alert')).to_contain_text('single continuous')
    gpx('<gpx><rte><rtept lat="12.9" lon="77.6"/><rtept lat="12.91" lon="77.61"/></rte></gpx>')
    expect(page.get_by_text('GPX loaded.',exact=False)).to_be_visible();expect(page.locator('.walk-map-path.approximate')).to_have_count(0)
    expect(page.locator('[data-stop-marker]')).to_have_count(2)
    assert page.evaluate('mutations.length')==0
    page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    page.once('dialog',lambda d:d.accept());btn('Save walk route').click();expect(page.get_by_text('Walk route saved.',exact=False)).to_be_visible()
    assert page.evaluate('mutations.length')==1
    assert page.evaluate('mutations[0].version')=='1'
    assert page.evaluate('mutations[0].body.coordinates[0]')==[77.6,12.9]
    # Insert route-only checkpoints between saved audio stops, not extra stops.
    btn('Add checkpoint between stops 1 and 2').click()
    field('Latitude checkpoint 1.1').fill('12.905')
    field('Longitude checkpoint 1.1').fill('77.603')
    expect(page.locator('[data-navigation-checkpoint]')).to_have_count(1)
    expect(page.locator('[data-stop-marker]')).to_have_count(2)
    page.once('dialog',lambda d:d.accept());btn('Save walk route').click()
    expect(page.get_by_text('Walk route saved.',exact=False)).to_be_visible()
    assert page.evaluate('mutations.length')==2
    assert page.evaluate('mutations[1].body.coordinates')==[[77.6,12.9],[77.603,12.905],[77.61,12.91]]
    btn('Back to walk').click();btn('Walk route').click()
    assert field('Latitude checkpoint 1.1').input_value()=='12.905'
    expect(page.locator('[data-stop-marker]')).to_have_count(2)
    page.once('dialog',lambda d:d.accept());gpx('<gpx><rte><rtept lat="12.9" lon="77.6"/><rtept lat="12.92" lon="77.62"/></rte></gpx>')
    expect(page.get_by_text('GPX loaded.',exact=False)).to_be_visible()
    page.evaluate('conflict=true');page.once('dialog',lambda d:d.accept());btn('Save walk route').click();expect(page.get_by_role('alert')).to_contain_text('Close and reopen');expect(btn('Save walk route')).to_be_disabled()
    assert not errors,errors
    # Separate empty Basavanagudi fixture. Opening it pre-fills the supplied
    # route in memory without publishing or mutating the API.
    page=browser.new_page(viewport={'width':1280,'height':900})
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto('about:blank')
    page.set_content('<html><body><main id="app"></main></body></html>')
    page.add_style_tag(content=(ROOT/'styles.css').read_text())
    page.add_script_tag(content='(()=>{'+fixture+'\nrow.name="Basavanagudi";row.stops=[];row.stop_count=0;row.route=null;\nconst API_BASE="https://nob-admin.test/api";\n'+api+'\n'+editor+'\n'+app+'\n})()')
    field('Admin email').fill('admin@example.test');field('Password').fill('test-only')
    btn('Sign in').click();btn('Basavanagudi').click();btn('Walk route').click()
    expect(page.get_by_role('heading',name='Basavanagudi route ready')).to_be_visible()
    expect(page.locator('.route-stop-row')).to_have_count(21)
    expect(page.locator('[data-stop-marker]')).to_have_count(21)
    expect(page.locator('[data-navigation-checkpoint]')).to_have_count(12)
    expect(field('Stop name 8')).to_have_value('Outside the temple dravidian style architecture')
    expect(field('Latitude 8')).to_have_value('12.942099')
    expect(page.locator('.route-stop-row').nth(7).locator('.stop-source-code')).to_have_text('BS7.5')
    field('Upload multiple audio files').set_input_files([
        {'name':'BS7.5.m4a','mimeType':'audio/mp4','buffer':b'fixture'},
        {'name':'BS7.mp4','mimeType':'audio/mp4','buffer':b'fixture'},
    ])
    expect(field('Assign file 1')).to_have_value('preset-BS7.5')
    expect(field('Assign file 2')).to_have_value('preset-BS7')
    btn('Assign files').click()
    expect(page.locator('.route-stop-row').nth(7)).to_contain_text('BS7.5.m4a')
    assert page.evaluate('mutations.length')==0
    assert not errors,errors
    browser.close()
print('PASS: stop map and explicit tiles, GPX safety, reviewed route save, mobile and stale-route handling')

