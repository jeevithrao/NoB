"""Walker-facing quest contracts. Server-only answer keys are never included."""
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.services.quests import HistoricalReference, QuestKind, QuestOutcome, QuestSubmission


class QuestAttempt(QuestSubmission):
    content_version: int = Field(ge=1, strict=True)


class QuestStampProgress(BaseModel):
    total: int
    completed: int
    skipped: int
    revealed_quest_ids: list[UUID]
    stamp_unlocked: bool


class WalkerQuest(BaseModel):
    id: UUID
    stop_id: UUID
    kind: QuestKind
    prompt: str
    hint: str | None
    choices: list[str]
    outcome: QuestOutcome | None
    stop_visited: bool
    completion_supported: bool
    photo_saved: bool = False
    historical_reference: HistoricalReference | None = None


class SessionQuestPiece(BaseModel):
    id: UUID
    outcome: QuestOutcome | None


class SessionQuests(BaseModel):
    session_id: UUID
    content_version: int | None
    locked: bool
    quests: list[WalkerQuest]
    pieces: list[SessionQuestPiece]
    unlocked_stop_ids: list[UUID]
    progress: QuestStampProgress


class QuestAttemptResult(BaseModel):
    quest_id: UUID
    outcome: Literal["completed", "skipped", "incorrect"]
    progress: QuestStampProgress


class QuestPhotoItem(BaseModel):
    session_id: UUID
    quest_id: UUID
    tour_name: str
    created_at: datetime
    size_bytes: int


class QuestPiece(BaseModel):
    id: UUID


class ArchivedQuestStamp(BaseModel):
    """Minimal, ordered stamp projection for a confirmed completed walk."""

    quests: list[QuestPiece]
    progress: QuestStampProgress


class QuestAchievement(BaseModel):
    session_id: UUID
    tour_id: UUID
    tour_name: str
    completed_at: datetime
    neighbourhood_name: str | None
    neighbourhood_slug: str | None
    distance_km: float | None
    duration_min: int | None
    quest_stamp: ArchivedQuestStamp


class QuestAchievementPage(BaseModel):
    items: list[QuestAchievement]
    next_cursor: UUID | None
