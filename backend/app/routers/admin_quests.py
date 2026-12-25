"""Guarded, atomic quest authoring for the Admin Studio."""
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_admin
from app.models import Tour, User
from app.routers.admin import _active_stops, _api_error, _bump, _draft_has_history, _get_tour_for_write, _write_limit
from app.schemas.admin_quest import AdminQuestReplace, AdminQuestSet, AdminQuestStop
from app.services import audit
from app.services.quests import QuestDefinition, validate_quest_set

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
