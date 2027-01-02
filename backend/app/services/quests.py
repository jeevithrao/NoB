"""Versioned quest rules. Pure functions; never trust client completion claims.

Quest answers stay server-side. Photo awards use the separate authenticated upload endpoint.
"""
from typing import Annotated, Literal, Mapping, Sequence
from uuid import UUID
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

QuestKind = Literal["quiz", "observation", "reflection", "photo", "historical_photo"]
QuestOutcome = Literal["completed", "skipped"]
Choice = Annotated[str, Field(min_length=1, max_length=180)]
MAX_QUESTS = 100
MAX_PHOTO_QUESTS = 10


class HistoricalReference(BaseModel):
    """Attested provenance accompanies the immutable image, not a remote embed."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, frozen=True)

    image_id: UUID
    title: str = Field(min_length=1, max_length=200)
    era: str = Field(min_length=1, max_length=80)
    credit: str = Field(min_length=1, max_length=300)
    source_url: str = Field(min_length=1, max_length=1000)
    rights: Literal["public_domain", "cc0", "cc_by", "cc_by_sa", "written_permission"]
    rights_note: str = Field(min_length=1, max_length=500)

    @field_validator("source_url")
    @classmethod
    def secure_source(cls, value):
        parsed = urlsplit(value)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in value) or "\\" in value:
            raise ValueError("Use an HTTPS source URL without credentials.")
        return value


class QuestDefinition(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, frozen=True)

    id: UUID
    stop_id: UUID
    kind: QuestKind
    prompt: str = Field(min_length=1, max_length=1000)
    hint: str | None = Field(default=None, max_length=500)
    choices: tuple[Choice, ...] = Field(default=(), max_length=6)
    correct_option_index: int | None = Field(default=None, ge=0, strict=True)

    historical_reference: HistoricalReference | None = None

    @model_validator(mode="after")
    def check_answer(self):
        if self.historical_reference is not None and self.kind != "historical_photo":
            raise ValueError("Only historical photo quests may include a reference.")
        if self.kind == "quiz":
            if len(self.choices) < 2 or len({c.casefold() for c in self.choices}) != len(self.choices):
                raise ValueError("A quiz needs at least two distinct options.")
            if self.correct_option_index is None or self.correct_option_index >= len(self.choices):
                raise ValueError("A quiz needs a valid correct option.")
        elif self.choices or self.correct_option_index is not None:
            raise ValueError("Only quizzes may contain answer options.")
        return self

    def walker_data(self) -> dict:
        """Safe projection; never serialize server-only answer keys to a walker."""
        return self.model_dump(mode="json", exclude={"correct_option_index"})


class QuestSubmission(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    action: Literal["complete", "skip"]
    choice_index: int | None = Field(default=None, ge=0, strict=True)
    acknowledged: bool = Field(default=False, strict=True)

    @model_validator(mode="after")
    def check_action(self):
        if self.action == "skip" and (self.choice_index is not None or self.acknowledged):
            raise ValueError("A skipped quest cannot include an answer.")
        return self


def validate_quest_set(quests: Sequence[QuestDefinition], active_stop_ids: set[UUID]) -> None:
    """Call with the active stops of this exact content version before publish."""
    if len(quests) > MAX_QUESTS:
        raise ValueError(f"A walk may contain at most {MAX_QUESTS} quests.")
    if sum(q.kind in ("photo", "historical_photo") for q in quests) > MAX_PHOTO_QUESTS:
        raise ValueError(f"A walk may contain at most {MAX_PHOTO_QUESTS} photo quests.")
    if len({q.id for q in quests}) != len(quests):
        raise ValueError("Quest IDs must be unique within a walk.")
    if any(q.stop_id not in active_stop_ids for q in quests):
        raise ValueError("Every quest must reference an active stop of this walk.")


def evaluate_submission(quest: QuestDefinition, submission: QuestSubmission) -> QuestOutcome | None:
    """None denotes an incorrect quiz answer; do not persist it as completion.

    Observation/reflection are intentionally self-attested, not location proof.
    Authentication, session ownership, stop eligibility and transaction locking
    are responsibilities of the calling API, not this pure rules module.
    """
    if submission.action == "skip":
        return "skipped"
    if quest.kind == "quiz":
        if submission.acknowledged or submission.choice_index is None:
            raise ValueError("Select one quiz option.")
        if submission.choice_index >= len(quest.choices):
            raise ValueError("Invalid quiz option.")
        return "completed" if submission.choice_index == quest.correct_option_index else None
    if quest.kind in ("photo", "historical_photo"):
        raise ValueError("Photography requires a verified private upload.")
    if not submission.acknowledged or submission.choice_index is not None:
        raise ValueError("Confirm the observation or reflection.")
    return "completed"


def stamp_progress(quests: Sequence[QuestDefinition], outcomes: Mapping[UUID, QuestOutcome]) -> dict:
    """Stable piece order follows the pinned quest list, not submission order."""
    ids = [q.id for q in quests]
    if len(ids) != len(set(ids)):
        raise ValueError("Duplicate quest IDs.")
    if set(outcomes) - set(ids) or any(v not in ("completed", "skipped") for v in outcomes.values()):
        raise ValueError("Invalid quest progress for this version.")
    revealed = [str(qid) for qid in ids if outcomes.get(qid) == "completed"]
    skipped = sum(outcomes.get(qid) == "skipped" for qid in ids)
    return {
        "total": len(ids),
        "completed": len(revealed),
        "skipped": skipped,
        "revealed_quest_ids": revealed,
        "stamp_unlocked": bool(ids) and len(revealed) == len(ids),
    }
