"""Real PostgreSQL regression for quest version pins and outcome uniqueness."""
from uuid import UUID, uuid4

import pytest
from sqlalchemy.exc import IntegrityError

from app.models import QuestProgress, Tour
from app.services.content_versions import get_manifest
from app.services.quests import QuestDefinition
from tests.factories import make_tour
from tests.helpers import auth, signup


async def test_quest_manifest_is_private_and_pinned(client):
    t = await make_tour(client, is_free=True)
    quest = QuestDefinition(id=uuid4(), stop_id=t["stop_ids"][0], kind="quiz",
                            prompt="Observation", choices=["A", "B"], correct_option_index=1)
    async with client.session_factory() as db:
        tour = await db.get(Tour, t["id"])
        tour.quest_definitions = [quest.model_dump(mode="json")]
        await db.commit()
    user = await signup(client)
    headers = auth(user["access_token"])
    pkg = await client.get(f"/tours/{t['id']}/package", headers={**headers, "X-Device-Id": user["device"]})
    assert pkg.status_code == 200, pkg.text
    assert "correct_option_index" not in pkg.text
    assert "quest_definitions" not in pkg.json()
    start = await client.post("/sessions", headers=headers, json={"tour_id": str(t["id"]), "content_version": 1})
    assert start.status_code == 201, start.text
    sid = UUID(start.json()["id"])
    async with client.session_factory() as db:
        old = await get_manifest(db, t["id"], 1)
        assert old["quests"][0]["correct_option_index"] == 1
        tour = await db.get(Tour, t["id"])
        tour.quest_definitions = [quest.model_dump(mode="json") | {"correct_option_index": 0}]
        tour.content_version = 2
        db.add(QuestProgress(session_id=sid, quest_id=quest.id, outcome="completed"))
        await db.commit()
    async with client.session_factory() as db:
        assert (await get_manifest(db, t["id"], 1))["quests"][0]["correct_option_index"] == 1
        assert (await db.get(QuestProgress, (sid, quest.id))).outcome == "completed"
        db.add(QuestProgress(session_id=sid, quest_id=quest.id, outcome="skipped"))
        with pytest.raises(IntegrityError):
            await db.commit()
        await db.rollback()
