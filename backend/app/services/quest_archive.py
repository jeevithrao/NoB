"""Build the same ordered, server-confirmed stamp for completion and passport."""
from collections import defaultdict
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import QuestProgress
from app.schemas.quest import ArchivedQuestStamp
from app.services.quests import QuestDefinition, stamp_progress


async def outcomes_by_session(db: AsyncSession, session_ids: list[UUID]) -> dict:
    """A single bounded query, not one per completed walk."""
    result = defaultdict(dict)
    if session_ids:
        rows = (await db.execute(
            select(QuestProgress.session_id, QuestProgress.quest_id, QuestProgress.outcome)
            .where(QuestProgress.session_id.in_(session_ids))
        )).all()
        for row in rows:
            result[row.session_id][row.quest_id] = row.outcome
    return result


def archive_stamp(definitions: list, outcomes: dict) -> ArchivedQuestStamp | None:
    if not definitions:
        return None
    quests = [QuestDefinition.model_validate(q) for q in definitions]
    return ArchivedQuestStamp(
        quests=[{"id": q.id} for q in quests],
        progress=stamp_progress(quests, outcomes),
    )
