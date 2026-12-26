import uuid
from collections import defaultdict
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.dependencies import get_current_user, get_current_user_optional
from app.models import Neighbourhood, Purchase, Stop, Tour, TourLike, TourRating, TourSession, User
from app.schemas.tour import StopPreview, StopWithAudio, TourDetail, TourListItem, TourPackage
from app.services.catalog import rating_stats, to_list_items
from app.services.images import catalog_photo_url
from app.services.content_versions import capture_current, get_manifest
from app.routers.media import resolve_media_file

router = APIRouter(prefix="/tours", tags=["tours"])

# Shared with purchases.py via import — single source of truth for the copy
# shown when a device-binding conflict is detected.
_BOUND_TO_OTHER_DEVICE_MSG = (
    "This walk is set up on another device. Move it to this device from My Bookings "
    "(you can do this once every 30 days)."
)


def _api_error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"error": {"code": code, "message": message}})


async def _user_status_for_tour(db: AsyncSession, user: User | None, tour: Tour) -> str:
    """not_purchased | purchased | in_progress | completed_locked — per Feature
    Spec 1 licensing rules. Free tours skip the purchase gate but still track
    walk progress."""
    if not tour.is_free:
        if user is None:
            return "not_purchased"
        result = await db.execute(
            select(Purchase).where(
                Purchase.user_id == user.id,
                Purchase.tour_id == tour.id,
                Purchase.status == "completed",
            )
        )
        if result.scalar_one_or_none() is None:
            return "not_purchased"

    if user is None:
        return "purchased"

    session_result = await db.execute(
        select(TourSession)
        .where(TourSession.user_id == user.id, TourSession.tour_id == tour.id)
        .order_by(TourSession.started_at.desc())
    )
    session = session_result.scalars().first()
    if session is None:
        return "purchased"
    return "completed_locked" if session.completed else "in_progress"


async def _like_count(db: AsyncSession, tour_id: uuid.UUID) -> int:
    result = await db.execute(select(func.count(TourLike.user_id)).where(TourLike.tour_id == tour_id))
    return result.scalar_one()


