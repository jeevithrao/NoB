"""Live integration test against a disposable CI backend only. Creates unpublished test drafts.
Run via scripts/ci-browser.sh live. Never use real admin credentials.
"""
import os
from playwright.sync_api import sync_playwright, expect
from stop_audio_fixture import MP3

if os.environ.get('NOB_TEST_API') != 'http://localhost:8000' or os.environ.get('NOB_ADMIN_URL') != 'http://localhost:4174' or os.environ.get('DATABASE_URL_SYNC') != 'postgresql://nob_ci:nob_ci_only@localhost:5432/nob_ci' or os.environ.get('ENVIRONMENT') != 'development':
    raise SystemExit('Refusing non-disposable CI settings')
if os.environ.get('ADMIN_EMAIL') != 'ci-admin@example.com' or os.environ.get('ADMIN_PASSWORD') != 'ci-only-not-for-deployment-123':
    raise SystemExit('Refusing non-CI administrator credentials')
with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(viewport={'width':1280,'height':900})
    pg = ctx.new_page(); errors=[]
    pg.on('pageerror',lambda error:errors.append(str(error)))
    pg.goto(os.environ['NOB_ADMIN_URL'])
    pg.get_by_label('Admin email').fill(os.environ['ADMIN_EMAIL'])
    pg.get_by_label('Password').fill(os.environ['ADMIN_PASSWORD'])
    pg.get_by_role('button',name='Sign in',exact=True).click()
    expect(pg.get_by_role('heading',name='Walks',exact=True)).to_be_visible(timeout=20000)
    first = pg.locator('[data-tour]').first
    expect(first).to_be_visible(timeout=20000)
    first.click()
    expect(pg.get_by_role('heading',name='Publishing checklist')).to_be_visible()
    expect(pg.get_by_role('heading',name='Stops',exact=True)).to_be_visible()
    pg.get_by_role('button',name='Close details').click()
    pg.get_by_role('button',name='Purchases',exact=True).click()
    expect(pg.get_by_role('heading',name='Purchases',exact=True)).to_be_visible()
    expect(pg.get_by_text('Loading…',exact=True)).to_have_count(0)
    assert pg.get_by_role('alert').count()==0
    pg.get_by_role('button',name='Audit log',exact=True).click()
    expect(pg.get_by_role('heading',name='Audit log',exact=True)).to_be_visible()
    expect(pg.get_by_text('Loading…',exact=True)).to_have_count(0)
    assert pg.get_by_role('alert').count()==0
    # Only the disposable CI database is used; new drafts never appear in the public catalogue.
    pg.get_by_role('button',name='Walks',exact=True).click()
    pg.get_by_role('button',name='New draft',exact=True).click()
    expect(pg.get_by_role('heading',name='New draft',exact=True)).to_be_visible()
    expect(pg.get_by_role('button',name='Save draft',exact=True)).to_be_enabled()
    pg.get_by_label('Walk name',exact=True).fill('CI draft editor test')
    pg.get_by_label('Price (₹)',exact=True).fill('99.05')
    pg.get_by_label('Duration (minutes)',exact=True).fill('45')
    pg.get_by_label('Distance (km)',exact=True).fill('1.25')
    pg.get_by_label('Description',exact=True).fill('Disposable draft created by browser regression.')
    pg.get_by_role('button',name='Save draft',exact=True).click()
    expect(pg.get_by_role('heading',name='CI draft editor test',exact=True)).to_be_visible(timeout=20000)
    pg.get_by_role('button',name='Edit draft details',exact=True).click()
    expect(pg.get_by_role('button',name='Save draft',exact=True)).to_be_enabled()
    expect(pg.get_by_label('Price (₹)',exact=True)).to_have_value('99.05')
    pg.get_by_label('Walk name',exact=True).fill('CI draft editor updated')
    pg.get_by_label('Free walk',exact=True).check()
    pg.get_by_role('button',name='Save draft',exact=True).click()
    expect(pg.get_by_role('heading',name='CI draft editor updated',exact=True)).to_be_visible(timeout=20000)
    expect(pg.get_by_text('Version 2 · Draft',exact=False)).to_be_visible()
    print('PASS: live draft create and version-guarded update without publishing')
    # Exercise stop creation, reorder, archive/restore and genuine MP3 preview.
    pg.get_by_role('button',name='Manage draft stops',exact=True).click()
    expect(pg.get_by_role('heading',name='Manage draft stops',exact=True)).to_be_visible()
    def btn(name):
        return pg.get_by_role('button',name=name,exact=True)
    def field(name):
        return pg.get_by_label(name,exact=True)
    def saved(message):
        expect(pg.get_by_text(message,exact=True)).to_be_visible(timeout=20000)
    def stop_order(names):
        expect(pg.get_by_role('list',name='Active stop order').locator('strong')).to_have_text(names)
    for name, lat in [('CI Market','12.9'),('CI Garden','12.91')]:
        btn('Add stop').click()
        field('Stop name').fill(name)
        field('Latitude').fill(lat)
        field('Longitude').fill('77.6')
        btn('Save stop').click()
        saved('Stop added.')
    stop_order(['CI Market','CI Garden'])
    btn('Move CI Garden up').click()
    stop_order(['CI Garden','CI Market'])
    btn('Save order').click()
    saved('Stop order saved.')
    btn('Edit CI Garden').click()
    field('Stop name').fill('CI Park')
    btn('Save stop').click()
    saved('Stop updated.')
    pg.once('dialog',lambda d:d.accept())
    btn('Archive CI Market').click()
    saved('Stop archived.')
    stop_order(['CI Park'])
    pg.once('dialog',lambda d:d.accept())
    btn('Restore CI Market').click()
    saved('Stop restored.')
    stop_order(['CI Park','CI Market'])
    btn('Audio for CI Market').click()
    field('MP3 narration (max 25 MB)').set_input_files({'name':'ci-narration.mp3','mimeType':'audio/mpeg','buffer':MP3})
    btn('Upload narration').click()
    saved('Narration uploaded.')
    btn('Audio for CI Market').click()
    btn('Load audio preview').click()
    expect(pg.locator('audio')).to_be_visible(timeout=20000)
    pg.wait_for_function("document.querySelector('audio')?.readyState >= 1",timeout=20000)
    assert pg.locator('audio').evaluate('a=>a.duration>0')
    btn('Back to stops').click()
    btn('Close stop manager').click()
    expect(pg.get_by_text('Version 9 · Draft',exact=False)).to_be_visible()
    print('PASS: real backend stop create, edit, reorder, archive, restore, upload and playable MP3 preview')
    assert pg.evaluate('localStorage.length===0 && sessionStorage.length===0')
    pg.get_by_role('button',name='Sign out').click()
    expect(pg.get_by_role('button',name='Sign in',exact=True)).to_be_enabled()
    assert not errors,errors
    browser.close()
print('PASS: live admin login, walk detail, purchases, audit and logout')
