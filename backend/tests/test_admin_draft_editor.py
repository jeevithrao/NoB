"""Version-guarded edits cannot overwrite live, historical or stale drafts."""
import asyncio
import uuid

from app.models import User
from tests.helpers import auth, new_device, signup, put_audio


async def admin_headers(client):
    account = await signup(client)
    async with client.session_factory() as db:
        user = await db.get(User, uuid.UUID(account["user"]["id"]))
        user.role = "admin"
        await db.commit()
    resp = await client.post("/auth/admin/login", json={
        "email": account["email"], "password": account["password"], "device_identifier": new_device()
    })
    assert resp.status_code == 200, resp.text
    return auth(resp.json()["access_token"])


async def make_draft(client, headers):
    r = await client.post("/admin/tours", headers=headers, json={
        "name":"Draft walk", "city":"Bangalore", "description":"Original", "price_paise":19905,
        "is_free":False, "duration_min":45, "distance_km":1.25, "theme":"Heritage",
        "difficulty":"Easy", "start_point":"Market entrance", "is_featured":True,
    })
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def detail(client, headers, tid):
    r = await client.get(f"/admin/tours/{tid}", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


async def test_draft_details_and_guarded_update(client):
    h = await admin_headers(client)
    tid = await make_draft(client, h)
    old = await detail(client, h, tid)
    assert old["draft_editable"] is True and old["is_published"] is False
    assert old["duration_min"] == 45 and old["distance_km"] == 1.25
    assert old["theme"] == "Heritage" and old["difficulty"] == "Easy"
    assert old["start_point"] == "Market entrance" and old["is_featured"] is True
    assert old["is_free"] is False and old["price_paise"] == 19905 and old["neighbourhood_id"] is None
    url = f"/admin/tours/{tid}?draft_version={old['content_version']}"
    saved = await client.put(url, headers=h, json={"name":"Updated", "is_free":True, "price_paise":0})
    assert saved.status_code == 200, saved.text
    new = await detail(client, h, tid)
    assert new["name"] == "Updated" and new["is_published"] is False
    assert new["content_version"] == old["content_version"] + 1
    assert new["price_paise"] == 0 and new["is_free"] is True
    assert new["description"] == "Original" and new["start_point"] == "Market entrance"
    stale = await client.put(url, headers=h, json={"name":"Stale"})
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "DRAFT_VERSION_MISMATCH"
    assert (await detail(client, h, tid))["name"] == "Updated"


async def test_concurrent_draft_writes_cannot_both_overwrite(client):
    h = await admin_headers(client)
    tid = await make_draft(client, h)
    old = await detail(client, h, tid)
    url = f"/admin/tours/{tid}?draft_version={old['content_version']}"
    results = await asyncio.gather(
        client.put(url, headers=h, json={"name":"First"}),
        client.put(url, headers=h, json={"name":"Second"}),
    )
    assert sorted(r.status_code for r in results) == [200, 409]
    current = await detail(client, h, tid)
    assert current["content_version"] == old["content_version"] + 1
    assert current["name"] == next(r.json()["name"] for r in results if r.status_code == 200)


async def test_live_and_previously_published_draft_are_protected(client):
    h = await admin_headers(client)
    tid = await make_draft(client, h)
    put_audio("draft-editor-test.mp3")
    stop = await client.post(f"/admin/tours/{tid}/stops", headers=h, json={
        "name":"Test stop", "lat":12.9, "lng":77.6, "audio_filename":"draft-editor-test.mp3",
    })
    assert stop.status_code == 201, stop.text
    published = await client.post(f"/admin/tours/{tid}/publish", headers=h)
    assert published.status_code == 200, published.text
    live = await detail(client, h, tid)
    assert live["draft_editable"] is False
    denied = await client.put(f"/admin/tours/{tid}?draft_version={live['content_version']}", headers=h, json={"name":"Do not change"})
    assert denied.status_code == 409 and denied.json()["error"]["code"] == "DRAFT_NOT_EDITABLE"
    unpublished = await client.post(f"/admin/tours/{tid}/unpublish", headers=h)
    assert unpublished.status_code == 200, unpublished.text
    hidden = await detail(client, h, tid)
    assert hidden["is_published"] is False and hidden["draft_editable"] is False
    denied = await client.put(f"/admin/tours/{tid}?draft_version={hidden['content_version']}", headers=h, json={"name":"Do not change"})
    assert denied.status_code == 409 and denied.json()["error"]["code"] == "DRAFT_NOT_EDITABLE"
    assert (await detail(client, h, tid))["name"] == "Draft walk"


async def test_guarded_validation_and_nonadmin_denial(client):
    h = await admin_headers(client)
    tid = await make_draft(client, h)
    before = await detail(client, h, tid)
    url = f"/admin/tours/{tid}?draft_version={before['content_version']}"
    for patch in ({"name":" "}, {"city":"x"*101}, {"is_free":True}, {"price_paise":0},
                  {"duration_min":0}, {"distance_km":1000}, {"is_featured":None}):
        r = await client.put(url, headers=h, json=patch)
        assert r.status_code == 422, (patch, r.text)
    user = await signup(client)
    forbidden = await client.put(url, headers=auth(user["access_token"]), json={"name":"Unauthorized"})
    assert forbidden.status_code == 403
    assert before == await detail(client, h, tid)
