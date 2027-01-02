"""Curator provenance, pinned historical image and private comparison upload."""
from tests.test_quest_api import listen
from uuid import uuid4

from tests.helpers import auth, signup
from tests.test_admin_quests import setup
from tests.test_quest_photos import fixture_photo, upload

META = dict(title="Synthetic test reference", era="c. 1920", credit="Test fixture creator",
            source_url="https://example.test/archive", rights="cc0",
            rights_note="Synthetic fixture, resized for test.", permission_confirmed="true")


async def test_historical_reference_admin_and_walker_flow(client):
    h, tid, path, state, q = await setup(client)
    photo = q | {"kind": "historical_photo", "choices": [], "correct_option_index": None}
    saved = await client.put(f"{path}?draft_version={state['content_version']}", headers=h, json={"quests": [photo]})
    assert saved.status_code == 200, saved.text
    version = saved.json()["content_version"]
    reference = f"{path}/{q['id']}/reference"
    owner = await signup(client)
    user_headers = auth(owner["access_token"])

    async def attach(*, headers=h, v=version, metadata=META):
        return await client.put(f"{reference}?draft_version={v}", headers=headers, data=metadata,
                                files={"file":("fixture.jpg", fixture_photo(), "image/jpeg")})

    assert (await attach(headers=user_headers)).status_code == 403
    assert (await attach(metadata=META | {"permission_confirmed":"false"})).status_code == 422
    assert (await attach(metadata=META | {"source_url":"javascript:alert(1)"})).status_code == 422
    assert (await attach(v=version-1)).status_code == 409
    result = await attach()
    assert result.status_code == 200, result.text
    version = result.json()["content_version"]
    authored = result.json()["quests"][0]
    ref = authored["historical_reference"]
    assert ref["credit"] == META["credit"] and ref["era"] == META["era"]
    admin_image = await client.get(reference, headers=h)
    assert admin_image.status_code == 200 and admin_image.headers["content-type"] == "image/webp"
    assert (await client.get(reference, headers=user_headers)).status_code == 403
    assert (await attach()).status_code == 409
    forged = authored | {"historical_reference":ref | {"image_id":str(uuid4())}}
    assert (await client.put(f"{path}?draft_version={version}", headers=h, json={"quests":[forged]})).status_code == 422
    # Make this test walk free; existing draft guard retains the attachment.
    updated = await client.put(f"/admin/tours/{tid}?draft_version={version}", headers=h, json={"is_free":True,"price_paise":0})
    assert updated.status_code == 200, updated.text
    published = await client.post(f"/admin/tours/{tid}/publish", headers=h)
    assert published.status_code == 200, published.text
    version = published.json()["content_version"]
    assert (await attach(v=version)).status_code == 409
    start = await client.post("/sessions", headers=user_headers, json={"tour_id":tid,"content_version":version})
    assert start.status_code == 201, start.text
    sid = start.json()["id"]
    walker_path = f"/sessions/{sid}/quests/{q['id']}"
    assert (await client.get(f"/sessions/{sid}/quests", headers=user_headers)).json()["quests"] == []
    assert (await client.get(walker_path + "/reference", headers=user_headers)).status_code == 404
    assert (await upload(client, owner, walker_path + "/photo", version=version)).status_code == 409
    await listen(client, owner["access_token"], sid, [q["stop_id"]])
    view = await client.get(f"/sessions/{sid}/quests", headers=user_headers)
    assert view.json()["quests"][0]["historical_reference"] == ref
    assert view.json()["quests"][0]["completion_supported"]
    historical = await client.get(walker_path + "/reference", headers=user_headers)
    assert historical.content == admin_image.content
    assert historical.headers["cache-control"] == "private, no-store"
    stranger = await signup(client)
    assert (await client.get(walker_path + "/reference", headers=auth(stranger["access_token"]))).status_code == 404
    completed = await upload(client, owner, walker_path + "/photo", version=version)
    assert completed.status_code == 200 and completed.json()["progress"]["stamp_unlocked"], completed.text
    saved_view = await client.get(f"/sessions/{sid}/quests", headers=user_headers)
    assert saved_view.json()["quests"][0]["photo_saved"]
    # Copy gets the same immutable reference; original session is unchanged.
    copy = await client.post(f"/admin/tours/{tid}/copy-draft?draft_version={version}", headers=h)
    assert copy.status_code == 201, copy.text
    copied = await client.get(f"/admin/tours/{copy.json()['id']}/quests", headers=h)
    assert copied.json()["quests"][0]["historical_reference"] == ref
    assert (await client.get(walker_path + "/reference", headers=user_headers)).content == admin_image.content
