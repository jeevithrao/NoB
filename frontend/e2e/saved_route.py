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
PILOT_ROUTE={'type':'LineString','coordinates':[[77.5951,12.9774],[77.5946,12.9781],[77.594,12.9788]]}
def body(response, status=None):
    assert response.ok and (status is None or response.status==status), (response.status,response.text())
    return response.json()

with sync_playwright() as p:
    api=p.request.new_context(base_url=os.environ['NOB_TEST_API'])
    admin=body(api.post('/auth/admin/login',data={'email':os.environ['ADMIN_EMAIL'],'password':os.environ['ADMIN_PASSWORD'],'device_identifier':'ci-route-admin-'+uuid.uuid4().hex}))
    ah={'Authorization':'Bearer '+admin['access_token']}
    hoods=body(api.get('/neighbourhoods?include_empty=true'))
    assert hoods
    browser=p.chromium.launch(args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'],**({'executable_path':os.environ['NOB_CHROMIUM']} if os.environ.get('NOB_CHROMIUM') else {}))
    cases=[(True,False),(False,False)]
    if os.environ.get('NOB_TEST_OFFLINE_MAP')=='1': cases.append((True,True))
    for recorded,vector in cases:
        route=PILOT_ROUTE if vector else ROUTE
        name='CI saved route '+('offline vector' if vector else 'recorded' if recorded else 'fallback')+' '+uuid.uuid4().hex[:8]
        tour=body(api.post('/admin/tours',headers=ah,data={'name':name,'city':'Bangalore','neighbourhood_id':hoods[0]['id'],'is_free':True,'price_paise':0,'duration_min':30,'distance_km':1.2}),201)
        tid=tour['id']
        for index,(lng,lat) in enumerate((route['coordinates'][0],route['coordinates'][-1])):
            stop=body(api.post(f'/admin/tours/{tid}/stops',headers=ah,data={'name':f'CI stop {index+1}','lat':lat,'lng':lng}),201)
            body(api.post(f'/admin/tours/{tid}/stops/{stop["id"]}/audio',headers=ah,multipart={'file':{'name':'silence.mp3','mimeType':'audio/mpeg','buffer':MP3}}),201)
        if recorded: body(api.put(f'/admin/tours/{tid}/route',headers=ah,data=route))
        published=body(api.post(f'/admin/tours/{tid}/publish',headers=ah))
        device='ci-route-walker-'+uuid.uuid4().hex
        tokens=body(api.post('/auth/signup',data={'email':uuid.uuid4().hex+'@example.com','password':'ci-route-password-123','full_name':'CI Walker','device_identifier':device,'accepted_terms':True}),201)
        body(api.post('/purchases',headers={'Authorization':'Bearer '+tokens['access_token']},data={'tour_id':tid}),201)
        store={'nob.seenIntro':'1','nob.access':tokens['access_token'],'nob.refresh':tokens['refresh_token'],'nob.device':device}
        start_lng,start_lat=route['coordinates'][0]
        ctx=browser.new_context(viewport={'width':390,'height':844},geolocation={'latitude':start_lat,'longitude':start_lng,'accuracy':3},permissions=['geolocation'],reduced_motion='reduce',service_workers='allow' if vector else 'block')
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
        if vector:
            # Wait for the real production PWA shell to control the document.
            pg.wait_for_function('navigator.serviceWorker.controller!==null',timeout=30000)
            cache_report=pg.evaluate("""async()=>{const names=await caches.keys();const entries=(await Promise.all(names.filter(n=>n.includes('precache')).map(async n=>(await (await caches.open(n)).keys()).map(r=>r.url)))).flat();return {worker:entries.some(u=>u.includes('maplibre-gl-worker-')),renderer:entries.some(u=>u.includes('offline-map-renderer-')),archive:entries.some(u=>u.includes('.pmtiles')||u.includes('/maps/bengaluru/manifest.json'))}}""")
            assert cache_report=={'worker':True,'renderer':True,'archive':False},cache_report
            pg.locator('.tabbar').get_by_role('button',name='Profile',exact=True).click(timeout=30000)
            pg.get_by_role('button',name='Settings, Privacy, location, legal',exact=True).click()
            settings=pg.get_by_role('region',name='Offline maps')
            expect(settings.get_by_text('Not downloaded',exact=True)).to_be_visible()
            settings.get_by_role('button',name='Check map availability').click()
            settings.get_by_role('button',name='Download offline map').click(timeout=30000)
            expect(settings.get_by_text('Saved on this device ·',exact=False)).to_be_visible(timeout=60000)
            pg.get_by_role('button',name='Back to Profile',exact=True).click()
        pg.locator('.tabbar').get_by_role('button',name='Bookings',exact=True).click(timeout=30000)
        ticket=pg.locator('.ticket-card').filter(has_text=name)
        expect(ticket).to_have_count(1,timeout=20000)
        ticket.locator('.ticket-top').click()
        ticket.get_by_role('button',name='Start walk',exact=True).click()
        pg.get_by_role('button',name='Start walk',exact=True).click(timeout=30000)
        active=pg.get_by_role('region',name='Walk map',exact=True)
        expect(active).to_be_visible(timeout=30000)
        expect(active).to_have_attribute('data-route-source','recorded' if recorded else 'straight')
        if vector:
            expect(active).to_have_attribute('data-map-mode','offline-vector',timeout=60000)
            expect(active.get_by_text('Offline map · labels unavailable',exact=True)).to_be_visible(timeout=60000)
            expect(active.locator('.maplibregl-canvas')).to_have_count(1)
            expect(active.locator('.nob-vector-stop')).to_have_count(2)
            expect(active.locator('.nob-vector-user')).to_have_count(1)
            expect(active.get_by_text('© OpenStreetMap contributors',exact=True)).to_be_visible()
            expect(pg.locator('audio')).to_have_attribute('src',__import__('re').compile(r'^blob:'))
            pg.wait_for_function("document.querySelector('audio').readyState>=2",timeout=30000)
        else:
            expect(active).to_have_attribute('data-map-mode','route-only')
            expect(active.get_by_text('No covering offline map · route only',exact=True)).to_be_visible()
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
        tile_hits.clear()
        # Downloaded metadata and route remain local, even after the network disappears.
        saved=pg.evaluate('(tid)=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith("nob.pkg.")&&k.endsWith("."+tid))))',tid)
        assert saved['contentVersion']==published['content_version']
        assert saved['route']==(route if recorded else None)
        assert saved['sessionId']
        assert saved['sessionVersion']==published['content_version']
        summary=body(api.get(f'/sessions/{saved["sessionId"]}/summary',headers={'Authorization':'Bearer '+tokens['access_token']}))
        assert summary['stop_count']==2
        ctx.set_offline(True)
        active.get_by_role('button',name='Fit whole route').click()
        if vector:
            expect(active).to_have_attribute('data-map-mode','offline-vector')
            active.get_by_role('button',name='Centre on my location').click()
            ctx.set_geolocation({'latitude':route['coordinates'][-1][1],'longitude':route['coordinates'][-1][0],'accuracy':3})
            expect(active.locator('.nob-vector-stop.now')).to_have_text('2',timeout=30000)
            pg.wait_for_function("document.querySelector('audio').readyState>=2",timeout=30000)
            # Lose the real WebGL context without touching session/audio state.
            pg.evaluate("""()=>{const canvas=document.querySelector('.maplibregl-canvas');canvas.dispatchEvent(new Event('webglcontextlost',{cancelable:true}))}""")
            expect(active).to_have_attribute('data-map-mode','route-only',timeout=30000)
            expect(active.get_by_text('Map graphics unavailable · route only',exact=True)).to_be_visible()
            expect(active.locator('path.nob-active-route')).to_have_count(1)
            expect(pg.locator('audio')).to_have_attribute('src',__import__('re').compile(r'^blob:'))
            # Cold restart in airplane mode: the PWA shell, saved session,
            # cached audio and durable stop progress must work without an API.
            pg.reload(wait_until='domcontentloaded', timeout=30000)
            expect(pg.get_by_role('heading',name='Your saved walk')).to_be_visible(timeout=30000)
            expect(pg.locator('.tabbar')).to_have_count(0)
            expect(pg.get_by_role('button',name='Resume saved walk')).to_be_enabled()
            # Simulate one evicted audio file; recovery must fail clearly rather
            # than attempting to fetch a signed URL while offline.
            pg.evaluate('''async tid=>{const c=await caches.open('nob-audio-v1');const k=(await c.keys()).find(r=>new URL(r.url).searchParams.get('nob-tour')===tid);if(!k)throw Error('audio fixture absent');window.ciCachedAudio={k,res:await c.match(k)};await c.delete(k)}''',tid)
            pg.get_by_role('button',name='Resume saved walk').click()
            expect(pg.get_by_text('The saved audio is missing. Reconnect to download this walk again.',exact=True)).to_be_visible(timeout=30000)
            pg.evaluate("async()=>{const c=await caches.open('nob-audio-v1');await c.put(window.ciCachedAudio.k,window.ciCachedAudio.res);delete window.ciCachedAudio}")
            pg.get_by_role('button',name='Try again',exact=True).click()
            active=pg.get_by_role('region',name='Walk map',exact=True)
            expect(active).to_have_attribute('data-map-mode','offline-vector',timeout=60000)
            expect(active.locator('.nob-vector-stop.now')).to_have_text('2')
            expect(pg.locator('audio')).to_have_attribute('src',__import__('re').compile(r'^blob:'))
            pg.wait_for_function("document.querySelector('audio').readyState>=2",timeout=30000)
            restored=pg.evaluate('(tid)=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith("nob.pkg.")&&k.endsWith("."+tid))))',tid)
            assert restored['sessionId']==saved['sessionId'] and restored['sessionVersion']==saved['sessionVersion']
            print('PASS: PWA cold reload offline, resumed original authorized session and stop with cached audio')
        else:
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
        if vector:
            # A completed, unsynced walk must never become playable again on reload.
            pg.reload(wait_until='domcontentloaded',timeout=30000)
            expect(pg.get_by_text('Saved on this device · sync pending',exact=True)).to_be_visible(timeout=30000)
            expect(pg.get_by_role('button',name='Resume saved walk')).to_have_count(0)
        ctx.set_offline(False)
        pg.evaluate("window.dispatchEvent(new Event('online'))")
        pg.wait_for_function('(uid)=>localStorage.getItem("nob.pending."+uid)===null',arg=tokens['user']['id'],timeout=30000)
        completed=body(api.get(f'/sessions/{saved["sessionId"]}/summary',headers={'Authorization':'Bearer '+tokens['access_token']}))
        assert completed['completed'] and completed['stops_visited']>=(2 if vector else 1)
        if vector:
            # Completion must not delete the shared offline basemap.
            pg.locator('.tabbar').get_by_role('button',name='Profile',exact=True).click(timeout=30000) if pg.locator('.tabbar').count() else None
            still_saved=pg.evaluate("""()=>new Promise((resolve,reject)=>{const req=indexedDB.open('nob-offline-maps-v1',1);req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result;const tx=db.transaction('releases','readonly');const r=tx.objectStore('releases').get('bengaluru');tx.oncomplete=()=>{db.close();resolve(!!r.result?.release?.blob)};tx.onerror=()=>{db.close();reject(tx.error)}}})""")
            assert still_saved
            print('PASS: full live Settings → verified local map → offline GPS and audio → graphics fallback → synchronized completion; app assets precached')
        assert not errors,errors
        ctx.close()
        print('PASS: real walker '+('saved route bends' if recorded else 'labelled straight-line fallback')+' with unavailable tiles and offline map fit')
    browser.close()
    api.dispose()
