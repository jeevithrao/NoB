from unittest.mock import AsyncMock
import re

from app.routers import auth
from app.services.email import EmailDeliveryError
from tests.helpers import signup, new_email, new_device

async def test_reset_failure_response_matches_unknown_account(client, monkeypatch):
    user = await signup(client)
    send = AsyncMock(side_effect=EmailDeliveryError("Email delivery unavailable"))
    monkeypatch.setattr(auth, "send_password_reset_email", send)
    known = await client.post("/auth/forgot-password", json={"email":user["email"]})
    unknown = await client.post("/auth/forgot-password", json={"email":new_email()})
    assert known.status_code == unknown.status_code == 200
    assert known.json() == unknown.json()
    send.assert_awaited_once()

async def test_otp_resend_after_delivery_failure(client, monkeypatch, outbox):
    address = new_email()
    original = auth.send_otp_email
    send = AsyncMock(side_effect=EmailDeliveryError("Email delivery unavailable"))
    monkeypatch.setattr(auth, "send_otp_email", send)
    failed = await client.post("/auth/request-otp", json={"email":address})
    assert failed.status_code == 200
    send.assert_awaited_once()
    old_code = send.await_args.args[1]
    monkeypatch.setattr(auth, "send_otp_email", original)
    retry = await client.post("/auth/request-otp", json={"email":address})
    assert retry.status_code == 200
    code = re.search(r"\b(\d{6})\b", outbox[-1].body).group(1)
    if old_code != code:
        rejected = await client.post("/auth/verify-otp", json={"email":address,"otp":old_code,"device_identifier":new_device()})
        assert rejected.status_code == 400
    accepted = await client.post("/auth/verify-otp", json={"email":address,"otp":code,"device_identifier":new_device()})
    assert accepted.status_code == 200