SortKey = Literal["newest", "price_asc", "price_desc", "duration", "popular", "rating"]


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@router.get("", response_model=list[TourListItem])
async def list_tours(
    city: str = Query(default="Bangalore"),
    q: str | None = Query(default=None, max_length=100, description="Search name, description, neighbourhood"),
    neighbourhood: list[str] = Query(default=[], description="Neighbourhood slug or id; repeat to allow several"),
    theme: list[str] = Query(default=[], description="Theme(s), e.g. Heritage; repeat to allow several"),
    min_duration: int | None = Query(default=None, ge=0, description="minutes"),
    max_duration: int | None = Query(default=None, ge=0, description="minutes"),
    free: bool | None = Query(default=None, description="true = only free tours, false = only paid"),
    min_price: int | None = Query(default=None, ge=0, description="paise"),
    max_price: int | None = Query(default=None, ge=0, description="paise"),
    sort: SortKey = Query(default="newest"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User | None = Depends(get_current_user_optional),
):
    stmt = select(Tour).where(Tour.city == city, Tour.archived_at.is_(None), or_(Tour.is_published.is_(True), Tour.coming_soon.is_(True)))

    if q and q.strip():
        like = f"%{_escape_like(q.strip())}%"
        stmt = stmt.where(
            or_(
                Tour.name.ilike(like, escape="\\"),
                Tour.description.ilike(like, escape="\\"),
                Tour.neighbourhood.has(Neighbourhood.name.ilike(like, escape="\\")),
            )
        )
    if neighbourhood:
        ids, slugs = [], []
        for value in neighbourhood:
            try:
                ids.append(uuid.UUID(value))
            except ValueError:
                slugs.append(value)
        stmt = stmt.where(
            or_(Tour.neighbourhood_id.in_(ids), Tour.neighbourhood.has(Neighbourhood.slug.in_(slugs)))
        )
    if theme:
        stmt = stmt.where(Tour.theme.in_(theme))
    if min_duration is not None:
        stmt = stmt.where(Tour.duration_min >= min_duration)
    if max_duration is not None:
        stmt = stmt.where(Tour.duration_min <= max_duration)
    if free is True:
        stmt = stmt.where(Tour.is_free.is_(True))
    elif free is False:
        stmt = stmt.where(Tour.is_free.is_(False))
    if min_price is not None:
        stmt = stmt.where(Tour.price_paise >= min_price)
    if max_price is not None:
        stmt = stmt.where(Tour.price_paise <= max_price)

    if sort == "price_asc":
        order = [Tour.price_paise.asc()]
    elif sort == "price_desc":
        order = [Tour.price_paise.desc()]
    elif sort == "duration":
        order = [Tour.duration_min.asc().nulls_last()]
    elif sort == "popular":
        likes = select(func.count()).where(TourLike.tour_id == Tour.id).correlate(Tour).scalar_subquery()
        order = [likes.desc()]
    elif sort == "rating":
        avg = select(func.avg(TourRating.rating)).where(TourRating.tour_id == Tour.id).correlate(Tour).scalar_subquery()
        order = [avg.desc().nulls_last()]
    else:
        order = [Tour.created_at.desc()]
    stmt = stmt.order_by(*order, Tour.id).limit(limit).offset(offset)

    tours = (await db.execute(stmt)).scalars().unique().all()
    return await to_list_items(db, current_user, tours)


@router.get("/featured", response_model=list[TourListItem])
async def featured_tours(
    city: str = Query(default="Bangalore"),
    limit: int = Query(default=10, ge=1, le=20),
    db: AsyncSession = Depends(get_db),
    current_user: User | None = Depends(get_current_user_optional),
):
    """The "Featured walks" carousel on Explore."""
    result = await db.execute(
        select(Tour)
        .where(Tour.city == city, Tour.archived_at.is_(None), or_(Tour.is_published.is_(True), Tour.coming_soon.is_(True)), Tour.is_featured.is_(True))
        .order_by(Tour.created_at.desc(), Tour.id)
        .limit(limit)
    )
    return await to_list_items(db, current_user, result.scalars().unique().all())


@router.get("/local-rehearsal", include_in_schema=False)
async def local_rehearsal(response: Response, db: AsyncSession = Depends(get_db)):
    """Explicitly opted-in development rehearsal; never purchases or writes history."""
    name = settings.DEV_WALK_PREVIEW.strip()
    if settings.ENVIRONMENT != "development" or not settings.MOCK_PAYMENTS or not name:
        raise _api_error(404, "TOUR_NOT_FOUND", "Walk rehearsal is disabled.")
    response.headers["Cache-Control"] = "no-store"
    result = await db.execute(select(Tour).where(
        func.lower(Tour.name) == name.lower(), Tour.archived_at.is_(None)
    ).order_by(Tour.created_at.desc(), Tour.id))
    tours = result.scalars().unique().all()
    stops_by_tour = defaultdict(list)
    if tours:
        for stop in (await db.execute(select(Stop).where(
            Stop.tour_id.in_([tour.id for tour in tours]), Stop.archived_at.is_(None)
        ).order_by(Stop.tour_id, Stop.order_index))).scalars():
            stops_by_tour[stop.tour_id].append(stop)
    rehearsals = []
    for tour in tours:
        stops = stops_by_tour[tour.id]
        detail = TourDetail.model_validate(tour)
        detail.cover_image = catalog_photo_url(tour.cover_image)
        detail.gallery_images = [catalog_photo_url(photo) for photo in tour.gallery_images]
        detail.stop_count = len(stops)
        detail.stops_preview = [StopPreview.model_validate(stop) for stop in stops]
        # Only expose saved locations and available audio, never draft narration text.
        payload = []
        for stop in stops:
            filename = stop.audio_filename
            audio = _signed_audio_url(filename) if filename and resolve_media_file(f"audio/{filename}") else None
            payload.append({"id": stop.id, "name": stop.name, "lat": float(stop.lat),
                            "lng": float(stop.lng), "trigger_radius_m": stop.trigger_radius_m,
                            "audio_url": audio, "icon": stop.icon})
        rehearsals.append({"detail": detail, "stops": payload, "route": tour.route_geojson})
    return rehearsals


@router.get("/{tour_id}", response_model=TourDetail)
async def get_tour(
    tour_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User | None = Depends(get_current_user_optional),
):
    tour = await db.get(Tour, tour_id)
    if tour is None:
        raise _api_error(404, "TOUR_NOT_FOUND", "Tour not found.")
    if tour.archived_at is not None:
        if current_user is None or not await _archive_entitled(db, tour.id, current_user.id):
            raise _api_error(404, "TOUR_NOT_FOUND", "Tour not found.")
    if not tour.is_published:
        if tour.archived_at is not None or not tour.coming_soon:
            raise _api_error(404, "TOUR_NOT_FOUND", "Tour not found.")
        # An advertised draft exposes only catalogue metadata.
        return TourDetail.model_validate(tour).model_copy(update={"status": "not_purchased", "start_point": None, "preview_audio_title": None,
            "cover_image": catalog_photo_url(tour.cover_image),
            "gallery_images": [catalog_photo_url(photo) for photo in tour.gallery_images]})
    status_ = await _user_status_for_tour(db, current_user, tour)
    like_count = await _like_count(db, tour.id)
    stops = (await db.execute(select(Stop).where(Stop.tour_id == tour.id, Stop.archived_at.is_(None)).order_by(Stop.order_index))).scalars().all()

    detail = TourDetail.model_validate(tour)
    detail.cover_image = catalog_photo_url(tour.cover_image)
    detail.gallery_images = [catalog_photo_url(photo) for photo in tour.gallery_images]
    detail.status = status_
    detail.like_count = like_count
    detail.stop_count = len(stops)
    detail.stops_preview = [StopPreview.model_validate(s) for s in stops]  # teaser fields only
    detail.neighbourhood_description = tour.neighbourhood.description if tour.neighbourhood else None
    if tour.preview_audio_filename:
        detail.preview_audio_url = _signed_audio_url(tour.preview_audio_filename)
    detail.avg_rating, detail.rating_count = (await rating_stats(db, [tour.id])).get(tour.id, (None, 0))
    if current_user is not None:
        mine = await db.get(TourRating, {"user_id": current_user.id, "tour_id": tour.id})
        detail.my_rating = mine.rating if mine else None
        detail.liked_by_me = await db.get(TourLike, {"user_id": current_user.id, "tour_id": tour.id}) is not None

    if current_user is not None and not tour.is_free:
        purchase_result = await db.execute(
            select(Purchase).where(
                Purchase.user_id == current_user.id,
                Purchase.tour_id == tour.id,
                Purchase.status == "completed",
            )
        )
        purchase = purchase_result.scalar_one_or_none()
        if purchase is not None:
            detail.purchase_id = purchase.id

    return detail


async def _archive_entitled(db, tour_id, user_id) -> bool:
    purchased = await db.scalar(select(Purchase.id).where(Purchase.tour_id == tour_id,
        Purchase.user_id == user_id, Purchase.status == "completed").limit(1))
    if purchased is not None:
        return True
    return await db.scalar(select(TourSession.id).where(TourSession.tour_id == tour_id,
        TourSession.user_id == user_id).limit(1)) is not None


@router.get("/{tour_id}/package", response_model=TourPackage)
async def get_tour_package(
    tour_id: uuid.UUID,
    x_device_id: str = Header(..., alias="X-Device-Id"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Stop manifest + signed audio URLs for offline download (Feature Spec 3).
    Requires a completed purchase unless the tour is free. The device header
    is compared against the bound device_id to enforce the one-device-at-a-time
    business rule (Business Rules §3a)."""
    result = await db.execute(select(Tour).where(Tour.id == tour_id)
                              .with_for_update(read=True, of=Tour)
                              .execution_options(populate_existing=True))
    tour = result.unique().scalar_one_or_none()
    if tour is None or not tour.is_published:
        raise _api_error(status.HTTP_404_NOT_FOUND, "TOUR_NOT_FOUND", "Tour not found.")

    if tour.archived_at is not None and not await _archive_entitled(db, tour.id, current_user.id):
        raise _api_error(404, "TOUR_NOT_FOUND", "Tour not found.")

    if not tour.is_free:
        result = await db.execute(
            select(Purchase).where(
                Purchase.user_id == current_user.id,
                Purchase.tour_id == tour.id,
                Purchase.status == "completed",
            )
        )
        purchase = result.scalar_one_or_none()
        if purchase is None:
            raise _api_error(
                status.HTTP_403_FORBIDDEN, "TOUR_NOT_OWNED", "You need to purchase this tour first."
            )
        # Device binding check — only reject if already bound to a *different* device.
        # If unbound (device_id is None), binding happens via /bind-device before
        # the walk starts; this gate just stops a second device from downloading.
        if purchase.device_id is not None and purchase.device_id != x_device_id:
            raise _api_error(
                status.HTTP_409_CONFLICT,
                "BOUND_TO_OTHER_DEVICE",
                _BOUND_TO_OTHER_DEVICE_MSG,
            )

    # An opted-in in-progress session must keep its exact route and stop order.
    # Legacy clients/sessions continue to use the current catalogue version.
    pinned = (await db.execute(select(TourSession.content_version).where(
        TourSession.user_id == current_user.id, TourSession.tour_id == tour.id,
        TourSession.completed.is_(False),
    ).order_by(TourSession.started_at.desc(), TourSession.id.desc()).limit(1))).scalar_one_or_none()
    version = pinned if pinned is not None else tour.content_version
    manifest = await get_manifest(db, tour.id, pinned) if pinned is not None else await capture_current(db, tour)
    stop_payload = [
        StopWithAudio(**{k: v for k, v in stop.items() if k != "audio_filename"},
                      audio_url=_signed_audio_url(stop["audio_filename"]))
        for stop in manifest["stops"]
    ]
    return TourPackage(
        content_version=version,
        route=manifest["route"],
        tour_id=tour.id,
        name=manifest["name"],
        stops=stop_payload,
        signed_url_expires_in=settings.SIGNED_URL_EXPIRE_SECONDS,
    )


from app.core.security import sign_media_path


def _signed_audio_url(audio_filename: str) -> str:
    """Returns a time-limited HMAC-signed URL for the audio file.

    The URL is valid for settings.SIGNED_URL_EXPIRE_SECONDS seconds. The mobile
    app re-fetches the package if the URL has expired (the session TTL should
    be set shorter than the signed URL TTL to avoid mid-walk expiry).
    Swap the BASE_URL prefix for an S3/CDN domain once object storage is live.
    """
    path = f"/media/audio/{audio_filename}"
    qs = sign_media_path(path, settings.SIGNED_URL_EXPIRE_SECONDS)
    return f"{settings.BASE_URL}{path}{qs}"

