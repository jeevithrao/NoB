"""Admin quest authoring is atomic, versioned and restricted to editable drafts."""
import asyncio
import uuid

from tests.helpers import auth, put_audio, signup
from tests.test_admin_draft_editor import admin_headers, make_draft, detail


async def setup(client):
    h = await admin_headers(client)
    tid = await make_draft(client, h)
    put_audio("quest-admin-test.mp3")
    s = await client.post(f"/admin/tours/{tid}/stops", headers=h, json={
        "name": "Quest checkpoint", "lat": 12.9, "lng": 77.6,
        "audio_filename": "quest-admin-test.mp3",
    })
    assert s.status_code == 201, s.text
    path = f"/admin/tours/{tid}/quests"
    r = await client.get(path, headers=h)
    assert r.status_code == 200, r.text
    assert "no-store" in r.headers["cache-control"]
    state = r.json()
    assert state["draft_editable"] and state["quests"] == []
    assert state["stops"][0]["id"] == s.json()["id"]
    q = {"id": str(uuid.uuid4()), "stop_id": s.json()["id"], "kind": "quiz",
         "prompt": "Which tree?", "hint": None, "choices": ["Neem", "Banyan"],
         "correct_option_index": 1}
    return h, tid, path, state, q


async def test_quest_authoring_validation_and_stale_write(client):
    h, tid, path, state, q = await setup(client)
    url = f"{path}?draft_version={state['content_version']}"
    user = await signup(client)
    assert (await client.get(path, headers=auth(user["access_token"]))).status_code == 403
    assert (await client.put(url, headers=auth(user["access_token"]), json={"quests": [q]})).status_code == 403
    assert (await client.put(path, headers=h, json={"quests": [q]})).status_code == 422
    for invalid in ([q, q], [q | {"stop_id": str(uuid.uuid4())}], [q | {"correct_option_index": 2}]):
        r = await client.put(url, headers=h, json={"quests": invalid})
        assert r.status_code == 422, r.text
    assert (await client.get(path, headers=h)).json() == state
    saved = await client.put(url, headers=h, json={"quests": [q]})
    assert saved.status_code == 200, saved.text
    assert saved.json()["quests"] == [q | {"historical_reference": None}]
    assert saved.json()["content_version"] == state["content_version"] + 1
    assert (await client.put(url, headers=h, json={"quests": []})).status_code == 409
    assert (await client.get(path, headers=h)).json() == saved.json()
    archive = await client.post(f"/admin/tours/{tid}/stops/{q['stop_id']}/archive?draft_version={saved.json()['content_version']}", headers=h)
    assert archive.status_code == 409 and archive.json()["error"]["code"] == "STOP_HAS_QUESTS"


async def test_copy_publish_and_history_protection(client):
    h, tid, path, state, q = await setup(client)
    photo = q | {"kind": "historical_photo", "choices": [], "correct_option_index": None}
    saved = await client.put(f"{path}?draft_version={state['content_version']}", headers=h, json={"quests": [photo]})
    assert saved.status_code == 200, saved.text
    assert any("Historical photo quests" in p for p in (await detail(client, h, tid))["problems"])
    blocked = await client.post(f"/admin/tours/{tid}/publish", headers=h)
    assert blocked.status_code >= 400, blocked.text
    saved = await client.put(f"{path}?draft_version={saved.json()['content_version']}", headers=h, json={"quests": [q]})
    assert saved.status_code == 200, saved.text
    published = await client.post(f"/admin/tours/{tid}/publish", headers=h)
    assert published.status_code == 200, published.text
    live = (await client.get(path, headers=h)).json()
    assert not live["draft_editable"]
    denied = await client.put(f"{path}?draft_version={live['content_version']}", headers=h, json={"quests": []})
    assert denied.status_code == 409
    copy = await client.post(f"/admin/tours/{tid}/copy-draft?draft_version={live['content_version']}", headers=h)
    assert copy.status_code == 201, copy.text
    cloned = (await client.get(f"/admin/tours/{copy.json()['id']}/quests", headers=h)).json()
    assert cloned["draft_editable"]
    new = cloned["quests"][0]
    assert new["id"] != q["id"] and new["stop_id"] != q["stop_id"]
    assert new["stop_id"] == cloned["stops"][0]["id"]
    assert new["choices"] == q["choices"] and new["correct_option_index"] == 1
    assert (await client.get(path, headers=h)).json() == live
    assert (await client.post(f"/admin/tours/{tid}/unpublish", headers=h)).status_code == 200
    historical = (await client.get(path, headers=h)).json()
    assert not historical["draft_editable"]
    assert (await client.put(f"{path}?draft_version={historical['content_version']}", headers=h, json={"quests": []})).status_code == 409


async def test_concurrent_quest_replacements(client):
    h, _, path, state, q = await setup(client)
    url = f"{path}?draft_version={state['content_version']}"
    results = await asyncio.gather(
        client.put(url, headers=h, json={"quests": [q]}),
        client.put(url, headers=h, json={"quests": [q | {"prompt": "Different prompt"}]}),
    )
    assert sorted(r.status_code for r in results) == [200, 409]
    assert (await client.get(path, headers=h)).json() == next(r.json() for r in results if r.status_code == 200)

async def test_private_photo_quest_can_publish(client):
    h, tid, path, state, q = await setup(client)
    photo = q | {"kind": "photo", "choices": [], "correct_option_index": None}
    r = await client.put(f"{path}?draft_version={state['content_version']}", headers=h, json={"quests": [photo]})
    assert r.status_code == 200, r.text
    r = await client.post(f"/admin/tours/{tid}/publish", headers=h)
    assert r.status_code == 200, r.text
