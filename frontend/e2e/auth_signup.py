"""Full signup UI + real disposable API. Never use production."""
import os
import uuid
from playwright.sync_api import sync_playwright, expect

url = os.environ["NOB_URL"]
assert url == "http://localhost:5173" and os.environ["NOB_TEST_API"] == "http://localhost:8000"
email = f"auth_{uuid.uuid4().hex}@example.com"
with sync_playwright() as p:
    browser = p.chromium.launch()
    context = browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
    context.add_init_script("localStorage.setItem('nob.seenIntro','1')")
    page = context.new_page()
    page.goto(url)
    page.get_by_role("button", name="Create an account", exact=True).click()
    page.get_by_label("Full name").fill("CI Walker")
    page.get_by_label("Email address").fill(email)
    page.get_by_label("Password", exact=True).fill("ci-password-123")
    page.get_by_label("Confirm password", exact=True).fill("ci-password-123")
    page.locator("#consentTos").check()
    with page.expect_response(lambda r: r.url.endswith("/auth/request-signup-otp") and r.request.method == "POST") as response:
        page.get_by_role("button", name="Send verification code").click()
    assert response.value.status == 200
    code = response.value.json()["_dev_otp"]
    expect(page.get_by_label("6-digit verification code")).to_be_visible()
    assert page.evaluate("localStorage.getItem('nob.access')") is None
    page.get_by_label("6-digit verification code").fill("000000" if code != "000000" else "111111")
    page.get_by_role("button", name="Verify email and create account").click()
    expect(page.get_by_role("alert")).to_contain_text("Incorrect code")
    assert page.evaluate("localStorage.getItem('nob.access')") is None
    page.get_by_label("6-digit verification code").fill(code)
    with page.expect_response(lambda r: r.url.endswith("/auth/signup") and r.request.method == "POST") as verified:
        page.get_by_role("button", name="Verify email and create account").click()
    assert verified.value.status == 201
    page.wait_for_function("Boolean(localStorage.getItem('nob.access'))")
    context.close()
    browser.close()
print("PASS: phone signup requires valid mailbox code before session creation")
