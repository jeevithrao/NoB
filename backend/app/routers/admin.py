"""Admin API: everything the curators (and the admin web app) may do.

Security rules for this file:
- The router itself requires an admin (see `dependencies=` below), so a new route cannot be added without the guard.
  Each handler also takes `admin` because it needs the actor for the audit trail; FastAPI resolves the
  dependency once per request.
- Every change writes an audit row in the SAME transaction (app.services.audit).
- Stops are archived, never deleted: sessions and history keep pointing at them.
- Writes and uploads are rate limited per admin.
- A tour can only be published (or stay published) while it passes `publish_problems`.
"""
import os
from datetime import datetime, timezone
from copy import deepcopy
import re
import secrets
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.rate_limit import throttle
from app.database import get_db
from app.dependencies import get_current_admin
from app.models import AdminAuditLog, Neighbourhood, Purchase, QuestReference, Stop, Tour, TourSession, User
from app.routers.media import resolve_media_file
from app.schemas.admin import (
    AdminStopOut,
    AdminTourFull,
    AdminTourSummary,
    AuditOut,
    RouteIn,
    StopOrder,
    StopUpdate,
)
from app.schemas.neighbourhood import NeighbourhoodCreate, NeighbourhoodOut, NeighbourhoodUpdate
from app.schemas.purchase import PurchaseOut
from app.schemas.tour import StopCreate, StopOut, TourCreate, TourDetail, TourUpdate
from app.services import audit, notifications
from app.services.images import managed_photo_type, save_photo
from app.services.quests import QuestDefinition, validate_quest_set
from app.services.uploads import UploadRejected, save_mp3, save_narration

router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(get_current_admin)])


def _api_error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"error": {"code": code, "message": message}})


async def _write_limit(admin: User) -> None:
    await throttle(f"admin-write:{admin.id}", settings.ADMIN_WRITE_LIMIT_PER_MINUTE)


async def _require_neighbourhood(db: AsyncSession, hood_id: uuid.UUID | None) -> None:
    if hood_id is not None and await db.get(Neighbourhood, hood_id) is None:
        raise _api_error(status.HTTP_404_NOT_FOUND, "NEIGHBOURHOOD_NOT_FOUND", "Neighbourhood not found.")


async def _get_tour(db: AsyncSession, tour_id: uuid.UUID) -> Tour:
    tour = await db.get(Tour, tour_id)
    if tour is None:
        raise _api_error(status.HTTP_404_NOT_FOUND, "TOUR_NOT_FOUND", "Tour not found.")
    return tour


async def _draft_has_history(db: AsyncSession, tour_id: uuid.UUID) -> bool:
    # Protect hidden tours that may still have old downloaded packages.
    published = await db.scalar(select(AdminAuditLog.id).where(
        AdminAuditLog.entity_type == "tour", AdminAuditLog.entity_id == str(tour_id),
        AdminAuditLog.action.in_(("tour.publish", "tour.unpublish")),
    ).limit(1))
    if published is not None:
        return True
    if await db.scalar(select(Purchase.id).where(Purchase.tour_id == tour_id).limit(1)) is not None:
        return True
    return await db.scalar(select(TourSession.id).where(TourSession.tour_id == tour_id).limit(1)) is not None


async def _get_tour_for_write(db: AsyncSession, tour_id: uuid.UUID, draft_version: int | None = None) -> Tour:
    # Serialize all admin content writes, including publishing, on the tour row.
    # OF Tour avoids locking the nullable joined neighbourhood relationship.
    result = await db.execute(select(Tour).where(Tour.id == tour_id).with_for_update(of=Tour)
                              .execution_options(populate_existing=True))
    tour = result.unique().scalar_one_or_none()
    if tour is None:
        raise _api_error(status.HTTP_404_NOT_FOUND, "TOUR_NOT_FOUND", "Tour not found.")
    if tour.archived_at is not None:
        raise _api_error(409, "WALK_ARCHIVED", "Restore this walk before editing.")
    if draft_version is not None:
        if tour.is_published or await _draft_has_history(db, tour_id):
            raise _api_error(status.HTTP_409_CONFLICT, "DRAFT_NOT_EDITABLE",
                             "Live or previously published or purchased walks are protected.")
        if tour.content_version != draft_version:
            raise _api_error(status.HTTP_409_CONFLICT, "DRAFT_VERSION_MISMATCH",
                             "This draft has changed. Reload before editing.")
    return tour


