"""Mocked browser test of the real walker quest controller and stamp UI."""
import os
import subprocess
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
SERVER = "http://127.0.0.1:4188"
with subprocess.Popen(["npm", "run", "dev", "--", "--host", "127.0.0.1", "--port", "4188", "--strictPort"], cwd=ROOT) as proc:
    try:
        for _ in range(60):
            try:
                with urllib.request.urlopen(SERVER + "/tests/quest-harness.html", timeout=1) as response:
                    if response.status == 200:
                        break
            except OSError:
                time.sleep(0.5)
        else:
            raise RuntimeError("Quest harness did not start")
        with sync_playwright() as p:
            exe = os.getenv("NOB_CHROMIUM")
            browser = p.chromium.launch(**({"executable_path": exe} if exe else {}))
            page = browser.new_page(viewport={"width": 390, "height": 844})
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(SERVER + "/tests/quest-harness.html")
            button = lambda name: page.get_by_role("button", name=name, exact=True)
            expect(page.get_by_text("Which tree?")).to_be_visible()
            expect(page.get_by_text("Find a doorway")).to_have_count(0)
            expect(page.get_by_role("button", name="Mark complete")).to_have_count(0)
            button("Show hint").click()
            expect(page.get_by_text("Look around")).to_be_visible()
            page.get_by_role("radio", name="Neem").check()
            button("Check answer").click()
            expect(page.get_by_text("Not quite. Try another answer.")).to_be_visible()
            expect(page.locator(".quest-stamp-layer")).to_have_count(0)
            page.get_by_role("radio", name="Banyan").check()
            button("Check answer").click()
            expect(page.locator(".quest-stamp-layer")).to_have_count(1)
            button("Next fixture checkpoint").click()
            expect(page.get_by_text("Find a doorway")).to_be_visible()
            expect(page.get_by_text("Which tree?")).to_have_count(0)
            button("Toggle network").click()
            expect(page.get_by_text("Offline · Answers are saved", exact=False)).to_be_visible()
            button("Mark complete").click()
            expect(page.get_by_text("Answer waiting to sync")).to_be_visible()
            expect(button("Mark complete")).to_be_disabled()
            expect(page.locator(".quest-stamp-layer")).to_have_count(1)
            assert page.evaluate("fixture.writes") == 2
            button("Toggle network").click()
            expect(page.get_by_text("Stamp unlocked", exact=True)).to_be_visible()
            expect(page.locator(".quest-stamp-layer")).to_have_count(2)
            assert page.evaluate("fixture.writes") == 3
            page.evaluate("fixture.valid=false")
            button("Refresh quests").click()
            expect(page.get_by_role("alert")).to_contain_text("could not be verified")
            assert page.evaluate("fixture.writes") == 3
            button("Finish fixture").click()
            expect(page.get_by_text("Stamp unlocked", exact=True)).to_be_visible()
            button("Preview achievement postcard").click()
            expect(page.locator(".quest-postcard-image")).to_be_visible()
            with page.expect_download() as download:
                button("Download image").click()
            assert download.value.path().read_bytes().startswith(bytes.fromhex("89504e470d0a1a0a"))
            assert not errors, errors
            # Fresh context: no prior session cache or stamp pieces.
            page = browser.new_page(viewport={"width": 390, "height": 844})
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(SERVER + "/tests/quest-harness.html?historical=1")
            expect(page.get_by_text("Fixture creator", exact=False)).to_be_visible()
            file_input = page.locator('input[type="file"]')
            expect(file_input).to_be_disabled()
            button("View historical photo").click()
            expect(page.locator(".quest-comparison figure")).to_have_count(2)
            expect(file_input).to_be_enabled()
            from PIL import Image
            from io import BytesIO
            image = BytesIO()
            Image.new("RGB", (20, 20), "green").save(image, "PNG")
            file_input.set_input_files({"name":"today.png","mimeType":"image/png","buffer":image.getvalue()})
            expect(page.get_by_alt_text("Your present-day comparison")).to_be_visible()
            expect(button("Upload private photo")).to_be_disabled()
            page.get_by_role("checkbox").check()
            button("Upload private photo").click()
            expect(page.get_by_text("Private photo saved", exact=False)).to_be_visible()
            expect(page.locator(".quest-stamp-layer")).to_have_count(1)
            assert page.evaluate("fixture.writes") == 1
            assert not errors, errors
            page = browser.new_page(viewport={"width": 390, "height": 844})
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(SERVER + "/tests/quest-harness.html?passport=1")
            cards = page.locator(".passport-quest-card")
            expect(cards).to_have_count(12)
            expect(page.get_by_text("Unlocked historic walk")).to_be_visible()
            expect(cards.nth(1).get_by_text("Partial quest stamp")).to_be_visible()
            expect(cards.nth(1).get_by_role("button", name="Open postcard")).to_have_count(0)
            button("Load more achievements").click()
            expect(cards).to_have_count(13)
            expect(button("Load more achievements")).to_have_count(0)
            button("Open postcard").click()
            button("Preview achievement postcard").click()
            expect(page.locator(".quest-postcard-image")).to_be_visible()
            with page.expect_download() as download:
                button("Download image").click()
            assert download.value.path().read_bytes().startswith(bytes.fromhex("89504e470d0a1a0a"))
            assert not errors, errors
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
print("PASS walker quest eligibility, incorrect answers, offline state and confirmed stamp reveal")
