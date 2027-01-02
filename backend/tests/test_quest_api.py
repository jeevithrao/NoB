"""Real PostgreSQL and ASGI regressions for authenticated quest endpoints."""
import asyncio
from datetime import datetime, timezone
from uuid import UUID, uuid4

from sqlalchemy import select

from app.models import Purchase, QuestProgress, Tour
from app.services.quests import QuestDefinition
from tests.factories import make_tour
from tests.helpers import arrive, auth, buy, complete_walk, signup, start_walk


async def listen(client, token, sid, stops):
    await arrive(client, token, sid, stops)
    r = await client.post(f"/sessions/{sid}/events/batch", headers=auth(token), json={"events": [
        {"client_event_id": str(uuid4()), "stop_id": str(stop), "event_type": kind,
         "occurred_at": datetime.now(timezone.utc).isoformat()}
        for stop in stops for kind in ("audio_started", "audio_finished")
    ]})
    assert r.status_code == 200, r.text


async def setup_quests(client, *, free=True, kinds=("quiz", "observation")):
    tour = await make_tour(client, is_free=free, stops=len(kinds))
    quests = [
        QuestDefinition(id=uuid4(), stop_id=stop, kind=kind, prompt=f"Discover {kind}",
                        choices=["One", "Two"] if kind == "quiz" else [],
                        correct_option_index=1 if kind == "quiz" else None)
        for stop, kind in zip(tour["stop_ids"], kinds)
    ]
    async with client.session_factory() as db:
        row = await db.get(Tour, tour["id"])
        row.quest_definitions = [q.model_dump(mode="json") for q in quests]
        await db.commit()
    user = await signup(client)
    purchase = await buy(client, user["access_token"], tour["id"]) if not free else None
    r = await client.post("/sessions", headers=auth(user["access_token"]),
                          json={"tour_id": str(tour["id"]), "content_version": 1})
    assert r.status_code == 201, r.text
    return tour, user, r.json()["id"], quests, purchase


def endpoint(sid, quest=None):
    base = f"/sessions/{sid}/quests"
    return f"{base}/{quest.id if hasattr(quest, 'id') else quest}/attempt" if quest else base


async def attempt(client, user, sid, quest, **body):
    return await client.post(endpoint(sid, quest), headers=auth(user["access_token"]),
                             json={"content_version": 1, **body})


async def test_quest_flow_and_progress(client):
    t, user, sid, (quiz, obs), _ = await setup_quests(client)
    headers = auth(user["access_token"])
    initial = await client.get(endpoint(sid), headers=headers)
    assert initial.status_code == 200, initial.text
    assert initial.headers["cache-control"] == "private, no-store"
    assert "correct_option_index" not in initial.text
    assert initial.json()["progress"]["total"] == 2
    assert initial.json()["quests"] == []
    assert len(initial.json()["pieces"]) == 2
    before = await attempt(client, user, sid, quiz, action="complete", choice_index=1)
    assert before.status_code == 409 and before.json()["error"]["code"] == "CHECKPOINT_LOCKED"
    await arrive(client, user["access_token"], sid, [quiz.stop_id])
    assert (await client.get(endpoint(sid), headers=headers)).json()["quests"] == []
    assert (await attempt(client, user, sid, quiz, action="skip")).status_code == 409
    await listen(client, user["access_token"], sid, [quiz.stop_id])
    unlocked = (await client.get(endpoint(sid), headers=headers)).json()
    assert [q["id"] for q in unlocked["quests"]] == [str(quiz.id)]
    wrong = await attempt(client, user, sid, quiz, action="complete", choice_index=0)
    assert wrong.status_code == 200 and wrong.json()["outcome"] == "incorrect"
    assert wrong.json()["progress"]["completed"] == 0
    async with client.session_factory() as db:
        assert await db.get(QuestProgress, (UUID(sid), quiz.id)) is None
    correct = await attempt(client, user, sid, quiz, action="complete", choice_index=1)
    assert correct.status_code == 200, correct.text
    assert correct.json()["progress"]["revealed_quest_ids"] == [str(quiz.id)]
    retry = await attempt(client, user, sid, quiz, action="skip")
    assert retry.json()["outcome"] == "completed"
    assert (await attempt(client, user, sid, obs, action="skip")).status_code == 409
    await listen(client, user["access_token"], sid, [obs.stop_id])
    skipped = await attempt(client, user, sid, obs, action="skip")
    assert skipped.json()["progress"]["skipped"] == 1
    assert not skipped.json()["progress"]["stamp_unlocked"]
    final = await attempt(client, user, sid, obs, action="complete", acknowledged=True)
    assert final.json()["progress"] == {
        "total": 2, "completed": 2, "skipped": 0,
        "revealed_quest_ids": [str(quiz.id), str(obs.id)], "stamp_unlocked": True,
    }
    refreshed = await client.get(endpoint(sid), headers=headers)
    assert refreshed.json()["progress"] == final.json()["progress"]
    await complete_walk(client, user["access_token"], sid)
    assert (await client.get(endpoint(sid), headers=headers)).json()["locked"]
    assert (await attempt(client, user, sid, obs, action="complete", acknowledged=True)).json()["outcome"] == "completed"