async def _validate_draft_details(db: AsyncSession, tour: Tour, changes: dict) -> None:
    # Additional checks for the guarded studio client; preserve the legacy API.
    def value(key):
        return changes.get(key, getattr(tour, key))
    def invalid(message):
        raise _api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "INVALID_DRAFT_DETAILS", message)
    name, city = value("name"), value("city")
    if not name or not name.strip() or len(name) > 255 or not city or not city.strip() or len(city) > 100:
        invalid("A valid walk name and city are required.")
    price, free = value("price_paise"), value("is_free")
    if price is None or free is None or not 0 <= price <= 2147483647 or (free and price != 0) or (not free and price == 0):
        invalid("Use zero price for a free walk and a positive price for a paid walk.")
    duration, distance = value("duration_min"), value("distance_km")
    if duration is not None and not 1 <= duration <= 1440:
        invalid("Duration must be 1–1440 minutes.")
    if distance is not None and not 0 < distance <= 999.99:
        invalid("Distance must be greater than 0 and at most 999.99 km.")
    if value("is_featured") is None:
        invalid("Featured status cannot be empty.")
    if value("coming_soon") is None or value("recommended_windows") is None:
        invalid("Visibility and walking windows cannot be null.")
    if len(value("recommended_windows")) > 4 or any(not t.strip() for t in value("recommended_windows")):
        invalid("Enter up to four nonempty walking windows.")
    if value("languages") is None or len(value("languages")) > 12 or any(not isinstance(t, str) or not t.strip() or len(t)>80 for t in value("languages")):
        invalid("Enter up to twelve valid languages.")
    hood_id = value("neighbourhood_id")
    if hood_id is not None:
        hood = await db.get(Neighbourhood, hood_id)
        if hood is None or hood.city != city:
            invalid("Choose a neighbourhood in the selected city.")


async def _get_stop(db: AsyncSession, tour_id: uuid.UUID, stop_id: uuid.UUID) -> Stop:
    stop = await db.get(Stop, stop_id)
    if stop is None or stop.tour_id != tour_id:  # a stop id from another tour is a 404, not an edit
        raise _api_error(status.HTTP_404_NOT_FOUND, "STOP_NOT_FOUND", "Stop not found.")
    return stop


async def _active_stops(db: AsyncSession, tour_id: uuid.UUID) -> list[Stop]:
    result = await db.execute(
        select(Stop).where(Stop.tour_id == tour_id, Stop.archived_at.is_(None)).order_by(Stop.order_index)
    )
    return list(result.scalars().all())


def _slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "area"


def publish_problems(tour: Tour, stops: list[Stop]) -> list[str]:
    """Everything that stops a walk from being safely live. Empty list = publishable."""
    problems: list[str] = []
    if not stops:
        problems.append("Add at least one stop.")
    if tour.coming_soon:
        points = (tour.route_geojson or {}).get("coordinates") or []
        if len(points) < 2 or not any(p != points[0] for p in points):
            problems.append("Save the verified walking route.")
        if not tour.description or not tour.duration_min or not tour.distance_km or not tour.start_point:
            problems.append("Complete the description, duration, distance and starting point.")
    for stop in stops:
        label = f"Stop {stop.order_index} ({stop.name})"
        if not stop.audio_filename:
            problems.append(f"{label} has no audio.")
        elif resolve_media_file(f"audio/{stop.audio_filename}") is None:
            problems.append(f"{label}: the audio file is missing on the server.")
        if not (-90 <= float(stop.lat) <= 90 and -180 <= float(stop.lng) <= 180):
            problems.append(f"{label} has an invalid location.")
    if tour.quest_definitions:
        try:
            quests = [QuestDefinition.model_validate(q) for q in tour.quest_definitions]
            validate_quest_set(quests, {s.id for s in stops})
            if any(q.kind == "historical_photo" and q.historical_reference is None for q in quests):
                problems.append("Historical photo quests require licensed reference images before publishing.")
        except ValueError:
            problems.append("Review quest definitions and their active checkpoints.")
    if tour.preview_audio_filename and resolve_media_file(f"audio/{tour.preview_audio_filename}") is None:
        problems.append("The preview audio file is missing on the server.")
    return problems


async def _reference_problems(db: AsyncSession, tour: Tour) -> list[str]:
    try:
        quests = [QuestDefinition.model_validate(q) for q in tour.quest_definitions]
    except ValueError:
        return []  # publish_problems already reports invalid definitions.
    ids = {q.historical_reference.image_id for q in quests if q.historical_reference}
    if not ids:
        return []
    available = set((await db.execute(select(QuestReference.id).where(QuestReference.id.in_(ids)))).scalars())
    return ["One or more historical reference images are missing."] if ids - available else []


async def _guard_published(db: AsyncSession, tour: Tour) -> None:
    """A live walk must never be edited into a broken state. Raising rolls the whole request back."""
    if not tour.is_published:
        return
    await db.flush()
    problems = publish_problems(tour, await _active_stops(db, tour.id)) + await _reference_problems(db, tour)
    if problems:
        raise _api_error(
            status.HTTP_409_CONFLICT,
            "WOULD_BREAK_PUBLISHED_TOUR",
            "This change would leave a live walk incomplete: " + " ".join(problems),
        )


def _bump(tour: Tour) -> None:
    """Tells walker apps there is new content to download."""
    tour.content_version = (tour.content_version or 1) + 1


async def _stop_count(db: AsyncSession, tour_id: uuid.UUID) -> int:
    return (
        await db.execute(select(func.count()).select_from(Stop).where(Stop.tour_id == tour_id, Stop.archived_at.is_(None)))
    ).scalar_one()


