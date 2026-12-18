"""NoB interaction regression (prototype mode, or live with an isolated dev API).
Run from repo root: python frontend/e2e/ux_polish.py
NOB_URL defaults to http://localhost:5173. Set NOB_TEST_API for live mode.
Install playwright and its Chromium browser first. Never point at production.
"""
import json
import os
import re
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
    for size, reduced in [({'width': 390, 'height': 844}, 'no-preference'), ({'width': 320, 'height': 680}, 'reduce'), ({'width': 430, 'height': 932}, 'no-preference'), ({'width': 1280, 'height': 900}, 'no-preference')]:
        # Signed-out launches must show the branded intro even with the old
        # seenIntro key. Both entry points remain reachable on a narrow phone.
        guest = browser.new_context(viewport=size, reduced_motion=reduced)
        guest.add_init_script("localStorage.setItem('nob.seenIntro', '1')")
        entry = guest.new_page()
        entry.goto(URL)
        expect(entry.locator('.splash-wordmark')).to_be_visible()
        expect(entry.locator('.ob-about-body')).to_be_visible(timeout=20000)
        entry.get_by_role('button', name='Next', exact=True).click()
        expect(entry.locator('.ob-about-statement')).to_be_visible()
        entry.get_by_role('button', name="Yes, I've got 'em all!", exact=True).click()
        expect(entry.get_by_role('button', name='Create an account', exact=True)).to_be_visible()
        entry.get_by_role('button', name='I already have an account · Sign in', exact=True).click()
        expect(entry.get_by_role('button', name='New here? Create an account', exact=True)).to_be_visible()
        entry.get_by_role('button', name='New here? Create an account', exact=True).click()
        expect(entry.get_by_role('button', name='Create account', exact=True)).to_be_visible()
        entry.get_by_role('button', name=re.compile('Already have an account')).click()
        if API:
            entry.get_by_role('button', name='Browse walks without signing in', exact=True).click()
            expect(entry.locator('.guest-account-actions').get_by_role('button', name='Create an account', exact=True)).to_be_visible()
            expect(entry.locator('.guest-account-actions').get_by_role('button', name='Sign in', exact=True)).to_be_visible()
        guest.close()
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
        # Verify real local webfonts, not merely CSS family names or a system fallback.
        pg.evaluate('document.fonts.ready')
        assert pg.locator('.hdr-title').evaluate('(el) => getComputedStyle(el).fontFamily.startsWith("Cormorant Garamond") || getComputedStyle(el).fontFamily.includes("Cormorant Garamond")')
        expect(pg.locator('.hdr-title')).to_have_css('font-weight', '600')
        assert pg.evaluate('''() => [...document.fonts].some(f => f.family.includes('Cormorant Garamond') && f.status === 'loaded' && f.weight === '600')''')
        assert pg.evaluate('''() => [...document.fonts].some(f => f.family.includes('DM Sans') && f.status === 'loaded')''')
        expect(pg.locator('.home-brand-header')).to_have_css('background-color', 'rgb(246, 242, 233)')
        expect(pg.locator('.hdr-title')).to_have_css('color', 'rgb(53, 58, 50)')
        expect(pg.locator('.home-wordmark')).to_be_visible()
        pg.wait_for_function('document.querySelector(".home-wordmark").naturalWidth > 0')
        expect(pg.locator('.stack-card[tabindex="0"] .photo.loaded')).to_be_visible()
        for slug in ['malleshwaram', 'basavanagudi', 'rt-nagar']:
            pg.wait_for_function(f"""Array.from(document.querySelectorAll('.nbhood-strip img')).some(img => img.src.endsWith('/images/{slug}.jpg') && img.naturalWidth > 0)""")
        expect(pg.locator('.nbhood-coming-soon')).to_have_text('Coming soon')
        if 390 <= size['width'] <= 600:
            assert pg.locator('.nbhood-coming-soon').bounding_box()['y'] + pg.locator('.nbhood-coming-soon').bounding_box()['height'] <= pg.locator('.tabbar').bounding_box()['y'] + 1
        expect(pg.locator('.stack-card[tabindex="0"] .card-cta')).to_have_css('background-color', 'rgb(62, 107, 97)')
        assert pg.locator('.screen').evaluate('(el) => el.scrollWidth <= el.clientWidth + 1')
        prev = pg.get_by_role('button', name='Previous featured walk')
        nxt = pg.get_by_role('button', name='Next featured walk')
        expect(prev).to_be_disabled(timeout=15000)
        expect(nxt).to_be_enabled()
        assert prev.bounding_box()['width'] == nxt.bounding_box()['width'] == 44
        assert prev.bounding_box()['height'] == nxt.bounding_box()['height'] == 44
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
        # Featured walk opens the description, and booking remains available there.
        pg.locator('.stack-card[tabindex="0"]').click()
        expect(pg.locator('.detail-title')).to_have_text('Basavanagudi')
        expect(pg.locator('.detail-sticky-bar .bookbtn')).to_be_visible()
        expect(pg.locator('.detail-sticky-bar .bookbtn')).to_have_css('background-color', 'rgb(62, 107, 97)')
        if not API:
            preview = pg.get_by_role('slider', name='Seek preview')
            expect(preview).to_be_visible()
            expect(pg.locator('.audio-sample-card .walk-waveform i')).to_have_count(48)
            preview.fill('6')
            expect(preview).to_have_attribute('aria-valuetext', '0:06 of 0:15')
            pg.get_by_role('button', name='Play sample').click()
            expect(pg.locator('.audio-sample-card .walk-waveform')).to_have_class(re.compile('is-playing'))
            pg.get_by_role('button', name='Pause sample').click()
            expect(pg.locator('.audio-sample-card .walk-waveform')).not_to_have_class(re.compile('is-playing'))
        pg.get_by_role('button', name='Back', exact=True).click()
        # Existing navigation and search should remain intact.
        pg.get_by_role('button', name='Search walks & neighbourhoods').click()
        search = pg.get_by_role('searchbox')
        expect(search).to_be_visible()
        search.fill('zzzz_no_such_walk_zzzz')
        expect(pg.get_by_text('No walks match')).to_be_visible()
        pg.get_by_role('button', name='Clear filters').click()
        expect(pg.locator('.explore-card').first).to_be_visible()
        expect(pg.locator('.explore-card-name').first).to_have_css('font-weight', '600')
        assert pg.locator('.explore-card-name').first.evaluate('(el) => getComputedStyle(el).fontFamily.includes("Cormorant Garamond")')
        expect(pg.locator('.explore-card-name')).to_have_text(['Malleshwaram', 'Basavanagudi', 'RT Nagar'])
        assert pg.locator('.explore-screen').evaluate('(el) => el.scrollWidth <= el.clientWidth + 1')
        pg.locator('.explore-card').filter(has_text='RT Nagar').click()
        expect(pg.locator('.detail-title')).to_have_text('RT Nagar')
        expect(pg.locator('.walk-overview p')).to_have_css('font-weight', '400')
        expect(pg.locator('.walk-overview p')).to_have_css('font-size', '14px')
        assert pg.locator('.walk-overview p').evaluate('(el) => getComputedStyle(el).fontFamily.includes("DM Sans")')
        expect(pg.locator('.preview-notice')).to_contain_text('Booking and navigation will become available')
        expect(pg.locator('.recommended-times')).to_contain_text('Provisional')
        expect(pg.locator('.detail-sticky-bar .bookbtn')).to_have_count(0)
        pg.get_by_role('button', name='Back', exact=True).click()
        pg.locator('.explore-card').filter(has_text='Basavanagudi').click()
        expect(pg.locator('.recommended-times')).to_contain_text('7:00 AM–12:00 PM')
        expect(pg.locator('.recommended-times')).to_contain_text('6:00–8:00 PM')
        expect(pg.locator('.detail-screen')).not_to_contain_text('Itinerary')
        expect(pg.locator('.detail-screen')).not_to_contain_text('Gandhi Bazaar Arch')
        pg.locator('.detail-sticky-bar .bookbtn').click()
        sheet = pg.get_by_role('dialog', name='Basavanagudi')
        expect(sheet).to_be_visible()
        expect(sheet.locator('.bookbtn')).to_have_css('font-weight', '500')
        assert sheet.locator('.bookbtn').evaluate('(el) => getComputedStyle(el).fontFamily.includes("DM Sans")')
        expect(sheet.locator('.recommended-times')).to_contain_text('6:00–8:00 PM')
        expect(sheet).not_to_contain_text('Itinerary')
        expect(sheet).not_to_contain_text('Meeting point')
        expect(sheet).not_to_contain_text('Gandhi Bazaar Arch')
        sheet.get_by_role('button', name='Close', exact=True).click()
        expect(sheet).to_have_count(0)
        pg.get_by_role('button', name='Back', exact=True).click()
        pg.locator('.explore-card').filter(has_text='Malleshwaram').click()
        expect(pg.locator('.detail-hero-wrap .photo.loaded')).to_be_visible()
        expect(pg.locator('.editorial-hero-fade')).to_have_css('background-image', re.compile('linear-gradient'))
        assert pg.locator('.editorial-hero-back').evaluate('(el) => el.offsetWidth >= 44 && el.offsetHeight >= 44')
        assert pg.locator('.detail-screen').evaluate('(el) => el.scrollWidth <= el.clientWidth + 1')
        assert pg.locator('.detail-title').bounding_box()['y'] >= pg.locator('.detail-hero-wrap').bounding_box()['y'] + pg.locator('.detail-hero-wrap').bounding_box()['height'] - 1
        expect(pg.locator('.detail-sticky-bar .bookbtn')).to_be_visible()
        # An offline banner must reserve space rather than hide the back control.
        ctx.set_offline(True)
        expect(pg.locator('.offline-bar')).to_be_visible()
        pg.wait_for_function('''() => {
          const bar = document.querySelector('.offline-bar').getBoundingClientRect();
          const screen = document.querySelector('.detail-screen').getBoundingClientRect();
          return screen.top >= bar.bottom - 1;
        }''')
        assert pg.locator('.editorial-hero-back').bounding_box()['y'] >= pg.locator('.offline-bar').bounding_box()['y'] + pg.locator('.offline-bar').bounding_box()['height'] - 1
        ctx.set_offline(False)
        expect(pg.locator('.offline-bar')).not_to_be_visible()
        if not API:
            # Exercise the real map and player on every viewport, not only desktop.
            # No map tiles should be required for route-only navigation.
            pg.route('https://tile.openstreetmap.org/**', lambda route: route.abort())
            pg.set_viewport_size({'width': 1280, 'height': 900})
            pg.locator('.nav-row').get_by_role('button', name='Active Walk', exact=True).click()
            pg.set_viewport_size(size)
            player = pg.locator('.nob-audio-state')
            expect(player).to_have_text('Now playing')
            expect(pg.locator('.walk-player .walk-hdr')).to_have_css('background-color', 'rgb(246, 242, 233)')
            expect(pg.locator('.walk-player .audio-card')).to_have_css('background-color', 'rgb(255, 253, 247)')
            expect(pg.locator('.walk-player .next-stop-hint')).to_have_css('background-color', 'rgb(220, 231, 221)')
            expect(pg.locator('.walk-player .wmark.now')).to_have_css('background-color', 'rgb(62, 107, 97)')
            expect(pg.locator('.walk-player .wl-stop[aria-current=step]')).to_have_count(1)
            expect(pg.locator('.walk-player .walk-map-live')).to_have_css('border-top-width', '1px')
            assert pg.locator('.walk-player').evaluate('(el) => el.scrollWidth <= el.clientWidth + 1')
            pg.get_by_role('button', name='Pause', exact=True).click()
            expect(player).to_have_text('Paused')
            expect(pg.locator('.walk-waveform')).not_to_have_class(re.compile('is-playing'))
            slider = pg.get_by_role('slider', name='Seek audio')
            assert slider.bounding_box()['height'] >= 44
            expect(pg.locator('.audio-card .walk-waveform i')).to_have_count(48)
            # Every major walk frame shares the same outer left and right edges.
            frames = [pg.locator(sel).bounding_box() for sel in ['.walk-map-live', '.audio-card', '.next-stop-hint']]
            assert all(abs(f['x'] - frames[0]['x']) <= 1 and abs(f['width'] - frames[0]['width']) <= 1 for f in frames)
            slider.fill('30')
            pg.get_by_role('button', name='Back 15 seconds').click()
            expect(slider).to_have_value('15')
            pg.get_by_role('button', name='Forward 15 seconds').click()
            expect(slider).to_have_value('30')
            pg.get_by_role('button', name='Playback speed 1 times. Change speed').click()
            expect(pg.get_by_role('button', name='Playback speed 1.25 times. Change speed')).to_be_visible()
            compact = pg.locator('.walk-map-live').bounding_box()['height']
            pg.get_by_role('button', name='Expand map').click()
            expect(pg.get_by_role('button', name='Collapse map')).to_have_attribute('aria-expanded', 'true')
            pg.wait_for_function("(h) => document.querySelector('.walk-map-live').getBoundingClientRect().height > h + 5", arg=compact)
            pg.get_by_role('button', name='Fit whole route').click()
            expect(pg.get_by_role('button', name='Play', exact=True)).to_be_visible()
            expect(slider).to_have_value('30')
            pg.get_by_role('button', name='Collapse map').click()
            pg.wait_for_function("(h) => Math.abs(document.querySelector('.walk-map-live').getBoundingClientRect().height - h) <= 1", arg=compact)
            pg.get_by_role('button', name='Play', exact=True).click()
            expect(player).to_have_text('Now playing')
            expect(pg.locator('.walk-waveform')).to_have_class(re.compile('is-playing'))
            if reduced == 'reduce':
                expect(pg.locator('.walk-waveform i').first).to_have_css('animation-name', 'none')
                expect(pg.locator('.wmark.now')).to_have_css('animation-name', 'none')
            pg.get_by_role('button', name='Demo: Toggle GPS lost banner', exact=False).click()
            expect(pg.locator('.gps-banner')).to_contain_text('GPS signal lost')
            pg.get_by_role('button', name='Demo: Toggle GPS lost banner', exact=False).click()
            expect(pg.locator('.gps-banner')).to_have_count(0)
            old_name = pg.locator('.audio-stop-name').inner_text()
            pg.get_by_role('button', name='Next stop', exact=True).click()
            expect(pg.locator('.audio-stop-name')).not_to_have_text(old_name)
            expect(pg.locator('.wl-stop[aria-current=step]')).to_have_attribute('aria-label', 'Stop 3, current')
            expect(pg.locator('.wmark.now')).to_have_text('3')
            pg.set_viewport_size({'width': 1280, 'height': 900})
            pg.locator('.nav-row').get_by_role('button', name='📖 Passport').click()
            pg.set_viewport_size(size)
            expect(pg.locator('.stamp-front .stamp-mark').first).to_be_visible()
            assert pg.locator('.stamp-front .stamp-name').evaluate_all('''els => els.every(el => {
                const label = el.getBoundingClientRect(), tile = el.closest('.stamp-face').getBoundingClientRect();
                return label.left >= tile.left + 4 && label.right <= tile.right - 4;
            })''')
            pg.set_viewport_size({'width': 1280, 'height': 900})
            pg.locator('.nav-row').get_by_role('button', name='Sign Up', exact=True).click()
            pg.set_viewport_size(size)
            create = pg.get_by_role('button', name='Create account', exact=True)
            expect(create).to_have_css('border-radius', '999px')
            expect(pg.get_by_role('button', name='Enable location', exact=True)).to_have_count(0)
            create.click()
            expect(pg.get_by_role('button', name='Enable location', exact=True)).to_be_visible()
            pg.get_by_role('button', name='Not now', exact=True).click()
            expect(pg.locator('.hdr-title')).to_be_visible()
        assert not errors, errors
        print('PASS', size, reduced, 'live' if API else 'prototype')
        ctx.close()
    browser.close()
