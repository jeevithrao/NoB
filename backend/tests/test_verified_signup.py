"""Registration must prove control of the mailbox before a walker exists."""
import asyncio
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from sqlalchemy import func, select, update

from app.config import settings
from app.models import OtpRequest, User
from app.services.email import EmailDeliveryError, SmtpBackend, OutgoingEmail
from tests.helpers import auth, last_otp_code, new_email, signup, signup_code


def details(email, code=None):
    result = {"email": email, "password": "correct-horse-1", "device_identifier": "signup-test", "accepted_terms": True}
    if code is not None:
        result["otp"] = code
    return result


async def test_signup_requires_verified_email(client, outbox):
    email = new_email()
    assert (await client.post("/auth/signup", json=details(email))).status_code == 422
    assert (await client.post("/auth/signup", json=details(email, "123456"))).status_code == 400
    requested = await client.post("/auth/request-signup-otp", json={"email": email})
    assert requested.status_code == 200 and set(requested.json()) == {"message"}
    assert len(outbox) == 1 and outbox[-1].to == email and "verify" in outbox[-1].subject.lower()
    code = last_otp_code()
    wrong = "000000" if code != "000000" else "111111"
    assert (await client.post("/auth/signup", json=details(email, wrong))).status_code == 400
    async with client.session_factory() as db:
        assert (await db.execute(select(func.count(User.id)).where(User.email == email))).scalar_one() == 0
    verified = await client.post("/auth/signup", json=details(email.upper(), code))
    assert verified.status_code == 201, verified.text
    assert (await client.get("/auth/me", headers=auth(verified.json()["access_token"]))).json()["email"] == email
    assert (await client.post("/auth/signup", json=details(email, code))).status_code == 400


async def test_signup_code_is_bound_to_purpose_and_email(client):
    email = new_email()
    code = await signup_code(client, email)
    other = new_email()
    assert (await client.post("/auth/signup", json=details(other, code))).status_code == 400
    assert (await client.post("/auth/verify-otp", json={"email": email, "otp": code, "device_identifier": "d"})).status_code == 400
    assert (await client.post("/auth/reset-password", json={"email": email, "otp": code, "new_password": "new-password-123"})).status_code == 400
    assert (await client.post("/auth/signup", json=details(email, code))).status_code == 201


async def test_expired_signup_code_and_resend(client, monkeypatch):
    email = new_email()
    monkeypatch.setattr("app.services.otp.secrets.randbelow", lambda _: 123456)
    first = await signup_code(client, email)
    async with client.session_factory() as db:
        await db.execute(update(OtpRequest).where(OtpRequest.email == email).values(expires_at=datetime.now(timezone.utc)-timedelta(seconds=5)))
        await db.commit()
    assert (await client.post("/auth/signup", json=details(email, first))).json()["error"]["code"] == "OTP_EXPIRED"
    monkeypatch.setattr("app.services.otp.secrets.randbelow", lambda _: 234567)
    second = await signup_code(client, email)
    assert (await client.post("/auth/signup", json=details(email, first))).status_code == 400
    assert (await client.post("/auth/signup", json=details(email, second))).status_code == 201


async def test_signup_attempt_limit_and_request_limit(client, monkeypatch):
    monkeypatch.setattr(settings, "OTP_MAX_ATTEMPTS", 2)
    monkeypatch.setattr(settings, "OTP_MAX_REQUESTS_PER_WINDOW", 2)
    email = new_email()
    code = await signup_code(client, email)
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(2):
        assert (await client.post("/auth/signup", json=details(email, wrong))).status_code == 400
    assert (await client.post("/auth/signup", json=details(email, code))).status_code == 429
    await signup_code(client, email)
    assert (await client.post("/auth/request-signup-otp", json={"email": email})).status_code == 429


async def test_signup_successful_code_is_not_reusable_concurrently(client):
    email = new_email()
    code = await signup_code(client, email)
    results = await asyncio.gather(*(client.post("/auth/signup", json=details(email, code)) for _ in range(2)))
    assert sorted(r.status_code for r in results) == [201, 400]


async def test_signup_delivery_failure_never_echoes_code(client, monkeypatch):
    async def fail(*args):
        raise EmailDeliveryError("unavailable")
    monkeypatch.setattr("app.routers.auth.send_signup_otp_email", fail)
    response = await client.post("/auth/request-signup-otp", json={"email": new_email()})
    assert response.status_code == 503 and "_dev_otp" not in response.json()


async def test_signup_request_does_not_disclose_existing_account(client):
    user = await signup(client)
    a = await client.post("/auth/request-signup-otp", json={"email": user["email"]})
    b = await client.post("/auth/request-signup-otp", json={"email": new_email()})
    assert a.status_code == b.status_code == 200 and a.json() == b.json()


async def test_smtp_development_recipient_guard(monkeypatch):
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.example.test")
    monkeypatch.setattr(settings, "SMTP_TEST_RECIPIENTS", "me@example.test")
    with patch.object(SmtpBackend, "_send_sync") as send:
        try:
            await SmtpBackend().send(OutgoingEmail("other@example.test", "test", "test"))
        except EmailDeliveryError:
            pass
        else:
            raise AssertionError("Unapproved email was accepted")
        send.assert_not_called()
        await SmtpBackend().send(OutgoingEmail("Me@example.test", "test", "test"))
        send.assert_called_once()


async def test_valid_walker_otp_cannot_issue_admin_session(client):
    from app.core.security import hash_password
    email = new_email("admin")
    async with client.session_factory() as db:
        db.add(User(email=email, password_hash=hash_password("admin-password-123"), role="admin"))
        await db.commit()
    requested = await client.post("/auth/request-otp", json={"email": email})
    assert requested.status_code == 200
    verified = await client.post("/auth/verify-otp", json={"email": email, "otp": last_otp_code(), "device_identifier": "test"})
    assert verified.status_code == 403 and "access_token" not in verified.json()


async def test_google_authoritative_email_and_admin_boundary(client, monkeypatch):
    from app.core.security import hash_password
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "ci-client-id")
    from google.oauth2 import id_token
    claims = {"email": "walker-auth-test@gmail.com", "email_verified": True, "sub": "test-subject", "name": "CI Walker"}
    monkeypatch.setattr(id_token, "verify_oauth2_token", lambda *args: claims)
    request = {"id_token": "mock-provider-token", "device_identifier": "test"}
    success = await client.post("/auth/google", json=request)
    assert success.status_code == 200 and success.json()["user"]["email"] == claims["email"]
    claims["email"] = "non-google@example.com"
    rejected = await client.post("/auth/google", json=request)
    assert rejected.status_code == 401
    claims["hd"] = "example.com"
    assert (await client.post("/auth/google", json=request)).status_code == 200
    claims["email_verified"] = False
    assert (await client.post("/auth/google", json=request)).status_code == 401
    claims.update(email="test-admin@gmail.com", email_verified=True)
    async with client.session_factory() as db:
        db.add(User(email=claims["email"], password_hash=hash_password("admin-password-123"), role="admin"))
        await db.commit()
    assert (await client.post("/auth/google", json=request)).status_code == 403
