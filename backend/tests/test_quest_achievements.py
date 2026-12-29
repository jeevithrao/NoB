"""Passport history is server-authoritative, version-pinned and owner-scoped."""
from tests.test_quest_api import listen
from uuid import uuid4

from app.models import Tour
from app.services.quests import QuestDefinition
from tests.factories import make_neighbourhood, make_tour
from tests.helpers import auth, complete_walk, signup
from tests.test_quest_api import attempt


async def make_quest_walk(client, owner, hood_id, name, kinds):
    tour = await make_tour(client, is_free=True, name=name, neighbourhood_id=hood_id, stops=max(1, len(kinds)))
    quests = [QuestDefinition(id=uuid4(), stop_id=stop_id, kind=kind, prompt="Observe the landmark")
              for kind, stop_id in zip(kinds, tour["stop_ids"])]
    async with client.session_factory() as db:
        row = await db.get(Tour, tour["id"])
        row.quest_definitions = [q.model_dump(mode="json") for q in quests]
        await db.commit()
    started = await client.post("/sessions", headers=auth(owner["access_token"]),
                                json={"tour_id": str(tour["id"]), "content_version": 1})
    assert started.status_code == 201, started.text
    return tour, started.json()["id"], quests


async def test_archive_order_privacy_partial_and_legacy_walks(client):
    owner = await signup(client)
    h = auth(owner["access_token"])
    stranger = await signup(client)
    other_h = auth(stranger["access_token"])
    hood = await make_neighbourhood(client)
    tour, full_id, full = await make_quest_walk(client, owner, hood.id, "Original historic route", ["observation"])
    await listen(client, owner["access_token"], full_id, [full[0].stop_id])
    assert (await attempt(client, owner, full_id, full[0], action="complete", acknowledged=True)).status_code == 200
    # In-progress quests never appear in completed achievement history.
    assert (await client.get("/me/quest-achievements", headers=h)).json()["items"] == []
    assert (await client.get(f"/sessions/{full_id}/summary", headers=h)).json()["quest_stamp"] is None
    await complete_walk(client, owner["access_token"], full_id)
    # Current catalogue changes cannot change pinned name, metrics or quest total.
    async with client.session_factory() as db:
        row = await db.get(Tour, tour["id"])
        row.name = "Edited catalogue name"
        row.duration_min = 99
        row.quest_definitions = []
        row.content_version = 2
        await db.commit()
    summary = (await client.get(f"/sessions/{full_id}/summary", headers=h)).json()
    assert summary["completed"] and summary["quest_stamp"]["progress"]["stamp_unlocked"]
    _, partial_id, partial = await make_quest_walk(client, owner, hood.id, "Partly explored", ["observation", "reflection"])
    await listen(client, owner["access_token"], partial_id, [partial[0].stop_id])
    assert (await attempt(client, owner, partial_id, partial[0], action="complete", acknowledged=True)).status_code == 200
    await listen(client, owner["access_token"], partial_id, [partial[1].stop_id])
    assert (await attempt(client, owner, partial_id, partial[1], action="skip")).status_code == 200
    await complete_walk(client, owner["access_token"], partial_id)
    _, empty_id, _ = await make_quest_walk(client, owner, hood.id, "Older walk without quests", [])
    await complete_walk(client, owner["access_token"], empty_id)
    _, _, _ = await make_quest_walk(client, owner, hood.id, "Active walk", ["observation"])
    first = await client.get("/me/quest-achievements?limit=1", headers=h)
    assert first.status_code == 200, first.text
    assert first.headers["cache-control"] == "private, no-store"
    page = first.json()
    assert len(page["items"]) == 1 and page["next_cursor"] == partial_id
    partial_item = page["items"][0]
    assert partial_item["session_id"] == partial_id
    assert partial_item["quest_stamp"]["progress"] == {
        "total": 2, "completed": 1, "skipped": 1, "revealed_quest_ids": [str(partial[0].id)], "stamp_unlocked": False}
    second = await client.get(f"/me/quest-achievements?limit=1&cursor={page['next_cursor']}", headers=h)
    assert second.status_code == 200, second.text
    assert second.json()["next_cursor"] is None
    full_item = second.json()["items"][0]
    assert full_item["session_id"] == full_id
    assert full_item["tour_name"] == "Original historic route" and full_item["duration_min"] == 45
    assert full_item["distance_km"] == 2.0 and full_item["neighbourhood_slug"] == hood.slug
    assert full_item["quest_stamp"] == summary["quest_stamp"]
    assert set(full_item["quest_stamp"]["quests"][0]) == {"id"}
    assert "correct_option_index" not in second.text and "Observe the landmark" not in second.text
    assert (await client.get("/me/quest-achievements", headers=other_h)).json() == {"items": [], "next_cursor": None}
    assert (await client.get(f"/me/quest-achievements?cursor={partial_id}", headers=other_h)).status_code == 404
    assert (await client.get("/me/quest-achievements")).status_code == 401
    assert (await client.get("/me/quest-achievements?limit=31", headers=h)).status_code == 422
    passport = (await client.get("/me/passport", headers=h)).json()
    slot = next(s for s in passport["stamps"] if s["neighbourhood"]["slug"] == hood.slug)
    assert slot["stamped"] and slot["tours_completed"] == 3