async def test_quest_access_and_version(client):
    t, user, sid, (quiz, obs), _ = await setup_quests(client)
    stranger = await signup(client)
    assert (await client.get(endpoint(sid))).status_code == 401
    assert (await client.get(endpoint(sid), headers=auth(stranger["access_token"]))).status_code == 404
    assert (await attempt(client, stranger, sid, quiz, action="skip")).status_code == 404
    assert (await attempt(client, user, sid, uuid4(), action="skip")).status_code == 404
    stale = await attempt(client, user, sid, quiz, action="skip", content_version=2)
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "WALK_VERSION_MISMATCH"
    assert (await attempt(client, user, sid, quiz, action="complete", choice_index=True)).status_code == 422
    # A later catalogue version does not alter this session's original answers.
    async with client.session_factory() as db:
        tour = await db.get(Tour, t["id"])
        tour.quest_definitions = [quiz.model_dump(mode="json") | {"correct_option_index": 0}]
        tour.content_version = 2
        await db.commit()
    await listen(client, user["access_token"], sid, [quiz.stop_id])
    assert (await attempt(client, user, sid, quiz, action="complete", choice_index=1)).json()["outcome"] == "completed"
    await complete_walk(client, user["access_token"], sid)
    closed = await attempt(client, user, sid, obs, action="skip")
    assert closed.status_code == 409 and closed.json()["error"]["code"] == "SESSION_LOCKED"


async def test_concurrent_attempts_never_duplicate_or_downgrade(client):
    _, user, sid, (quiz,), _ = await setup_quests(client, kinds=("quiz",))
    await listen(client, user["access_token"], sid, [quiz.stop_id])
    results = await asyncio.gather(
        attempt(client, user, sid, quiz, action="skip"),
        *[attempt(client, user, sid, quiz, action="complete", choice_index=1) for _ in range(4)],
    )
    assert all(r.status_code == 200 for r in results), [r.text for r in results]
    async with client.session_factory() as db:
        rows = (await db.execute(select(QuestProgress).where(QuestProgress.session_id == UUID(sid)))).scalars().all()
        assert len(rows) == 1 and rows[0].outcome == "completed"
    assert (await client.get(endpoint(sid), headers=auth(user["access_token"]))).json()["progress"]["stamp_unlocked"]


async def test_photo_is_fail_closed_and_legacy_unversioned(client):
    t, user, sid, (photo,), _ = await setup_quests(client, kinds=("historical_photo",))
    await listen(client, user["access_token"], sid, [photo.stop_id])
    view = (await client.get(endpoint(sid), headers=auth(user["access_token"]))).json()
    assert not view["quests"][0]["completion_supported"]
    rejected = await attempt(client, user, sid, photo, action="complete", acknowledged=True)
    assert rejected.status_code == 409 and rejected.json()["error"]["code"] == "PHOTO_QUEST_UNAVAILABLE"
    assert (await attempt(client, user, sid, photo, action="skip")).json()["outcome"] == "skipped"
    legacy_user = await signup(client)
    legacy = await start_walk(client, legacy_user["access_token"], t["id"])
    view = (await client.get(endpoint(legacy["id"]), headers=auth(legacy_user["access_token"]))).json()
    assert view["locked"] and view["quests"] == [] and not view["progress"]["stamp_unlocked"]
    assert (await attempt(client, legacy_user, legacy["id"], photo, action="skip")).status_code == 409


async def test_paid_quest_device_and_refund_guards(client):
    _, user, sid, (quiz,), purchase = await setup_quests(client, free=False, kinds=("quiz",))
    headers = auth(user["access_token"])
    pid = UUID(purchase["purchase_id"])
    async with client.session_factory() as db:
        row = await db.get(Purchase, pid)
        row.device_id = "another-device"
        await db.commit()
    denied = await client.get(endpoint(sid), headers=headers)
    assert denied.status_code == 409 and denied.json()["error"]["code"] == "BOUND_TO_OTHER_DEVICE"
    async with client.session_factory() as db:
        row = await db.get(Purchase, pid)
        row.device_id = user["device"]
        row.refund_requested_at = datetime.now(timezone.utc)
        await db.commit()
    assert (await attempt(client, user, sid, quiz, action="skip")).status_code == 403
    async with client.session_factory() as db:
        row = await db.get(Purchase, pid)
        row.status = "refunded"
        await db.commit()
    assert (await client.get(endpoint(sid), headers=headers)).status_code == 403
