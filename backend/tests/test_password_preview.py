"""The temporary test profile neither sends codes nor issues OTP/Google tokens."""
from app.config import settings
from tests.helpers import auth, signup, login, new_device

async def test_password_only_preview_blocks_extended_auth(client, monkeypatch, outbox):
    monkeypatch.setattr(settings, "PASSWORD_ONLY_AUTH", True)
    walker = await signup(client)
    signed_in = await login(client, walker["email"], walker["password"], new_device())
    assert signed_in.status_code == 200
    assert (await client.get("/auth/me", headers=auth(signed_in.json()["access_token"]))).status_code == 200
    body = {"email": walker["email"], "otp": "123456", "device_identifier": new_device(), "new_password": "long-test-password", "id_token": "test"}
    for route in ("request-otp", "verify-otp", "forgot-password", "reset-password", "google"):
        response = await client.post("/auth/" + route, json=body)
        assert response.status_code == 404, response.text
        assert response.json()["error"]["code"] == "AUTH_METHOD_DISABLED"
    assert outbox == []