async def _detail(db: AsyncSession, tour: Tour) -> TourDetail:
    detail = TourDetail.model_validate(tour)
    detail.stop_count = await _stop_count(db, tour.id)
    return detail


# ---------------------------------------------------------------- neighbourhoods


@router.post("/neighbourhoods", response_model=NeighbourhoodOut, status_code=status.HTTP_201_CREATED)
async def create_neighbourhood(
    body: NeighbourhoodCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    await _write_limit(admin)
    slug = body.slug or _slugify(body.name)
    clash = await db.execute(
        select(Neighbourhood.id).where((Neighbourhood.slug == slug) | ((Neighbourhood.name == body.name) & (Neighbourhood.city == body.city)))
    )
    if clash.first() is not None:
        raise _api_error(status.HTTP_409_CONFLICT, "NEIGHBOURHOOD_EXISTS", "A neighbourhood with this name or slug already exists.")
    hood = Neighbourhood(**body.model_dump(exclude={"slug"}), slug=slug)
    db.add(hood)
    await db.flush()
    audit.record(db, admin, request, "neighbourhood.create", "neighbourhood", hood.id, name=hood.name)
    await db.commit()
    await db.refresh(hood)
    return NeighbourhoodOut.model_validate(hood)


@router.put("/neighbourhoods/{hood_id}", response_model=NeighbourhoodOut)
async def update_neighbourhood(
    hood_id: uuid.UUID,
    body: NeighbourhoodUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    await _write_limit(admin)
    hood = await db.get(Neighbourhood, hood_id)
    if hood is None:
        raise _api_error(status.HTTP_404_NOT_FOUND, "NEIGHBOURHOOD_NOT_FOUND", "Neighbourhood not found.")
    changes = body.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(hood, field, value)
    audit.record(db, admin, request, "neighbourhood.update", "neighbourhood", hood.id, fields=sorted(changes))
    await db.commit()
    await db.refresh(hood)
    return NeighbourhoodOut.model_validate(hood)


# ---------------------------------------------------------------- tours


@router.get("/tours", response_model=list[AdminTourSummary])
async def list_tours(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    include_archived: bool = Query(default=False),
    db: AsyncSession = Depends(get_db),
):
    """Walks including drafts; archived records are opt-in."""
    counts = (
        select(Stop.tour_id, func.count(Stop.id).label("n")).where(Stop.archived_at.is_(None)).group_by(Stop.tour_id).subquery()
    )
    rows = (
        await db.execute(
            select(Tour, func.coalesce(counts.c.n, 0))
            .outerjoin(counts, counts.c.tour_id == Tour.id)
            .where(True if include_archived else Tour.archived_at.is_(None))
            .order_by(Tour.updated_at.desc(), Tour.id)
            .limit(limit)
            .offset(offset)
        )
    ).unique().all()
    out = []
    for tour, n in rows:
        item = AdminTourSummary.model_validate(tour)
        item.stop_count = n
        out.append(item)
    return out


@router.get("/tours/{tour_id}", response_model=AdminTourFull)
async def get_tour_full(tour_id: uuid.UUID, db: AsyncSession = Depends(get_db)):
    tour = await _get_tour(db, tour_id)
    await db.refresh(tour)  # may be expired after a commit earlier in the same request
    all_stops = (
        await db.execute(select(Stop).where(Stop.tour_id == tour_id).order_by(Stop.archived_at.is_not(None), Stop.order_index))
    ).scalars().all()
    active = [s for s in all_stops if s.archived_at is None]
    summary = AdminTourSummary.model_validate(tour)
    return AdminTourFull(
        **summary.model_dump(exclude={"stop_count"}),
        description=tour.description,
        cover_image=tour.cover_image,
        gallery_images=tour.gallery_images,
        neighbourhood_id=tour.neighbourhood_id,
        duration_min=tour.duration_min,
        distance_km=tour.distance_km,
        is_free=tour.is_free,
        is_featured=tour.is_featured,
        theme=tour.theme,
        difficulty=tour.difficulty,
        start_point=tour.start_point,
        draft_editable=tour.archived_at is None and not tour.is_published and not await _draft_has_history(db, tour.id),
        recommended_windows=tour.recommended_windows,
        timing_note=tour.timing_note,
        languages=tour.languages,
        route=tour.route_geojson,
        stop_count=len(active),
        stops=[AdminStopOut.model_validate(s) for s in all_stops],
        problems=publish_problems(tour, active) + await _reference_problems(db, tour),
    )


@router.post("/tours", response_model=TourDetail, status_code=status.HTTP_201_CREATED)
async def create_tour(
    body: TourCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    await _write_limit(admin)
    await _require_neighbourhood(db, body.neighbourhood_id)
    tour = Tour(**body.model_dump())  # is_published is not settable here: new tours are always drafts
    if body.coming_soon:
        await _validate_draft_details(db, tour, {})
    db.add(tour)
    await db.flush()
    audit.record(db, admin, request, "tour.create", "tour", tour.id, name=tour.name)
    await db.commit()
    await db.refresh(tour)
    return await _detail(db, tour)


@router.put("/tours/{tour_id}", response_model=TourDetail)
async def update_tour(
    tour_id: uuid.UUID,
    body: TourUpdate,
    request: Request,
    draft_version: int | None = Query(default=None, ge=1),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    await _write_limit(admin)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    changes = body.model_dump(exclude_unset=True)
    if any(k in changes and changes[k] is None for k in ("coming_soon", "recommended_windows", "languages")):
        raise _api_error(422, "INVALID_DRAFT_DETAILS", "Visibility, walking windows and languages cannot be null.")
    if tour.is_published and changes.get("coming_soon"):
        raise _api_error(409, "ALREADY_LIVE", "A live walk cannot become a coming-soon preview.")
    if draft_version is not None:
        await _validate_draft_details(db, tour, changes)
    await _require_neighbourhood(db, changes.get("neighbourhood_id"))
    for field, value in changes.items():
        setattr(tour, field, value)
    _bump(tour)
    await _guard_published(db, tour)
    audit.record(db, admin, request, "tour.update", "tour", tour.id, fields=sorted(changes))
    await db.commit()
    await db.refresh(tour)
    return await _detail(db, tour)


@router.put("/tours/{tour_id}/route", response_model=AdminTourFull)
async def set_route(
    tour_id: uuid.UUID,
    body: RouteIn,
    request: Request,
    draft_version: int | None = Query(default=None, ge=1),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Store the walked line (GeoJSON LineString) with the tour; the app draws this instead of asking a router."""
    await _write_limit(admin)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    if draft_version is not None and not any(p != body.coordinates[0] for p in body.coordinates):
        raise _api_error(422, "INVALID_ROUTE", "The route must contain at least two different points.")
    tour.route_geojson = body.model_dump()
    _bump(tour)
    audit.record(db, admin, request, "tour.route.set", "tour", tour.id, points=len(body.coordinates))
    await db.commit()
    return await get_tour_full(tour_id, db)


@router.post("/tours/{tour_id}/publish", response_model=TourDetail)
async def publish_tour(
    tour_id: uuid.UUID,
    request: Request,
    draft_version: int | None = Query(default=None, ge=1),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    await _write_limit(admin)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    if draft_version is not None:
        await _validate_draft_details(db, tour, {})
    stops = await _active_stops(db, tour.id)
    problems = publish_problems(tour, stops) + await _reference_problems(db, tour)
    if problems:
        code = "NO_STOPS" if not stops else "NOT_PUBLISHABLE"
        raise _api_error(status.HTTP_400_BAD_REQUEST, code, " ".join(problems))

    first_publish = not tour.is_published
    if first_publish:
        tour.is_published = True
        tour.coming_soon = False
        await notifications.tour_published(db, tour)
    _bump(tour)
    audit.record(db, admin, request, "tour.publish", "tour", tour.id, version=tour.content_version, first=first_publish)
    await db.commit()
    await db.refresh(tour)
    return await _detail(db, tour)


@router.post("/tours/{tour_id}/unpublish", response_model=TourDetail)
async def unpublish_tour(
    tour_id: uuid.UUID,
    request: Request,
    draft_version: int | None = Query(default=None, ge=1),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Hides a walk from the catalogue and from new downloads. Existing purchases are untouched."""
    await _write_limit(admin)
    tour = await _get_tour_for_write(db, tour_id)
    if draft_version is not None:
        if not tour.is_published or tour.content_version != draft_version:
            raise _api_error(409, "DRAFT_VERSION_MISMATCH", "Publication state changed. Reload the walk.")
        # Booking and session creation hold a shared lock on this same tour row.
        if await db.scalar(select(Purchase.id).where(Purchase.tour_id == tour_id).limit(1)) is not None or await db.scalar(select(TourSession.id).where(TourSession.tour_id == tour_id).limit(1)) is not None:
            raise _api_error(409, "WALK_HAS_HISTORY", "This walk has purchases or sessions and cannot be withdrawn in the studio.")
        _bump(tour)
    tour.is_published = False
    audit.record(db, admin, request, "tour.unpublish", "tour", tour.id)
    await db.commit()
    await db.refresh(tour)
    return await _detail(db, tour)


async def _catalogue_lock(db: AsyncSession, tour_id: uuid.UUID, version: int) -> Tour:
    result = await db.execute(select(Tour).where(Tour.id == tour_id).with_for_update(of=Tour)
                              .execution_options(populate_existing=True))
    tour = result.unique().scalar_one_or_none()
    if tour is None:
        raise _api_error(404, "TOUR_NOT_FOUND", "Tour not found.")
    if tour.content_version != version:
        raise _api_error(409, "DRAFT_VERSION_MISMATCH", "Walk changed. Reload before continuing.")
    return tour


@router.post("/tours/{tour_id}/archive", response_model=AdminTourFull)
async def archive_tour(tour_id: uuid.UUID, request: Request,
                       draft_version: int = Query(ge=1), db: AsyncSession = Depends(get_db),
                       admin: User = Depends(get_current_admin)):
    """Remove from discovery and new purchases while preserving existing entitlements."""
    await _write_limit(admin)
    tour = await _catalogue_lock(db, tour_id, draft_version)
    if tour.archived_at is not None:
        raise _api_error(409, "WALK_ARCHIVED", "Walk is already archived.")
    tour.archived_at = datetime.now(timezone.utc)
    # Visibility is not a content version change; existing download/session pins remain valid.
    audit.record(db, admin, request, "tour.archive", "tour", tour.id)
    await db.commit()
    return await get_tour_full(tour_id, db)


@router.post("/tours/{tour_id}/restore", response_model=AdminTourFull)
async def restore_tour(tour_id: uuid.UUID, request: Request,
                       draft_version: int = Query(ge=1), db: AsyncSession = Depends(get_db),
                       admin: User = Depends(get_current_admin)):
    """Restore a listing explicitly, without modifying its original content."""
    await _write_limit(admin)
    tour = await _catalogue_lock(db, tour_id, draft_version)
    if tour.archived_at is None:
        raise _api_error(409, "WALK_NOT_ARCHIVED", "Walk is not archived.")
    if tour.is_published:
        problems = publish_problems(tour, await _active_stops(db, tour.id)) + await _reference_problems(db, tour)
        if problems:
            raise _api_error(409, "NOT_PUBLISHABLE", " ".join(problems))
    tour.archived_at = None
    audit.record(db, admin, request, "tour.restore", "tour", tour.id)
    await db.commit()
    return await get_tour_full(tour_id, db)


@router.post("/tours/{tour_id}/copy-draft", response_model=TourDetail, status_code=201)
async def copy_tour_draft(tour_id: uuid.UUID, request: Request,
                          draft_version: int = Query(ge=1), db: AsyncSession = Depends(get_db),
                          admin: User = Depends(get_current_admin)):
    """Copy active content to a new unpublished draft; never mutate sold content."""
    await _write_limit(admin)
    source = await _catalogue_lock(db, tour_id, draft_version)
    fields = ("name", "description", "city", "neighbourhood_id", "cover_image", "duration_min",
              "distance_km", "is_featured", "gallery_images", "includes", "languages", "preview_audio_filename",
              "preview_audio_title", "theme", "difficulty", "start_point", "tags", "route_geojson",
              "price_paise", "is_free", "recommended_windows", "timing_note")
    draft = Tour(**{key: deepcopy(getattr(source, key)) for key in fields}, is_published=False, coming_soon=False)
    db.add(draft)
    await db.flush()
    source_stops = await _active_stops(db, source.id)
    try:
        source_quests = [QuestDefinition.model_validate(q) for q in source.quest_definitions]
        validate_quest_set(source_quests, {s.id for s in source_stops})
    except ValueError as exc:
        raise _api_error(409, "INVALID_QUEST_SET", "Resolve invalid source quests before copying.") from exc
    stop_map = {}
    for stop in source_stops:
        stop_map[stop.id] = uuid.uuid4()
        keys = ("order_index", "name", "narrative_text", "lat", "lng", "trigger_radius_m", "audio_filename", "blurb", "icon")
        db.add(Stop(id=stop_map[stop.id], tour_id=draft.id, **{key: getattr(stop, key) for key in keys}))
    draft.quest_definitions = [
        q.model_dump(mode="json") | {"id": str(uuid.uuid4()), "stop_id": str(stop_map[q.stop_id])}
        for q in source_quests
    ]
    audit.record(db, admin, request, "tour.copy_draft", "tour", draft.id, source_tour_id=str(source.id))
    await db.commit()
    await db.refresh(draft)
    return await _detail(db, draft)


# ---------------------------------------------------------------- stops


@router.post("/tours/{tour_id}/stops", response_model=StopOut, status_code=status.HTTP_201_CREATED)
async def add_stop(
    tour_id: uuid.UUID,
    body: StopCreate,
    request: Request,
    draft_version: int | None = Query(default=None, ge=1),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    await _write_limit(admin)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    active = await _active_stops(db, tour_id)
    data = body.model_dump()
    if draft_version is not None:
        if not body.name.strip() or body.audio_filename is not None or body.order_index is not None:
            raise _api_error(422, "INVALID_DRAFT_STOP", "Use a stop name and upload narration separately.")
        if len(active) >= 200:
            raise _api_error(409, "STOP_LIMIT", "A draft may have at most 200 active stops.")
    if data["order_index"] is None:
        data["order_index"] = (active[-1].order_index + 1) if active else 1
    elif any(s.order_index == data["order_index"] for s in active):
        raise _api_error(status.HTTP_409_CONFLICT, "ORDER_TAKEN", "A stop already has that position. Reorder instead.")
    stop = Stop(tour_id=tour_id, **data)
    db.add(stop)
    await db.flush()
    _bump(tour)
    await _guard_published(db, tour)
    audit.record(db, admin, request, "stop.create", "stop", stop.id, tour_id=str(tour_id), name=stop.name)
    await db.commit()
    await db.refresh(stop)
    return stop


@router.put("/tours/{tour_id}/stops/order", response_model=list[AdminStopOut])
async def reorder_stops(
    tour_id: uuid.UUID,
    body: StopOrder,
    request: Request,
    draft_version: int | None = Query(default=None, ge=1),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Send ALL active stop ids in the new order. Anything missing, extra or repeated is rejected."""
    await _write_limit(admin)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    active = await _active_stops(db, tour_id)
    if len(set(body.stop_ids)) != len(body.stop_ids) or set(body.stop_ids) != {s.id for s in active}:
        raise _api_error(status.HTTP_400_BAD_REQUEST, "ORDER_MISMATCH", "Send every current stop exactly once.")
    by_id = {s.id: s for s in active}
    # Two passes so the unique (tour, position) index is never violated mid-way.
    for i, sid in enumerate(body.stop_ids):
        by_id[sid].order_index = 10_000 + i
    await db.flush()
    for i, sid in enumerate(body.stop_ids, start=1):
        by_id[sid].order_index = i
    _bump(tour)
    audit.record(db, admin, request, "stop.reorder", "tour", tour_id)
    await db.commit()
    return [AdminStopOut.model_validate(by_id[sid]) for sid in body.stop_ids]


@router.put("/tours/{tour_id}/stops/{stop_id}", response_model=AdminStopOut)
async def update_stop(
    tour_id: uuid.UUID,
    stop_id: uuid.UUID,
    body: StopUpdate,
    request: Request,
    draft_version: int | None = Query(default=None, ge=1),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    await _write_limit(admin)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    stop = await _get_stop(db, tour_id, stop_id)
    changes = body.model_dump(exclude_unset=True)
    if draft_version is not None:
        if stop.archived_at is not None:
            raise _api_error(409, "STOP_ARCHIVED", "Restore the stop before editing.")
        if "name" in changes and not (changes["name"] or "").strip():
            raise _api_error(422, "INVALID_DRAFT_STOP", "A stop name is required.")
    for field, value in changes.items():
        if value is None and field in {"name", "lat", "lng", "trigger_radius_m"}:
            raise _api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "INVALID_FIELD", f"{field} cannot be empty.")
        setattr(stop, field, value)
    _bump(tour)
    await _guard_published(db, tour)
    audit.record(db, admin, request, "stop.update", "stop", stop.id, tour_id=str(tour_id), fields=sorted(changes))
    await db.commit()
    await db.refresh(stop)
    return AdminStopOut.model_validate(stop)


@router.post("/tours/{tour_id}/stops/{stop_id}/archive", response_model=AdminStopOut)
async def archive_stop(
    tour_id: uuid.UUID,
    stop_id: uuid.UUID,
    request: Request,
    draft_version: int | None = Query(default=None, ge=1),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Removes a stop from the walk without deleting it; past sessions still reference it."""
    await _write_limit(admin)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    stop = await _get_stop(db, tour_id, stop_id)
    if draft_version is not None and stop.archived_at is not None:
        raise _api_error(409, "STOP_ARCHIVED", "This stop is already archived.")
    if stop.archived_at is None:
        if any(quest.get("stop_id") == str(stop_id) for quest in tour.quest_definitions):
            raise _api_error(409, "STOP_HAS_QUESTS", "Move or remove this checkpoint's quests before archiving it.")
        stop.archived_at = func.now()
        await db.flush()
        # close the gap so positions stay 1..n
        for i, s in enumerate(await _active_stops(db, tour_id), start=1):
            if s.order_index != i:
                s.order_index = i
        _bump(tour)
        await _guard_published(db, tour)
        audit.record(db, admin, request, "stop.archive", "stop", stop.id, tour_id=str(tour_id))
    await db.commit()
    await db.refresh(stop)
    return AdminStopOut.model_validate(stop)


@router.post("/tours/{tour_id}/stops/{stop_id}/restore", response_model=AdminStopOut)
async def restore_stop(
    tour_id: uuid.UUID,
    stop_id: uuid.UUID,
    request: Request,
    draft_version: int | None = Query(default=None, ge=1),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Brings an archived stop back at the end of the walk; reorder afterwards if needed."""
    await _write_limit(admin)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    stop = await _get_stop(db, tour_id, stop_id)
    if draft_version is not None and stop.archived_at is None:
        raise _api_error(409, "STOP_ACTIVE", "This stop is already active.")
    if stop.archived_at is not None:
        active = await _active_stops(db, tour_id)
        if draft_version is not None and len(active) >= 200:
            raise _api_error(409, "STOP_LIMIT", "A draft may have at most 200 active stops.")
        stop.order_index = (active[-1].order_index + 1) if active else 1
        stop.archived_at = None
        _bump(tour)
        await _guard_published(db, tour)
        audit.record(db, admin, request, "stop.restore", "stop", stop.id, tour_id=str(tour_id))
    await db.commit()
    await db.refresh(stop)
    return AdminStopOut.model_validate(stop)


@router.post("/tours/{tour_id}/stops/{stop_id}/audio", response_model=AdminStopOut, status_code=status.HTTP_201_CREATED)
async def upload_stop_audio(
    tour_id: uuid.UUID,
    stop_id: uuid.UUID,
    request: Request,
    file: UploadFile = File(...),
    draft_version: int | None = Query(default=None, ge=1),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Attach an audio-only narration to a stop. The server names the file; nothing from the client reaches the path."""
    await throttle(f"admin-upload:{admin.id}", settings.ADMIN_UPLOAD_LIMIT_PER_MINUTE)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    stop = await _get_stop(db, tour_id, stop_id)
    if draft_version is not None and stop.archived_at is not None:
        raise _api_error(409, "STOP_ARCHIVED", "Restore the stop before uploading audio.")
    try:
        stored, size = await save_narration(file, f"tours/{tour_id}", stem=f"{stop_id}-{secrets.token_hex(6)}")
    except UploadRejected as exc:
        raise _api_error(exc.status_code, exc.code, exc.message) from exc
    previous = stop.audio_filename
    stop.audio_filename = stored
    _bump(tour)
    audit.record(db, admin, request, "stop.audio.upload", "stop", stop.id, tour_id=str(tour_id), size_bytes=size, replaced=previous)
    await db.commit()  # old file is kept on disk (orphaned) so a rollback or a stale app never loses audio
    await db.refresh(stop)
    return AdminStopOut.model_validate(stop)


@router.delete("/tours/{tour_id}/stops/{stop_id}/audio", response_model=AdminStopOut)
async def remove_stop_audio(
    tour_id: uuid.UUID,
    stop_id: uuid.UUID,
    request: Request,
    draft_version: int = Query(ge=1),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Detach a draft stop's narration without deleting the stored media."""
    await _write_limit(admin)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    stop = await _get_stop(db, tour_id, stop_id)
    if stop.archived_at is not None:
        raise _api_error(409, "STOP_ARCHIVED", "Restore the stop before removing audio.")
    if not stop.audio_filename:
        raise _api_error(409, "AUDIO_NOT_FOUND", "No narration is attached.")
    previous = stop.audio_filename
    stop.audio_filename = None
    _bump(tour)
    audit.record(db, admin, request, "stop.audio.remove", "stop", stop.id,
                 tour_id=str(tour.id), previous=previous)
    await db.commit()
    await db.refresh(stop)
    return AdminStopOut.model_validate(stop)


@router.get("/tours/{tour_id}/stops/{stop_id}/audio", response_class=FileResponse,
            responses={200: {"content": {"audio/mpeg": {}}}})
async def preview_stop_audio(
    tour_id: uuid.UUID,
    stop_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
):
    """Authenticated admin narration preview; no permanent public URL is issued."""
    stop = await _get_stop(db, tour_id, stop_id)
    path = resolve_media_file(f"audio/{stop.audio_filename}") if stop.audio_filename else None
    if path is None:
        raise _api_error(404, "AUDIO_NOT_FOUND", "No narration is attached.")
    if os.path.getsize(path) > settings.MAX_AUDIO_UPLOAD_BYTES:
        raise _api_error(413, "FILE_TOO_LARGE", "Narration exceeds the preview size limit.")
    return FileResponse(path, media_type="audio/mpeg", headers={"Cache-Control": "private, no-store"})


# Photos use sequential gallery slots; deletion compacts the gallery.
PhotoSlot = Literal["cover", "gallery-1", "gallery-2", "gallery-3"]


def _photo_at(tour: Tour, slot: PhotoSlot) -> str | None:
    if slot == "cover":
        return tour.cover_image
    index = int(slot[-1]) - 1
    return tour.gallery_images[index] if index < len(tour.gallery_images) else None


def _set_photo(tour: Tour, slot: PhotoSlot, value: str | None) -> None:
    if slot == "cover":
        tour.cover_image = value
        return
    index = int(slot[-1]) - 1
    gallery = list(tour.gallery_images)
    if index > len(gallery) or (index == len(gallery) and value is None):
        raise _api_error(422, "INVALID_PHOTO_SLOT", "Fill gallery slots in order.")
    if value is None:
        gallery.pop(index)
    elif index == len(gallery):
        gallery.append(value)
    else:
        gallery[index] = value
    tour.gallery_images = gallery


@router.put("/tours/{tour_id}/photos/{slot}", response_model=AdminTourFull)
async def upload_walk_photo(tour_id: uuid.UUID, slot: PhotoSlot, request: Request,
                            draft_version: int = Query(ge=1), file: UploadFile = File(...),
                            db: AsyncSession = Depends(get_db), admin: User = Depends(get_current_admin)):
    await throttle(f"admin-upload:{admin.id}", settings.ADMIN_UPLOAD_LIMIT_PER_MINUTE)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    if slot != "cover" and int(slot[-1]) - 1 > len(tour.gallery_images):
        raise _api_error(422, "INVALID_PHOTO_SLOT", "Fill gallery slots in order.")
    previous = _photo_at(tour, slot)
    try:
        stored, size = await save_photo(file, tour_id)
    except UploadRejected as exc:
        raise _api_error(exc.status_code, exc.code, exc.message) from exc
    _set_photo(tour, slot, stored)
    _bump(tour)
    audit.record(db, admin, request, "tour.photo.upload", "tour", tour.id, slot=slot, size_bytes=size, replaced=previous)
    await db.commit()
    return await get_tour_full(tour_id, db)


@router.delete("/tours/{tour_id}/photos/{slot}", response_model=AdminTourFull)
async def remove_walk_photo(tour_id: uuid.UUID, slot: PhotoSlot, request: Request,
                            draft_version: int = Query(ge=1), db: AsyncSession = Depends(get_db),
                            admin: User = Depends(get_current_admin)):
    await _write_limit(admin)
    tour = await _get_tour_for_write(db, tour_id, draft_version)
    previous = _photo_at(tour, slot)
    if not previous:
        raise _api_error(404, "PHOTO_NOT_FOUND", "No photo is attached.")
    _set_photo(tour, slot, None)
    _bump(tour)
    audit.record(db, admin, request, "tour.photo.remove", "tour", tour.id, slot=slot, removed=previous)
    await db.commit()  # immutable files can be shared by copies; retain them
    return await get_tour_full(tour_id, db)


@router.get("/tours/{tour_id}/photos/{slot}", response_class=FileResponse,
            responses={200: {"content": {"image/jpeg": {}, "image/webp": {}}}})
async def preview_walk_photo(tour_id: uuid.UUID, slot: PhotoSlot, db: AsyncSession = Depends(get_db)):
    tour = await _get_tour(db, tour_id)
    value = _photo_at(tour, slot)
    media_type = managed_photo_type(value)
    path = resolve_media_file(f"images/{value}") if media_type else None
    if path is None:
        raise _api_error(404, "PHOTO_NOT_FOUND", "No managed photo is attached.")
    return FileResponse(path, media_type=media_type, headers={"Cache-Control": "private, no-store"})


# ---------------------------------------------------------------- legacy upload (kept for the seed/CLI flow)


@router.post("/audio/upload", status_code=status.HTTP_201_CREATED)
async def upload_audio(
    request: Request,
    file: UploadFile = File(...),
    subfolder: str = Query(default="general", pattern=r"^[a-z0-9-]{1,60}$"),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Upload an MP3 into a neighbourhood folder. Prefer the per-stop upload; this keeps old tooling working.

    The folder must be lowercase letters, digits and hyphens; the file name must be [a-zA-Z0-9_-]+.mp3.
    Size, content type (magic bytes) and location are enforced by the shared upload helper."""
    await throttle(f"admin-upload:{admin.id}", settings.ADMIN_UPLOAD_LIMIT_PER_MINUTE)
    name = (file.filename or "").rsplit("/", 1)[-1]
    if not re.fullmatch(r"[a-zA-Z0-9_-]+\.mp3", name):
        raise _api_error(status.HTTP_400_BAD_REQUEST, "INVALID_FILENAME", "Filename must match [a-zA-Z0-9_-]+.mp3.")
    try:
        stored, size = await save_mp3(file, subfolder, stem=name[: -len(".mp3")])
    except UploadRejected as exc:
        raise _api_error(exc.status_code, exc.code, exc.message) from exc
    audit.record(db, admin, request, "audio.upload", "audio", stored, size_bytes=size)
    await db.commit()
    return {"filename": stored, "size_bytes": size}  # the server's disk path is not returned


# ---------------------------------------------------------------- support / reporting


@router.get("/purchases", response_model=list[PurchaseOut])
async def list_purchases(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(Purchase).order_by(Purchase.created_at.desc()).limit(limit).offset(offset))
    return result.scalars().all()


@router.post("/sessions/{session_id}/reset", status_code=status.HTTP_204_NO_CONTENT)
async def reset_session(
    session_id: uuid.UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Support tool for GPS-trigger-bug recovery (Business Rules §4) — resets
    progress on a stuck session without requiring the user to repurchase."""
    await _write_limit(admin)
    session = await db.get(TourSession, session_id)
    if session is None:
        raise _api_error(status.HTTP_404_NOT_FOUND, "SESSION_NOT_FOUND", "Session not found.")

    session.stops_visited = 0
    session.completed = False
    session.completed_at = None
    session.is_resumable = True

    if session.purchase_id is not None:
        purchase = await db.get(Purchase, session.purchase_id)
        if purchase is not None:
            purchase.is_locked = False
            purchase.locked_at = None

    audit.record(db, admin, request, "session.reset", "session", session.id)
    await db.commit()


@router.get("/audit", response_model=list[AuditOut])
async def list_audit(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    entity_type: str | None = Query(default=None, max_length=40),
    db: AsyncSession = Depends(get_db),
):
    q = select(AdminAuditLog).order_by(AdminAuditLog.created_at.desc()).limit(limit).offset(offset)
    if entity_type:
        q = q.where(AdminAuditLog.entity_type == entity_type)
    return (await db.execute(q)).scalars().all()

