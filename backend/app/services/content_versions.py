"""Capture stable route/stop manifests while holding a tour-row lock.

This is the first versioning slice. Manifests store file references, not
signed URLs or copies of audio bytes. Live-edit UI remains disabled.
"""
from copy import deepcopy

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Stop, Tour, TourContentVersion
from app.schemas.tour import StopOut
from app.services.quests import QuestDefinition, validate_quest_set


async def get_manifest(db: AsyncSession, tour_id, version: int) -> dict:
    row = await db.get(TourContentVersion, (tour_id, version))
    if row is None:
        # A session pin has a foreign key; missing content is an invariant failure.
        raise RuntimeError("Pinned tour content is missing.")
    return deepcopy(row.manifest)


async def capture_current(db: AsyncSession, tour: Tour) -> dict:
    """Caller holds FOR SHARE or FOR UPDATE on the tour. Never overwrite a version."""
    version = tour.content_version
    row = await db.get(TourContentVersion, (tour.id, version))
    if row is not None:
        return deepcopy(row.manifest)
    stops = (await db.execute(select(Stop).where(
        Stop.tour_id == tour.id, Stop.archived_at.is_(None)
    ).order_by(Stop.order_index))).scalars().all()
    manifest = {
        "name": tour.name,
        "route": deepcopy(tour.route_geojson),
        "duration_min": tour.duration_min,
        "distance_km": float(tour.distance_km) if tour.distance_km is not None else None,
        "stops": [dict(StopOut.model_validate(s).model_dump(mode="json"),
                       audio_filename=s.audio_filename) for s in stops],
    }
    # Only new snapshots include quest definitions. Never alter existing pins.
    if tour.quest_definitions:
        quests = [QuestDefinition.model_validate(q) for q in tour.quest_definitions]
        validate_quest_set(quests, {stop.id for stop in stops})
        manifest["quests"] = [q.model_dump(mode="json") for q in quests]
    await db.execute(insert(TourContentVersion).values(
        tour_id=tour.id, content_version=version, manifest=manifest,
    ).on_conflict_do_nothing(index_elements=["tour_id", "content_version"]))
    return await get_manifest(db, tour.id, version)
