import math
import uuid
from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator

from app.schemas.common import ORMBase
from app.schemas.tour import Difficulty

MAX_ROUTE_POINTS = 5000


class RouteIn(BaseModel):
    """A GeoJSON LineString: {"type": "LineString", "coordinates": [[lng, lat], ...]}."""

    type: str
    coordinates: list[list[float]] = Field(min_length=2, max_length=MAX_ROUTE_POINTS)

    @field_validator("type")
    @classmethod
    def _line(cls, v: str) -> str:
        if v != "LineString":
            raise ValueError("route must be a GeoJSON LineString")
        return v

    @field_validator("coordinates")
    @classmethod
    def _coords(cls, v: list[list[float]]) -> list[list[float]]:
        for pt in v:
            if len(pt) != 2 or not all(math.isfinite(c) for c in pt):
                raise ValueError("each coordinate must be [lng, lat]")
            lng, lat = pt
            if not (-180 <= lng <= 180 and -90 <= lat <= 90):
                raise ValueError("coordinate out of range")
        return v


class StopUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    narrative_text: str | None = Field(default=None, max_length=20000)
    lat: Decimal | None = Field(default=None, ge=-90, le=90)
    lng: Decimal | None = Field(default=None, ge=-180, le=180)
    trigger_radius_m: int | None = Field(default=None, ge=20, le=500)
    blurb: str | None = Field(default=None, max_length=255)
    icon: str | None = Field(default=None, max_length=16)


class StopOrder(BaseModel):
    stop_ids: list[uuid.UUID] = Field(min_length=1, max_length=200)


class AdminStopOut(ORMBase):
    id: uuid.UUID
    order_index: int
    name: str
    narrative_text: str | None
    lat: float
    lng: float
    trigger_radius_m: int
    blurb: str | None = None
    icon: str | None = None
    audio_filename: str | None = None
    archived_at: datetime | None = None


class AdminTourSummary(ORMBase):
    id: uuid.UUID
    name: str
    city: str
    is_published: bool
    content_version: int
    price_paise: int
    updated_at: datetime | None = None
    stop_count: int = 0
    archived_at: datetime | None = None
    coming_soon: bool = False


class AdminTourFull(AdminTourSummary):
    description: str | None = None
    neighbourhood_id: uuid.UUID | None = None
    duration_min: int | None = None
    distance_km: float | None = None
    is_free: bool = False
    is_featured: bool = False
    theme: str | None = None
    difficulty: Difficulty | None = None
    start_point: str | None = None
    cover_image: str | None = None
    gallery_images: list[str] = []
    draft_editable: bool = False
    recommended_windows: list[str] = []
    timing_note: str | None = None
    languages: list[str] = []
    route: dict | None = None
    stops: list[AdminStopOut] = []
    problems: list[str] = []  # what still blocks publishing


class AuditOut(ORMBase):
    id: uuid.UUID
    actor_id: uuid.UUID
    action: str
    entity_type: str
    entity_id: str | None
    details: dict
    ip: str | None
    created_at: datetime
