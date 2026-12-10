"""Live smoke test against a disposable CI backend only. Does not edit content.
Run via scripts/ci-browser.sh live. Never use real admin credentials.
"""
import os
from playwright.sync_api import sync_playwright, expect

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
    assert pg.evaluate('localStorage.length===0 && sessionStorage.length===0')
    pg.get_by_role('button',name='Sign out').click()
    expect(pg.get_by_role('button',name='Sign in',exact=True)).to_be_enabled()
    assert not errors,errors
    browser.close()
print('PASS: live admin login, walk detail, purchases, audit and logout')
