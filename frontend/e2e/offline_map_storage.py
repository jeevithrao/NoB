"""Real browser IndexedDB storage using generated map-release, no external requests."""
import os
from playwright.sync_api import sync_playwright

URL='http://127.0.0.1:4179/'
with sync_playwright() as p:
    browser=p.chromium.launch()
    ctx=browser.new_context(service_workers='block')
    outside=[]
    def route(r):
        if r.request.url.startswith(URL): r.continue_()
        else: outside.append(r.request.url);r.abort()
    ctx.route('**/*',route)
    page=ctx.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(URL)
    page.evaluate("""async()=>{const mod=await import('/src/offline-map-store.js');window.mapStore=mod;window.manifest=await mod.downloadOfflineMap();}""")
    manifest=page.evaluate('window.manifest')
    assert manifest['bytes']>1000000
    # Reload from IndexedDB and obtain real local PMTiles header bytes offline.
    page.reload()
    page.evaluate("async()=>{window.mapStore=await import('/src/offline-map-store.js')}")
    ctx.set_offline(True)
    result=page.evaluate("""async()=>{const r=await mapStore.getOfflineMap({points:[[12.95,77.59]]});const bytes=new Uint8Array((await r.source.getBytes(0,127)).data);return {sha:r.manifest.sha256,magic:String.fromCharCode(...bytes.slice(0,7)),v:bytes[7]}}""")
    assert result=={'sha':manifest['sha256'],'magic':'PMTiles','v':3},result
    assert page.evaluate("async()=>await mapStore.getOfflineMap({points:[[13.4,78]]})===null")
    # Failed update must not destroy the previous verified archive.
    assert page.evaluate("""async()=>{try{await mapStore.downloadOfflineMap();return false}catch{return true}}""")
    assert page.evaluate("async()=>(await mapStore.getOfflineMap()).manifest.sha256")==manifest['sha256']
    # Simulate stale transaction versus deletion using actual IDB.
    assert page.evaluate("""async()=>{const a=await mapStore.openMapRepository(),b=await mapStore.openMapRepository();try{const old=await a.read();await mapStore.removeOfflineMap({repository:b});try{await a.replace(old.generation,old.release);return false}catch{return (await b.read()).release===null}}finally{a.close();b.close()}}""")
    assert page.evaluate("async()=>await mapStore.getOfflineMap()===null")
    assert not outside,outside
    assert not errors,errors
    browser.close()
    print('PASS: real archive verified, stored, reloaded offline, retained on failure, removed atomically')
