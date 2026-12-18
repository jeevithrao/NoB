"""Test the actual Settings component, real archive and IDB on a small viewport."""
from playwright.sync_api import sync_playwright, expect

URL='http://127.0.0.1:4181/'
with sync_playwright() as p:
    browser=p.chromium.launch()
    ctx=browser.new_context(viewport={'width':320,'height':680},service_workers='block')
    page=ctx.new_page()
    errors=[];archive_requests=[];external=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    def route(r):
        if not r.request.url.startswith(URL):
            external.append(r.request.url);r.abort();return
        if r.request.url.endswith('.pmtiles'):archive_requests.append(r.request.url)
        r.continue_()
    ctx.route('**/*',route)
    page.goto(URL+'map-settings-test.html')
    section=page.get_by_role('region',name='Offline maps')
    expect(section.get_by_text('Not downloaded',exact=True)).to_be_visible()
    assert not archive_requests
    section.get_by_role('button',name='Check map availability').click()
    expect(section.get_by_role('button',name='Download offline map')).to_be_enabled()
    assert not archive_requests
    section.get_by_role('button',name='Download offline map').click()
    expect(section.get_by_text('Offline map saved on this device.',exact=True)).to_be_visible(timeout=30000)
    expect(section.get_by_text('Saved on this device ·',exact=False)).to_be_visible()
    assert len(archive_requests)==1,archive_requests
    page.reload()
    expect(section.get_by_text('Saved on this device ·',exact=False)).to_be_visible()
    section.get_by_role('button',name='Check for update').click()
    expect(section.get_by_text('Your saved map is current.',exact=True)).to_be_visible()
    assert len(archive_requests)==1
    ctx.set_offline(True)
    section.get_by_role('button',name='Check for update').click()
    expect(section.get_by_role('alert')).to_be_visible()
    expect(section.get_by_text('Saved on this device ·',exact=False)).to_be_visible()
    page.once('dialog',lambda d:d.dismiss())
    section.get_by_role('button',name='Remove offline map').click()
    expect(section.get_by_text('Saved on this device ·',exact=False)).to_be_visible()
    page.once('dialog',lambda d:d.accept())
    section.get_by_role('button',name='Remove offline map').click()
    expect(section.get_by_text('Not downloaded',exact=True)).to_be_visible()
    expect(section.get_by_text('Offline map removed.',exact=False)).to_be_visible()
    ctx.set_offline(False)
    assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth')
    assert not errors,errors
    assert not external,external
    browser.close()
    print('PASS: settings check, explicit download, reload, update, offline failure retention and confirmed removal')
