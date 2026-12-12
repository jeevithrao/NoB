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
const row={id:tid,name:'Draft walk',city:'Bangalore',is_published:false,draft_editable:true,content_version:1,price_paise:10000,stops:[],problems:[],stop_count:0,route:null};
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
    def gpx(s):field('Import GPX (max 5 MB)').set_input_files({'name':'route.gpx','mimeType':'application/gpx+xml','buffer':s.encode()})
    field('Admin email').fill('admin@example.test');field('Password').fill('test-only');btn('Sign in').click();btn('Draft walk').click();btn('Edit draft route').click()
    expect(btn('Save route')).to_be_disabled()
    gpx('<!DOCTYPE gpx><gpx/>');expect(page.get_by_role('alert')).to_contain_text('without DTDs')
    gpx('<gpx><trk><trkseg/><trkseg/></trk></gpx>');expect(page.get_by_role('alert')).to_contain_text('single continuous')
    gpx('<gpx><rte><rtept lat="12.9" lon="77.6"/><rtept lat="12.91" lon="77.61"/></rte></gpx>')
    expect(page.get_by_text('GPX imported locally. Save to store the route.',exact=True)).to_be_visible()
    assert page.evaluate('mutations.length')==0
    canvas=page.get_by_role('img',name='Route coordinate canvas');canvas.scroll_into_view_if_needed()
    expect(canvas.locator('circle')).to_have_count(2)
    first=canvas.locator('circle').first;box=first.bounding_box();page.mouse.move(box['x']+box['width']/2,box['y']+box['height']/2);page.mouse.down();page.mouse.move(box['x']+box['width']/2+15,box['y']+box['height']/2+10,steps=4);page.mouse.up()
    expect(field('Route point')).to_have_value('0')
    field('Route latitude').fill('12.9001');field('Route longitude').fill('77.6001');btn('Update selected point').click()
    canvas.click(position={'x':20,'y':20});expect(canvas.locator('circle')).to_have_count(3)
    btn('Remove last point').click();expect(canvas.locator('circle')).to_have_count(2)
    page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    btn('Save route').click();expect(page.get_by_text('Route saved.',exact=True)).to_be_visible()
    assert page.evaluate('mutations.length')==1
    assert page.evaluate('mutations[0].version')=='1'
    assert page.evaluate('mutations[0].body.coordinates[0]')==[77.6001,12.9001]
    field('Route latitude').fill('12.92');field('Route longitude').fill('77.62');btn('Add coordinate').click()
    page.evaluate('conflict=true');btn('Save route').click();expect(page.get_by_role('alert')).to_contain_text('Close and reopen');expect(btn('Save route')).to_be_disabled()
    page.once('dialog',lambda d:d.dismiss());btn('Close route editor').click();expect(page.get_by_role('heading',name='Edit draft route')).to_be_visible()
    assert not errors,errors
    browser.close()
print('PASS: GPX safety, local drawing/dragging, keyboard editing, save, mobile and stale-route handling')
