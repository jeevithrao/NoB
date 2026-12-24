"""Session-owned, version-pinned quest progress; independent of walk playback."""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import throttle
from app.database import get_db
from app.dependencies import get_current_user, get_login_device
from app.models import Purchase, QuestProgress, SessionEvent, Tour, TourSession, User
from app.schemas.quest import QuestAttempt, QuestAttemptResult, SessionQuests, WalkerQuest
from app.services.content_versions import get_manifest
from app.services.quests import QuestDefinition, evaluate_submission, stamp_progress

router = APIRouter(prefix="/sessions", tags=["quests"])


def _error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"error": {"code": code, "message": message}})


async def _owned_session(db: AsyncSession, session_id: UUID, user: User, device: str, *, write: bool):
    # Match the session lock order used by completion. This serializes attempts,
    # including simultaneous skip/complete, with the walk's finalization.
    session = (await db.execute(
        select(TourSession).where(TourSession.id == session_id, TourSession.user_id == user.id)
        .with_for_update(read=not write, of=TourSession).execution_options(populate_existing=True)
    )).scalar_one_or_none()
    if session is None:
        raise _error(404, "SESSION_NOT_FOUND", "Session not found.")
    if session.purchase_id is not None:
        purchase = (await db.execute(
            select(Purchase).where(Purchase.id == session.purchase_id)
            .with_for_update(read=True, of=Purchase).execution_options(populate_existing=True)
        )).scalar_one_or_none()
        if (purchase is None or purchase.user_id != user.id or purchase.tour_id != session.tour_id
                or purchase.status != "completed" or purchase.refund_requested_at is not None):
            raise _error(403, "TOUR_NOT_OWNED", "This walk is no longer available.")
        # Completed walks are read-only keepsakes; active paid walks obey device binding.
        if not session.completed and purchase.device_id is not None and purchase.device_id != device:
            raise _error(409, "BOUND_TO_OTHER_DEVICE", "Move this walk to your current device first.")
    else:
        tour = await db.get(Tour, session.tour_id)
        if tour is None or not tour.is_free:
            raise _error(403, "TOUR_NOT_OWNED", "This walk is no longer available.")
    return session


async def _state(db: AsyncSession, session: TourSession):
    if session.content_version is None:
        return [], {}, set()
    manifest = await get_manifest(db, session.tour_id, session.content_version)
    quests = [QuestDefinition.model_validate(q) for q in manifest.get("quests", [])]
    rows = (await db.execute(
        select(QuestProgress).where(QuestProgress.session_id == session.id)
    )).scalars().all()
    outcomes = {row.quest_id: row.outcome for row in rows}
    visited = set((await db.execute(
        select(SessionEvent.stop_id).where(SessionEvent.session_id == session.id, SessionEvent.event_type == "arrived")
    )).scalars().all())
    return quests, outcomes, visited


@router.get("/{session_id}/quests", response_model=SessionQuests)
async def get_session_quests(
    session_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    login_device: str = Depends(get_login_device),
):
    """Read a session's safe quest definitions and current stamp progress."""
    session = await _owned_session(db, session_id, current_user, login_device, write=False)
    quests, outcomes, visited = await _state(db, session)
    return SessionQuests(
        session_id=session.id, content_version=session.content_version,
        locked=session.completed or not session.is_resumable or session.content_version is None,
        quests=[WalkerQuest(**q.walker_data(), outcome=outcomes.get(q.id), stop_visited=q.stop_id in visited,
                            completion_supported=q.kind not in ("photo", "historical_photo")) for q in quests],
        progress=stamp_progress(quests, outcomes),
    )


@router.post("/{session_id}/quests/{quest_id}/attempt", response_model=QuestAttemptResult)
async def attempt_session_quest(
    session_id: UUID,
    quest_id: UUID,
    body: QuestAttempt,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    login_device: str = Depends(get_login_device),
):
    """Validate one quest attempt; completed pieces never regress on retries."""
    await throttle(f"quest-attempt:{current_user.id}", 120)
    session = await _owned_session(db, session_id, current_user, login_device, write=True)
    if session.content_version is None or body.content_version != session.content_version:
        raise _error(409, "WALK_VERSION_MISMATCH", "Reload the pinned walk package before submitting quests.")
    quests, outcomes, visited = await _state(db, session)
    quest = next((q for q in quests if q.id == quest_id), None)
    if quest is None:
        raise _error(404, "QUEST_NOT_FOUND", "Quest not found in this walk version.")

    existing = outcomes.get(quest_id)
    # Also permits a harmless retry after finalization, but never a new write.
    if existing == "completed" or (existing == "skipped" and body.action == "skip"):
        return QuestAttemptResult(quest_id=quest_id, outcome=existing, progress=stamp_progress(quests, outcomes))
    if session.completed or not session.is_resumable:
        raise _error(409, "SESSION_LOCKED", "This walk is already closed.")
    if body.action == "complete" and quest.stop_id not in visited:
        raise _error(409, "STOP_NOT_VISITED", "Visit this checkpoint before attempting the quest.")
    if body.action == "complete" and quest.kind in ("photo", "historical_photo"):
        raise _error(409, "PHOTO_QUEST_UNAVAILABLE", "Photo uploads are not available yet. You may skip this quest.")
    try:
        outcome = evaluate_submission(quest, body)
    except ValueError as exc:
        raise _error(422, "INVALID_QUEST_ATTEMPT", str(exc)) from exc
    if outcome is None:
        return QuestAttemptResult(quest_id=quest_id, outcome="incorrect", progress=stamp_progress(quests, outcomes))

    row = await db.get(QuestProgress, (session.id, quest_id))
    if row is None:
        db.add(QuestProgress(session_id=session.id, quest_id=quest_id, outcome=outcome))
    else:
        row.outcome = outcome
    outcomes[quest_id] = outcome
    result = QuestAttemptResult(quest_id=quest_id, outcome=outcome, progress=stamp_progress(quests, outcomes))
    # Commit before reporting success; a failed transaction must not reveal a piece.
    await db.commit()
    return result
