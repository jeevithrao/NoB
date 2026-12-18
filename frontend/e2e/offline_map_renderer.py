"""Exercise the real renderer with a verified Bengaluru archive in Chromium."""
from playwright.sync_api import sync_playwright

URL='http://127.0.0.1:4180/'
with sync_playwright() as p:
    browser=p.chromium.launch(args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    ctx=browser.new_context(viewport={'width':390,'height':844},service_workers='block')
    outside=[]
    def request(r):
        if r.request.url.startswith(URL):r.continue_()
        else:outside.append(r.request.url);r.abort()
    ctx.route('**/*',request)
    page=ctx.new_page()
    errors=[]
    console=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('console',lambda m:console.append(f"{m.type}: {m.text}") if m.type in ('error','warning') else None)
    page.goto(URL+'map-renderer-test.html')
    try:
        page.wait_for_function('window.ready === true || window.failed === true || !!window.initError',timeout=60000)
        assert page.evaluate('window.ready === true'),page.evaluate('({failed:window.failed,reason:window.failureReason,init:window.initError})')
    except Exception:
        print('Renderer initialization diagnostics:',errors,console,flush=True)
        raise
    def rendered(*layers):
        try:
            page.wait_for_function("""layers=>{const m=window.renderer.map;return m.loaded() && layers.every(id=>m.queryRenderedFeatures({layers:[id]}).length>0)}""",arg=list(layers),timeout=60000)
            assert not page.evaluate('window.failed === true'),page.evaluate('window.failureReason')
        except Exception:
            print('Vector rendering diagnostics:',page.evaluate("""()=>{const m=renderer.map;return {failed:window.failed,reason:window.failureReason,zoom:m.getZoom(),bounds:m.getBounds().toArray(),loaded:m.loaded(),sourceLoaded:m.isSourceLoaded('city'),roads:m.queryRenderedFeatures({layers:['roads']}).length,buildings:m.queryRenderedFeatures({layers:['buildings']}).length}}"""),errors,console,flush=True)
            raise

    # Cubbon Park's initial fitted viewport contains footpaths, not building
    # footprints. Assert roads and the actual route here, then test buildings
    # at the archive's native walking zoom in a populated viewport.
    rendered('roads','walk-line')
    page.evaluate("renderer.map.jumpTo({center:[77.59455,12.9781],zoom:15})")
    rendered('roads','buildings')
    page.evaluate("renderer.fit()")
    rendered('roads','walk-line')
    assert page.locator('.nob-vector-stop').count()==2
    assert page.locator('.nob-vector-stop.now').inner_text()=='1'
    assert page.locator('.nob-vector-user').count()==1
    route=page.evaluate("renderer.map.getStyle().sources.walk.data.features[0].geometry.coordinates")
    assert route==[[77.5951,12.9774],[77.5946,12.9781],[77.594,12.9788]],route
    # After the initial worker/module load, all map tile reads stay local.
    ctx.set_offline(True)
    page.evaluate("""()=>{renderer.setProgress(1);renderer.setUser([12.9788,77.594]);renderer.locate([12.9788,77.594]);renderer.fit()}""")
    assert page.locator('.nob-vector-stop.done').inner_text()=='1'
    assert page.locator('.nob-vector-stop.now').inner_text()=='2'
    rendered('roads','walk-line')
    # A new camera view while disconnected must still render real vector data.
    page.evaluate("renderer.map.jumpTo({center:[77.5704,13.0014],zoom:15})")
    rendered('roads','buildings')
    page.evaluate("renderer.setUser(null)")
    assert page.locator('.nob-vector-user').count()==0
    # Verify WebGL loss is surfaced to the wrapper, then tear down cleanly.
    page.evaluate("renderer.map.fire('webglcontextlost')")
    page.wait_for_function('window.failed === true')
    page.evaluate("renderer.destroy()")
    assert page.locator('.maplibregl-canvas').count()==0
    assert not outside,outside
    assert not errors,errors
    browser.close()
    print('PASS: actual local vector roads/buildings, saved route, numbered stops, GPS, offline camera, context-loss notification and cleanup')
