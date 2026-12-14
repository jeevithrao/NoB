import uuid
from decimal import Decimal
from typing import Literal, Annotated

from pydantic import BaseModel, Field, field_validator

from app.schemas.common import ORMBase

TourStatus = Literal["not_purchased", "purchased", "in_progress", "completed_locked"]


Difficulty = Literal["Easy", "Moderate", "Hard"]


class NeighbourhoodRef(ORMBase):
    id: uuid.UUID
    name: str
    slug: str
    emoji: str | None = None


class TourListItem(ORMBase):
    id: uuid.UUID
    name: str
    description: str | None
    city: str
    cover_image: str | None
    duration_min: int | None
    distance_km: float | None  # JSON number, not a Decimal string
    price_paise: int
    is_free: bool
    neighbourhood: NeighbourhoodRef | None = None
    is_featured: bool = False
    theme: str | None = None
    difficulty: Difficulty | None = None
    status: TourStatus = "not_purchased"
    like_count: int = 0
    avg_rating: float | None = None
    rating_count: int = 0
    coming_soon: bool = False
    recommended_windows: list[str] = []
    timing_note: str | None = None


class StopPreview(ORMBase):
    """What anyone may see of a stop before buying: no narration, audio or coordinates."""

    order_index: int
    name: str
    blurb: str | None = None
    icon: str | None = None


class TourDetail(TourListItem):
    is_published: bool
    content_version: int = 1
    stop_count: int = 0
    purchase_id: uuid.UUID | None = None
    gallery_images: list[str] = []
    includes: list[str] = []
    languages: list[str] = []
    # Short promotional sample (time-limited signed URL); visible before purchase.
    preview_audio_url: str | None = None
    preview_audio_title: str | None = None
    start_point: str | None = None
    tags: list[str] = []
    neighbourhood_description: str | None = None
    stops_preview: list[StopPreview] = []
    my_rating: int | None = None
    liked_by_me: bool = False


class StopOut(ORMBase):
    id: uuid.UUID
    order_index: int
    name: str
    narrative_text: str | None
    lat: float
    lng: float
    trigger_radius_m: int
    blurb: str | None = None
    icon: str | None = None


class StopWithAudio(StopOut):
    audio_url: str


class TourPackage(BaseModel):
    """What the client downloads for fully-offline playback."""

    tour_id: uuid.UUID
    name: str
    content_version: int = 1
    route: dict | None = None  # GeoJSON LineString the app draws; null until a route is stored
    stops: list[StopWithAudio]
    signed_url_expires_in: int


# ---- Admin create/update ----


def _safe_media_name(v: str | None) -> str | None:
    if v is None:
        return v
    if v.startswith("/") or ".." in v.split("/") or "//" in v or v.endswith("/"):
        raise ValueError("invalid media file name")
    return v


class StopCreate(BaseModel):
    _check_audio = field_validator("audio_filename")(_safe_media_name)

    order_index: int | None = Field(default=None, ge=1, le=500)  # omitted = append at the end
    name: str = Field(min_length=1, max_length=255)
    narrative_text: str | None = Field(default=None, max_length=20000)
    lat: Decimal = Field(ge=-90, le=90)
    lng: Decimal = Field(ge=-180, le=180)
    trigger_radius_m: int = Field(default=30, ge=20, le=500)
    audio_filename: str | None = Field(default=None, max_length=500, pattern=r"^[A-Za-z0-9_\-/.]+$")
    blurb: str | None = Field(default=None, max_length=255)
    icon: str | None = Field(default=None, max_length=16)


WalkingWindow = Annotated[str, Field(min_length=1, max_length=80)]


class TourCreate(BaseModel):
    _check_preview = field_validator("preview_audio_filename")(_safe_media_name)

    name: str = Field(min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=10000)
    city: str = "Bangalore"
    cover_image: str | None = None
    duration_min: int | None = None
    distance_km: Decimal | None = None
    price_paise: int = Field(default=0, ge=0)
    is_free: bool = False
    neighbourhood_id: uuid.UUID | None = None
    is_featured: bool = False
    gallery_images: list[str] = []
    includes: list[str] = []
    languages: list[str] = []
    preview_audio_filename: str | None = None
    preview_audio_title: str | None = Field(default=None, max_length=255)
    theme: str | None = Field(default=None, max_length=50)
    difficulty: Difficulty | None = None
    start_point: str | None = Field(default=None, max_length=255)
    tags: list[str] = []
    coming_soon: bool = False
    recommended_windows: list[WalkingWindow] = Field(default_factory=list, max_length=4)
    timing_note: str | None = Field(default=None, max_length=500)


class TourUpdate(BaseModel):
    _check_preview = field_validator("preview_audio_filename")(_safe_media_name)

    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=10000)
    city: str | None = None
    cover_image: str | None = None
    duration_min: int | None = None
    distance_km: Decimal | None = None
    price_paise: int | None = Field(default=None, ge=0)
    is_free: bool | None = None
    neighbourhood_id: uuid.UUID | None = None
    is_featured: bool | None = None
    gallery_images: list[str] | None = None
    includes: list[str] | None = None
    languages: list[str] | None = None
    preview_audio_filename: str | None = None
    preview_audio_title: str | None = Field(default=None, max_length=255)
    theme: str | None = Field(default=None, max_length=50)
    difficulty: Difficulty | None = None
    start_point: str | None = Field(default=None, max_length=255)
    tags: list[str] | None = None
    coming_soon: bool | None = None
    recommended_windows: list[WalkingWindow] | None = Field(default=None, max_length=4)
    timing_note: str | None = Field(default=None, max_length=500)
