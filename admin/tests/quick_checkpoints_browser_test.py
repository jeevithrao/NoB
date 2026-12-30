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

    # No tile traffic until explicit consent. Import and map edits are local drafts.
    page.route('https://tile.openstreetmap.org/**',lambda r:r.abort())
    field('Map action').select_option('append')
    map_region=page.locator('.walk-map.placing')
    map_region.click(position={'x':200,'y':100})
    expect(page.get_by_label('Stop name 3',exact=True)).to_have_value('Checkpoint 3')
    assert field('Latitude 3').input_value()
    assert field('Longitude 3').input_value()
    mode=page.locator('[aria-label="Map action"]')
    mode.select_option('new-1')
    page.locator('.walk-map.placing').focus()
    page.keyboard.press('Enter')
    expect(mode).to_have_value('browse')
    expect(field('Stop name 3')).to_have_value('Checkpoint 3')
    btn('Zoom out').click()
    btn('Pan east').click()
    btn('Fit pins').click()
    page.get_by_text('Import checkpoints in bulk',exact=True).click()
    field('Paste names and coordinates (CSV, tabs, or latitude/longitude notes)').fill('Water tank,12.942026,77.569701\nWatch tower,12.943047,77.569151')
    btn('Add checkpoints from list').click()
    expect(field('Stop name 4')).to_have_value('Water tank')
    expect(field('Stop name 5')).to_have_value('Watch tower')
    # Invalid import adds nothing.
    page.get_by_text('Import checkpoints in bulk',exact=True).click()
    field('Paste names and coordinates (CSV, tabs, or latitude/longitude notes)').fill('Valid,12,77\nBad,999,77')
    btn('Add checkpoints from list').click()
    expect(page.get_by_role('alert')).to_contain_text('Line 2')
    expect(field('Stop name 6')).to_have_count(0)
    field('Import GPX checkpoint waypoints').set_input_files({'name':'waypoints.gpx','mimeType':'application/gpx+xml','buffer':b'<gpx><wpt lat="12.94" lon="77.57"><name>Bakery</name></wpt><trk><trkseg><trkpt lat="12.9" lon="77.6"/></trkseg></trk></gpx>'})
    expect(field('Stop name 6')).to_have_value('Bakery')
    expect(field('Stop name 7')).to_have_count(0)
    assert page.evaluate('mutations.length')==0
    expect(btn('Save walk route')).to_be_enabled()
    page.set_viewport_size({'width':390,'height':844})
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    assert not errors,errors
    browser.close()
print('PASS: map placement, keyboard reposition, bulk and waypoint import, draft-only and responsive')
