"""Guarded, atomic quest authoring for the Admin Studio."""
from uuid import UUID, uuid4
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_admin
from app.models import QuestReference, Tour, User
from app.routers.admin import _active_stops, _api_error, _bump, _draft_has_history, _get_tour_for_write, _write_limit
from app.schemas.admin_quest import AdminQuestReplace, AdminQuestSet, AdminQuestStop
from app.services import audit
from app.services.quests import HistoricalReference, QuestDefinition, validate_quest_set
from app.services.quest_photos import read_quest_photo
from app.services.uploads import UploadRejected

router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(get_current_admin)])


async def _payload(db: AsyncSession, tour: Tour, stops=None, *, editable=None) -> AdminQuestSet:
    stops = await _active_stops(db, tour.id) if stops is None else stops
    if editable is None:
        editable = tour.archived_at is None and not tour.is_published and not await _draft_has_history(db, tour.id)
    return AdminQuestSet(
        tour_id=tour.id, content_version=tour.content_version, draft_editable=editable,
        stops=[AdminQuestStop(id=s.id, name=s.name, order_index=s.order_index) for s in stops],
        quests=[QuestDefinition.model_validate(q) for q in tour.quest_definitions],
    )


@router.get("/tours/{tour_id}/quests", response_model=AdminQuestSet)
async def get_admin_quests(tour_id: UUID, db: AsyncSession = Depends(get_db)):
    """Read saved quests and active stops from a single draft version."""
    tour = (await db.execute(select(Tour).where(Tour.id == tour_id)
                              .with_for_update(read=True, of=Tour))).unique().scalar_one_or_none()
    if tour is None:
        raise _api_error(404, "TOUR_NOT_FOUND", "Tour not found.")
    return await _payload(db, tour)


@router.put("/tours/{tour_id}/quests", response_model=AdminQuestSet)
async def replace_admin_quests(
    tour_id: UUID, body: AdminQuestReplace, request: Request,
    draft_version: int = Query(ge=1), db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Replace the entire ordered quest list in a never-published draft."""
    await _write_limit(admin)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    stops = await _active_stops(db, tour.id)
    try:
        validate_quest_set(body.quests, {s.id for s in stops})
    except ValueError as exc:
        raise _api_error(422, "INVALID_QUEST_SET", str(exc)) from exc
    existing = {q.id: q for q in map(QuestDefinition.model_validate, tour.quest_definitions)}
    # Only an authorized upload can introduce a reference; no client-supplied
    # asset ID, changed credit, or another walk's image can be injected here.
    for q in body.quests:
        if q.historical_reference is not None and (q.id not in existing or q.historical_reference != existing[q.id].historical_reference):
            raise _api_error(422, "INVALID_REFERENCE", "Attach historical images through the reference upload.")
    before = {q["id"] for q in tour.quest_definitions}
    after = {str(q.id) for q in body.quests}
    tour.quest_definitions = [q.model_dump(mode="json") for q in body.quests]
    _bump(tour)
    # Never include prompts, answers or photos in the audit trail.
    audit.record(db, admin, request, "tour.quests.replace", "tour", tour.id,
                 count=len(after), added=len(after - before), removed=len(before - after))
    result = await _payload(db, tour, stops, editable=True)
    await db.commit()
    return result

@router.put("/tours/{tour_id}/quests/{quest_id}/reference", response_model=AdminQuestSet)
async def attach_quest_reference(
    tour_id: UUID, quest_id: UUID, request: Request,
    draft_version: int = Query(ge=1),
    title: str = Form(min_length=1, max_length=200),
    era: str = Form(min_length=1, max_length=80),
    credit: str = Form(min_length=1, max_length=300),
    source_url: str = Form(min_length=1, max_length=1000),
    rights: Literal["public_domain", "cc0", "cc_by", "cc_by_sa", "written_permission"] = Form(),
    rights_note: str = Form(min_length=1, max_length=500),
    permission_confirmed: Literal["true"] = Form(),
    file: UploadFile = File(),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Attach a licensed historical photo to a saved, editable quest."""
    await _write_limit(admin)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    quests = [QuestDefinition.model_validate(q) for q in tour.quest_definitions]
    quest = next((q for q in quests if q.id == quest_id and q.kind == "historical_photo"), None)
    if quest is None:
        raise _api_error(404, "QUEST_NOT_FOUND", "Save the historical quest before attaching its image.")
    try:
        reference = HistoricalReference(image_id=uuid4(), title=title, era=era, credit=credit,
                                        source_url=source_url, rights=rights, rights_note=rights_note)
    except ValueError as exc:
        raise _api_error(422, "INVALID_REFERENCE", "Complete the historical source, credit and rights details.") from exc
    try:
        image = await read_quest_photo(file)
    except UploadRejected as exc:
        raise _api_error(exc.status_code, exc.code, exc.message) from exc
    db.add(QuestReference(id=reference.image_id, image_data=image))
    tour.quest_definitions = [
        q.model_dump(mode="json") | ({"historical_reference": reference.model_dump(mode="json")} if q.id == quest_id else {})
        for q in quests
    ]
    _bump(tour)
    audit.record(db, admin, request, "tour.quest_reference.attach", "tour", tour.id, quest_id=str(quest_id), image_id=str(reference.image_id))
    result = await _payload(db, tour, editable=True)
    await db.commit()
    return result


@router.get("/tours/{tour_id}/quests/{quest_id}/reference", response_class=Response,
            responses={200: {"content": {"image/webp": {}}}})
async def preview_quest_reference(tour_id: UUID, quest_id: UUID, db: AsyncSession = Depends(get_db)):
    """Preview only the reference attached to this draft or published quest."""
    tour = await db.get(Tour, tour_id)
    if tour is not None:
        quests = [QuestDefinition.model_validate(q) for q in tour.quest_definitions]
        q = next((q for q in quests if q.id == quest_id), None)
        if q and q.historical_reference:
            raw = await db.scalar(select(QuestReference.image_data).where(QuestReference.id == q.historical_reference.image_id))
            if raw is not None:
                return Response(raw, media_type="image/webp", headers={"Cache-Control": "private, no-store"})
    raise _api_error(404, "REFERENCE_NOT_FOUND", "Historical reference not found.")
