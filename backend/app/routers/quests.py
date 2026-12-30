"""Session-owned, version-pinned quest progress; independent of walk playback."""
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import throttle
from app.database import get_db
from app.dependencies import get_current_user, get_login_device
from app.models import Purchase, QuestPhoto, QuestProgress, QuestReference, SessionEvent, Tour, TourSession, User
from app.schemas.quest import QuestAttempt, QuestAttemptResult, SessionQuests, WalkerQuest
from app.services.content_versions import get_manifest
from app.services.party_quests import assigned_quests, slots_by_session
from app.services.quests import MAX_PHOTO_QUESTS, QuestDefinition, evaluate_submission, stamp_progress
from app.services.quest_photos import MAX_ACCOUNT_PHOTOS, read_quest_photo
from app.services.uploads import UploadRejected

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
    slots = await slots_by_session(db, [session.id])
    quests = assigned_quests(quests, slots.get(session.id))
    rows = (await db.execute(
        select(QuestProgress).where(QuestProgress.session_id == session.id)
    )).scalars().all()
    outcomes = {row.quest_id: row.outcome for row in rows}
    events = (await db.execute(
        select(SessionEvent.stop_id, SessionEvent.event_type).where(
            SessionEvent.session_id == session.id,
            SessionEvent.event_type.in_(("arrived", "audio_finished"))
        )
    )).all()
    arrived = {stop for stop, kind in events if kind == "arrived"}
    heard = {stop for stop, kind in events if kind == "audio_finished"}
    return quests, outcomes, arrived & heard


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
    photo_ids = set()
    if any(q.kind in ('photo', 'historical_photo') for q in quests):
        photo_ids = set((await db.execute(select(QuestPhoto.quest_id).where(QuestPhoto.session_id == session.id))).scalars())
    reference_ids = {q.historical_reference.image_id for q in quests if q.historical_reference}
    available_references = set()
    if reference_ids:
        available_references = set((await db.execute(select(QuestReference.id).where(QuestReference.id.in_(reference_ids)))).scalars())
    return SessionQuests(
        pieces=[{"id": q.id, "outcome": outcomes.get(q.id)} for q in quests],
        unlocked_stop_ids=sorted(visited),
        session_id=session.id, content_version=session.content_version,
        locked=session.completed or not session.is_resumable or session.content_version is None,
        quests=[WalkerQuest(**q.walker_data(), outcome=outcomes.get(q.id), stop_visited=q.stop_id in visited,
                            completion_supported=q.kind != "historical_photo" or (q.historical_reference is not None and q.historical_reference.image_id in available_references), photo_saved=q.id in photo_ids) for q in quests if q.stop_id in visited or q.id in outcomes],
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
    if quest.stop_id not in visited:
        raise _error(409, "CHECKPOINT_LOCKED", "Reach this checkpoint and finish its audio before attempting the quest.")
    if body.action == "complete" and quest.kind == "historical_photo" and quest.historical_reference is None:
        raise _error(409, "PHOTO_QUEST_UNAVAILABLE", "Historical reference images are not available yet.")
    if body.action == "complete" and quest.kind in ("photo", "historical_photo"):
        raise _error(409, "PHOTO_UPLOAD_REQUIRED", "Complete this quest by uploading a private photo.")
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


async def _lock_photo_owner(db: AsyncSession, user_id: UUID):
    """Serialize photo writes with account deletion and per-account quotas."""
    user = (await db.execute(select(User).where(User.id == user_id)
                             .with_for_update(of=User).execution_options(populate_existing=True))).scalar_one_or_none()
    if user is None or user.deleted_at is not None:
        raise _error(401, "ACCOUNT_UNAVAILABLE", "Sign in to continue.")
    return user


@router.post("/{session_id}/quests/{quest_id}/photo", response_model=QuestAttemptResult)
async def upload_quest_photo(
    session_id: UUID, quest_id: UUID,
    content_version: int = Form(ge=1),
    consent: Literal["true"] = Form(),
    file: UploadFile = File(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    login_device: str = Depends(get_login_device),
):
    """Accept one private, normalized photo and award a piece in the same transaction.

    A valid image is self-attested evidence, not AI or location verification.
    """
    await throttle(f"quest-photo:{current_user.id}", 12)
    user = await _lock_photo_owner(db, current_user.id)
    session = await _owned_session(db, session_id, user, login_device, write=True)
    if session.content_version != content_version:
        raise _error(409, "WALK_VERSION_MISMATCH", "Reload the authorized walk before uploading.")
    quests, outcomes, visited = await _state(db, session)
    quest = next((q for q in quests if q.id == quest_id), None)
    if quest is None or quest.kind not in ("photo", "historical_photo"):
        raise _error(404, "PHOTO_QUEST_NOT_FOUND", "Photo quest not found.")
    if quest.kind == "historical_photo":
        if quest.historical_reference is None or await db.scalar(select(QuestReference.id).where(QuestReference.id == quest.historical_reference.image_id)) is None:
            raise _error(409, "PHOTO_QUEST_UNAVAILABLE", "Historical reference image is unavailable.")
    # An acknowledged reward never downgrades. A deleted photo is not restored
    # by an ambiguous retry, even if the original file is still selected.
    if outcomes.get(quest_id) == "completed":
        return QuestAttemptResult(quest_id=quest_id, outcome="completed", progress=stamp_progress(quests, outcomes))
    if session.completed or not session.is_resumable:
        raise _error(409, "SESSION_LOCKED", "This walk is already closed.")
    if quest.stop_id not in visited:
        raise _error(409, "CHECKPOINT_LOCKED", "Reach this checkpoint and finish its audio before uploading.")
    account_count = await db.scalar(select(func.count()).select_from(QuestPhoto)
                                    .join(TourSession, TourSession.id == QuestPhoto.session_id)
                                    .where(TourSession.user_id == user.id))
    session_count = await db.scalar(select(func.count()).select_from(QuestPhoto)
                                    .where(QuestPhoto.session_id == session.id))
    if account_count >= MAX_ACCOUNT_PHOTOS or session_count >= MAX_PHOTO_QUESTS:
        raise _error(409, "PHOTO_QUOTA", "Your private photo limit is reached. Delete an old photo in Settings first.")
    try:
        image = await read_quest_photo(file)
    except UploadRejected as exc:
        raise _error(exc.status_code, exc.code, exc.message) from exc
    row = await db.get(QuestProgress, (session.id, quest_id))
    if row is None:
        db.add(QuestProgress(session_id=session.id, quest_id=quest_id, outcome="completed"))
    else:
        row.outcome = "completed"
    await db.flush()
    db.add(QuestPhoto(session_id=session.id, quest_id=quest_id, image_data=image))
    outcomes[quest_id] = "completed"
    result = QuestAttemptResult(quest_id=quest_id, outcome="completed", progress=stamp_progress(quests, outcomes))
    await db.commit()
    return result


@router.get("/{session_id}/quests/{quest_id}/photo", response_class=Response,
            responses={200: {"content": {"image/webp": {}}}})
async def get_quest_photo(
    session_id: UUID, quest_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Owner-only retrieval of their own image, even after a purchase expires."""
    raw = await db.scalar(select(QuestPhoto.image_data)
                          .join(TourSession, TourSession.id == QuestPhoto.session_id)
                          .where(QuestPhoto.session_id == session_id, QuestPhoto.quest_id == quest_id,
                                 TourSession.user_id == current_user.id))
    if raw is None:
        raise _error(404, "PHOTO_NOT_FOUND", "Private photo not found.")
    return Response(content=raw, media_type="image/webp",
                    headers={"Cache-Control": "private, no-store",
                             "Content-Disposition": 'inline; filename="quest-photo.webp"'})


@router.delete("/{session_id}/quests/{quest_id}/photo", status_code=204, response_class=Response)
async def delete_quest_photo(
    session_id: UUID, quest_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Remove the image permanently from active storage; leave earned pieces intact."""
    await _lock_photo_owner(db, current_user.id)
    owned = await db.scalar(select(TourSession.id).where(TourSession.id == session_id,
                                                        TourSession.user_id == current_user.id))
    if owned is None:
        raise _error(404, "PHOTO_NOT_FOUND", "Private photo not found.")
    await db.execute(delete(QuestPhoto).where(QuestPhoto.session_id == session_id, QuestPhoto.quest_id == quest_id))
    await db.commit()
    return Response(status_code=204, headers={"Cache-Control": "private, no-store"})

@router.get("/{session_id}/quests/{quest_id}/reference", response_class=Response,
            responses={200: {"content": {"image/webp": {}}}})
async def get_quest_reference(
    session_id: UUID, quest_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    login_device: str = Depends(get_login_device),
):
    """Retrieve only the historical image from this owner's pinned walk."""
    session = await _owned_session(db, session_id, current_user, login_device, write=False)
    quests, outcomes, visited = await _state(db, session)
    q = next((q for q in quests if q.id == quest_id and q.kind == "historical_photo" and (q.stop_id in visited or q.id in outcomes)), None)
    if q and q.historical_reference:
        raw = await db.scalar(select(QuestReference.image_data).where(QuestReference.id == q.historical_reference.image_id))
        if raw is not None:
            return Response(raw, media_type="image/webp", headers={"Cache-Control": "private, no-store"})
    raise _error(404, "REFERENCE_NOT_FOUND", "Historical reference not found.")
