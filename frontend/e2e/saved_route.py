"""Actual walker map on disposable CI data. No payment gateway or external map/router is needed."""
import json, os, sys, uuid
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

if (os.environ.get('NOB_TEST_API') != 'http://localhost:8000'
    or os.environ.get('NOB_URL') != 'http://localhost:5173'
    or os.environ.get('ENVIRONMENT') != 'development'
    or os.environ.get('DATABASE_URL_SYNC') != 'postgresql://nob_ci:nob_ci_only@localhost:5432/nob_ci'
    or os.environ.get('MOCK_PAYMENTS') != 'true'
    or os.environ.get('ADMIN_EMAIL') != 'ci-admin@example.com'):
    raise SystemExit('Refusing non-disposable CI settings')
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'admin'/'tests'))
from stop_audio_fixture import MP3

ROUTE={'type':'LineString','coordinates':[[77.6,12.9],[77.603,12.906],[77.608,12.903],[77.61,12.91]]}
def body(response, status=None):
    assert response.ok and (status is None or response.status==status), (response.status,response.text())
    return response.json()

with sync_playwright() as p:
    api=p.request.new_context(base_url=os.environ['NOB_TEST_API'])
    admin=body(api.post('/auth/admin/login',data={'email':os.environ['ADMIN_EMAIL'],'password':os.environ['ADMIN_PASSWORD'],'device_identifier':'ci-route-admin-'+uuid.uuid4().hex}))
    ah={'Authorization':'Bearer '+admin['access_token']}
    hoods=body(api.get('/neighbourhoods?include_empty=true'))
    assert hoods
    browser=p.chromium.launch(**({'executable_path':os.environ['NOB_CHROMIUM']} if os.environ.get('NOB_CHROMIUM') else {}))
    for recorded in (True,False):
        name='CI saved route '+('recorded' if recorded else 'fallback')+' '+uuid.uuid4().hex[:8]
        tour=body(api.post('/admin/tours',headers=ah,data={'name':name,'city':'Bangalore','neighbourhood_id':hoods[0]['id'],'is_free':True,'price_paise':0,'duration_min':30,'distance_km':1.2}),201)
        tid=tour['id']
        for index,(lng,lat) in enumerate((ROUTE['coordinates'][0],ROUTE['coordinates'][-1])):
            stop=body(api.post(f'/admin/tours/{tid}/stops',headers=ah,data={'name':f'CI stop {index+1}','lat':lat,'lng':lng}),201)
            body(api.post(f'/admin/tours/{tid}/stops/{stop["id"]}/audio',headers=ah,multipart={'file':{'name':'silence.mp3','mimeType':'audio/mpeg','buffer':MP3}}),201)
        if recorded: body(api.put(f'/admin/tours/{tid}/route',headers=ah,data=ROUTE))
        published=body(api.post(f'/admin/tours/{tid}/publish',headers=ah))
        device='ci-route-walker-'+uuid.uuid4().hex
        tokens=body(api.post('/auth/signup',data={'email':uuid.uuid4().hex+'@example.com','password':'ci-route-password-123','full_name':'CI Walker','device_identifier':device,'accepted_terms':True}),201)
        body(api.post('/purchases',headers={'Authorization':'Bearer '+tokens['access_token']},data={'tour_id':tid}),201)
        store={'nob.seenIntro':'1','nob.access':tokens['access_token'],'nob.refresh':tokens['refresh_token'],'nob.device':device}
        ctx=browser.new_context(viewport={'width':390,'height':844},geolocation={'latitude':12.9,'longitude':77.6,'accuracy':3},permissions=['geolocation'],reduced_motion='reduce',service_workers='block')
        ctx.add_init_script('for(const [k,v] of Object.entries('+json.dumps(store)+'))localStorage.setItem(k,v)')
        router_hits=[]
        tile_hits=[]
        # Deliberately fail the basemap and any outside service; only the local API and app run.
        def outside(r):
            if 'routing.openstreetmap.de' in r.request.url: router_hits.append(r.request.url)
            if 'tile.openstreetmap.org' in r.request.url: tile_hits.append(r.request.url)
            r.abort()
        ctx.route('https://**/*',outside)
        pg=ctx.new_page()
        errors=[]
        pg.on('pageerror',lambda e:errors.append(str(e)))
        pg.goto(os.environ['NOB_URL'])
        pg.locator('.tabbar').get_by_role('button',name='Bookings',exact=True).click(timeout=30000)
        ticket=pg.locator('.ticket-card').filter(has_text=name)
        expect(ticket).to_have_count(1,timeout=20000)
        ticket.locator('.ticket-top').click()
        ticket.get_by_role('button',name='Start walk',exact=True).click()
        pg.get_by_role('button',name='Start walk',exact=True).click(timeout=30000)
        active=pg.get_by_role('region',name='Walk map',exact=True)
        expect(active).to_be_visible(timeout=30000)
        expect(active).to_have_attribute('data-route-source','recorded' if recorded else 'straight')
        expect(active).to_have_attribute('data-map-mode','route-only')
        expect(active.get_by_text('No covering offline map · route only',exact=True)).to_be_visible()
        tile_hits.clear()
        line=active.locator('path.nob-active-route')
        expect(line).to_have_count(1)
        expected_points=4 if recorded else 2
        pg.wait_for_function('(n)=>{const p=document.querySelector("path.nob-active-route");return p && ((p.getAttribute("d")||"").match(/[ML]/g)||[]).length===n}',arg=expected_points)
        if recorded:
            assert line.get_attribute('stroke-dasharray') in (None,'','none')
            expect(pg.get_by_text('Straight-line stop guide · not walking directions',exact=True)).to_have_count(0)
        else:
            assert line.get_attribute('stroke-dasharray')
            expect(pg.get_by_text('Straight-line stop guide · not walking directions',exact=True)).to_be_visible()
        # Downloaded metadata and route remain local, even after the network disappears.
        saved=pg.evaluate('(tid)=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith("nob.pkg.")&&k.endsWith("."+tid))))',tid)
        assert saved['contentVersion']==published['content_version']
        assert saved['route']==(ROUTE if recorded else None)
        assert saved['sessionId']
        assert saved['sessionVersion']==published['content_version']
        summary=body(api.get(f'/sessions/{saved["sessionId"]}/summary',headers={'Authorization':'Bearer '+tokens['access_token']}))
        assert summary['stop_count']==2
        ctx.set_offline(True)
        active.get_by_role('button',name='Fit whole route').click()
        expect(line).to_have_count(1)
        expect(active).to_have_attribute('data-route-source','recorded' if recorded else 'straight')
        assert not router_hits,router_hits
        assert not tile_hits,tile_hits
        # Finish while disconnected: durable intent survives, then reconnect and verify the server.
        pg.once('dialog',lambda d:d.accept())
        pg.get_by_role('button',name='End walk early',exact=True).click()
        expect(pg.get_by_text('Saved on this device · sync pending',exact=True)).to_be_visible(timeout=30000)
        pending=pg.evaluate('(uid)=>JSON.parse(localStorage.getItem("nob.pending."+uid))',tokens['user']['id'])
        assert pending['completed'] and pending['sessionId']==saved['sessionId']
        assert pending['contentVersion']==saved['sessionVersion']
        ctx.set_offline(False)
        pg.evaluate("window.dispatchEvent(new Event('online'))")
        pg.wait_for_function('(uid)=>localStorage.getItem("nob.pending."+uid)===null',arg=tokens['user']['id'],timeout=30000)
        completed=body(api.get(f'/sessions/{saved["sessionId"]}/summary',headers={'Authorization':'Bearer '+tokens['access_token']}))
        assert completed['completed'] and completed['stops_visited']>=1
        assert not errors,errors
        ctx.close()
        print('PASS: real walker '+('saved route bends' if recorded else 'labelled straight-line fallback')+' with unavailable tiles and offline map fit')
    browser.close()
    api.dispose()
