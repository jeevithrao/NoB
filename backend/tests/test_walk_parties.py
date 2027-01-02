"""A party shares progress, not entitlement or answers."""
from uuid import uuid4

from app.models import Tour
from app.services.quests import QuestDefinition
from tests.helpers import auth, signup
from tests.test_quest_api import attempt, endpoint, listen, setup_quests


async def test_party_variants_and_independent_unlocks(client):
    # Publish an additional authored variant before creating a fresh host session.
    tour, _, _, (first,), _ = await setup_quests(client, kinds=("observation",))
    second = QuestDefinition(id=uuid4(), stop_id=first.stop_id, kind="reflection", prompt="Second variant")
    async with client.session_factory() as db:
        row = await db.get(Tour, tour["id"])
        row.quest_definitions = [q.model_dump(mode="json") for q in (first, second)]
        row.content_version = 2
        await db.commit()
    host, guest, outsider = [await signup(client) for _ in range(3)]

    async def start(user):
        r = await client.post("/sessions", headers=auth(user["access_token"]),
                              json={"tour_id": str(tour["id"]), "content_version": 2})
        assert r.status_code == 201, r.text
        return r.json()["id"]

    h, g = await start(host), await start(guest)
    created = await client.post(f"/sessions/{h}/party", headers=auth(host["access_token"]))
    assert created.status_code == 200, created.text
    code = created.json()["code"]
    assert (await client.get(f"/sessions/{h}/party", headers=auth(outsider["access_token"]))).status_code == 404
    joined = await client.post(f"/sessions/{g}/party/join", headers=auth(guest["access_token"]), json={"code": code})
    assert joined.status_code == 200, joined.text
    assert len(joined.json()["members"]) == 2
    assert (await client.post(f"/sessions/{g}/party/join", headers=auth(guest["access_token"]), json={"code": code})).status_code == 200
    await listen(client, host["access_token"], h, [first.stop_id])
    host_view = (await client.get(endpoint(h), headers=auth(host["access_token"]))).json()
    guest_view = (await client.get(endpoint(g), headers=auth(guest["access_token"]))).json()
    assert [x["id"] for x in host_view["quests"]] == [str(first.id)]
    assert guest_view["quests"] == []
    await listen(client, guest["access_token"], g, [first.stop_id])
    guest_view = (await client.get(endpoint(g), headers=auth(guest["access_token"]))).json()
    assert [x["id"] for x in guest_view["quests"]] == [str(second.id)]
    assert guest_view["progress"]["total"] == 1
    wrong = await client.post(endpoint(g, first), headers=auth(guest["access_token"]),
                              json={"content_version":2,"action":"complete","acknowledged":True})
    assert wrong.status_code == 404
    right = await client.post(endpoint(g, second), headers=auth(guest["access_token"]),
                              json={"content_version":2,"action":"complete","acknowledged":True})
    assert right.status_code == 200 and right.json()["progress"]["stamp_unlocked"]
    assert (await client.get(endpoint(h), headers=auth(host["access_token"]))).json()["progress"]["completed"] == 0
