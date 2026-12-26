"""Curator-only quest authoring contracts, including private answer keys."""
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.services.quests import MAX_QUESTS, QuestDefinition


class AdminQuestReplace(BaseModel):
    model_config = ConfigDict(extra="forbid")
    quests: list[QuestDefinition] = Field(max_length=MAX_QUESTS)


class AdminQuestStop(BaseModel):
    id: UUID
    name: str
    order_index: int


class AdminQuestSet(BaseModel):
    tour_id: UUID
    content_version: int
    draft_editable: bool
    stops: list[AdminQuestStop]
    quests: list[QuestDefinition]
