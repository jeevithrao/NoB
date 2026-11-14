"""Consent records: what the user accepted, which version, and being asked again when it changes."""
import pytest
from sqlalchemy import select

from app.config import settings
from app.models import ConsentEvent
from tests.factories import make_tour
from tests.helpers import auth, last_otp_code, new_device, new_email, signup


async def _otp_user(client):
    """An account created by the email one-time-code path: no consent is recorded."""
    email, device = new_email("otp"), new_device()
    assert (await client.post("/auth/request-otp", json={"email": email})).status_code == 200
    resp = await client.post("/auth/verify-otp", json={"email": email, "otp": last_otp_code(), "device_identifier": device})
    assert resp.status_code == 200, resp.text
    return resp.json()["access_token"]


async def test_signup_records_terms_and_privacy(client):
    user = await signup(client)
    me = (await client.get("/me", headers=auth(user["access_token"]))).json()
    assert me["consent_required"] is False
    assert me["terms_version"] == settings.TERMS_VERSION and me["privacy_version"] == settings.PRIVACY_VERSION
    async with client.session_factory() as db:
        events = (await db.execute(select(ConsentEvent))).scalars().all()
    assert sorted((e.document, e.version, e.source) for e in events) == [
        ("privacy", settings.PRIVACY_VERSION, "signup"),
        ("terms", settings.TERMS_VERSION, "signup"),
    ]


async def test_otp_account_must_consent_before_buying(client):
    token = await _otp_user(client)
    me = (await client.get("/me", headers=auth(token))).json()
    assert me["consent_required"] is True and me["terms_version"] is None

    tour = await make_tour(client)
    blocked = await client.post("/purchases", json={"tour_id": str(tour["id"])}, headers=auth(token))
    assert blocked.status_code == 403
    assert blocked.json()["error"]["code"] == "CONSENT_REQUIRED"

    accepted = await client.post(
        "/me/consent",
        json={"terms_version": settings.TERMS_VERSION, "privacy_version": settings.PRIVACY_VERSION},
        headers=auth(token),
    )
    assert accepted.status_code == 200 and accepted.json()["consent_required"] is False
    ok = await client.post("/purchases", json={"tour_id": str(tour["id"])}, headers=auth(token))
    assert ok.status_code == 201


async def test_wrong_version_is_refused(client):
    token = await _otp_user(client)
    resp = await client.post(
        "/me/consent", json={"terms_version": "1999-01", "privacy_version": settings.PRIVACY_VERSION}, headers=auth(token)
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "VERSION_MISMATCH"
    assert (await client.get("/me", headers=auth(token))).json()["consent_required"] is True


@pytest.mark.parametrize("field", ["TERMS_VERSION", "PRIVACY_VERSION"])
async def test_new_version_asks_everyone_again(client, monkeypatch, field):
    user = await signup(client)
    token = user["access_token"]
    assert (await client.get("/me", headers=auth(token))).json()["consent_required"] is False

    monkeypatch.setattr(settings, field, "2027-01")
    assert (await client.get("/me", headers=auth(token))).json()["consent_required"] is True
    tour = await make_tour(client)
    assert (await client.post("/purchases", json={"tour_id": str(tour["id"])}, headers=auth(token))).status_code == 403

    resp = await client.post(
        "/me/consent",
        json={"terms_version": settings.TERMS_VERSION, "privacy_version": settings.PRIVACY_VERSION},
        headers=auth(token),
    )
    assert resp.status_code == 200 and resp.json()["consent_required"] is False
    async with client.session_factory() as db:
        versions = {(e.document, e.version) for e in (await db.execute(select(ConsentEvent))).scalars().all()}
    assert ("terms" if field == "TERMS_VERSION" else "privacy", "2027-01") in versions
    assert ("terms", "2026-10") in versions  # the older acceptance is kept as history


async def test_export_includes_consent_history(client):
    user = await signup(client)
    data = (await client.get("/me/export", headers=auth(user["access_token"]))).json()
    consent = data["consent"]
    assert consent["privacy_version"] == settings.PRIVACY_VERSION and consent["privacy_accepted_at"]
    assert {h["document"] for h in consent["history"]} == {"terms", "privacy"}


async def test_consent_history_survives_account_deletion_without_personal_data(client):
    user = await signup(client)
    resp = await client.request("DELETE", "/me", json={"confirm": "DELETE"}, headers=auth(user["access_token"]))
    assert resp.status_code == 204
    async with client.session_factory() as db:
        events = (await db.execute(select(ConsentEvent))).scalars().all()
    assert len(events) == 2  # evidence kept; the user row behind it is anonymised


async def test_public_versions_endpoint(client):
    body = (await client.get("/legal/versions")).json()
    assert body == {"terms_version": settings.TERMS_VERSION, "privacy_version": settings.PRIVACY_VERSION}
