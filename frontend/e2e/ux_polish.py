"""NoB interaction regression (prototype mode, or live with an isolated dev API).
Run from repo root: python frontend/e2e/ux_polish.py
NOB_URL defaults to http://localhost:5173. Set NOB_TEST_API for live mode.
Install playwright and its Chromium browser first. Never point at production.
"""
import json
import os
import uuid
import urllib.request
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

URL = os.environ.get('NOB_URL', 'http://localhost:5173')
API = os.environ.get('NOB_TEST_API')
if API and urlparse(API).hostname not in ('localhost', '127.0.0.1', '::1'):
    raise RuntimeError('Use an isolated local development API only.')


def login_tokens():
    email = f'ux-{uuid.uuid4().hex}@example.com'
    device = f'ux-{uuid.uuid4().hex}'
    def post(path, body):
        req = urllib.request.Request(API.rstrip('/') + path, json.dumps(body).encode(), {'Content-Type': 'application/json'})
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.load(r)
    otp = post('/auth/request-otp', {'email': email})['_dev_otp']
    tokens = post('/auth/verify-otp', {'email': email, 'otp': otp, 'device_identifier': device})
    return {'nob.seenIntro': '1', 'nob.access': tokens['access_token'], 'nob.refresh': tokens['refresh_token'], 'nob.device': device}


with sync_playwright() as p:
    options = {'executable_path': os.environ['NOB_CHROMIUM']} if os.environ.get('NOB_CHROMIUM') else {}
    browser = p.chromium.launch(**options)
    for size, reduced in [({'width': 390, 'height': 844}, 'no-preference'), ({'width': 320, 'height': 680}, 'reduce'), ({'width': 1280, 'height': 900}, 'no-preference')]:
        ctx = browser.new_context(viewport=size, reduced_motion=reduced)
        if API:
            store = login_tokens()
            ctx.add_init_script('for (const [k,v] of Object.entries(' + json.dumps(store) + ')) localStorage.setItem(k,v);')
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda err: errors.append(str(err)))
        pg.goto(URL)
        if API:
            pg.get_by_text('One last step', exact=False).wait_for(timeout=20000)
            pg.locator('#consentAccept').check()
            pg.get_by_text('Accept and continue', exact=True).click()
        else:
            # Prototype nav is desktop-only; navigate before setting a mobile viewport.
            pg.set_viewport_size({'width': 1280, 'height': 900})
            pg.locator('.nav-row').get_by_role('button', name='Home', exact=True).click()
            pg.set_viewport_size(size)
        prev = pg.get_by_role('button', name='Previous featured walk')
        nxt = pg.get_by_role('button', name='Next featured walk')
        expect(prev).to_be_disabled(timeout=15000)
        expect(nxt).to_be_enabled()
        expect(pg.locator('.nob-featured-count')).to_contain_text('1 /')
        nxt.click()
        expect(pg.locator('.nob-featured-count')).to_contain_text('2 /')
        assert pg.locator('.stack-card[tabindex="0"]').count() == 1
        assert nxt.evaluate('(el) => getComputedStyle(el).webkitTapHighlightColor') == 'rgba(0, 0, 0, 0)'
        prev.click()
        expect(prev).to_be_disabled()
        # Focus the first card by keyboard, then check arrow navigation and focus styling.
        pg.locator('.stack-card[tabindex="0"]').focus()
        pg.keyboard.press('ArrowRight')
        expect(pg.locator('.nob-featured-count')).to_contain_text('2 /')
        assert pg.locator('.stack-card[tabindex="0"]').evaluate('(el) => el.matches(":focus-visible")')
        # Existing navigation and search should remain intact.
        pg.get_by_role('button', name='Search walks & neighbourhoods').click()
        search = pg.get_by_role('searchbox')
        expect(search).to_be_visible()
        search.fill('zzzz_no_such_walk_zzzz')
        expect(pg.get_by_text('No walks match')).to_be_visible()
        pg.get_by_role('button', name='Clear filters').click()
        expect(pg.locator('.explore-card').first).to_be_visible()
        pg.locator('.explore-card').first.click()
        expect(pg.locator('.detail-sticky-bar .bookbtn')).to_be_visible()
        if not API and size['width'] > 600:
            pg.locator('.nav-row').get_by_role('button', name='Active Walk', exact=True).click()
            player = pg.locator('.nob-audio-state')
            expect(player).to_contain_text('NOW PLAYING')
            pg.get_by_role('button', name='Pause', exact=True).click()
            expect(player).to_contain_text('PAUSED')
            pg.get_by_role('button', name='Play', exact=True).click()
            expect(player).to_contain_text('NOW PLAYING')
        assert not errors, errors
        print('PASS', size, reduced, 'live' if API else 'prototype')
        ctx.close()
    browser.close()
