"""Install playable dummy walks ONLY in the password-preview disposable database.

Run after app.seed_beta. Existing accounts and other catalogues are retained.
Audio is an audible generated tone, not narration; locations are approximate
sample data and must not be used for field navigation.
"""
import asyncio
import math
import struct
import wave
from pathlib import Path

from sqlalchemy import select

from app.config import settings
from app.database import AsyncSessionLocal
from app.models import Neighbourhood, Purchase, Stop, Tour, TourContentVersion, TourSession
from app.seed_beta import APPROVED
from app.seed_data import TOURS

PREFIX = "password-preview"
DEMO_TAG = "Demo only"
SLUGS = ("malleshwaram", "basavanagudi")


def require_disposable_preview() -> None:
    if not (
        settings.ENVIRONMENT == "development"
        and settings.PASSWORD_ONLY_AUTH
        and settings.MOCK_PAYMENTS
        and not settings.EXPOSE_DEV_OTP
        and settings.DATABASE_URL == "postgresql+asyncpg://nob_ci:nob_ci_only@db:5432/nob_ci"
        and settings.DATABASE_URL_SYNC == "postgresql://nob_ci:nob_ci_only@db:5432/nob_ci"
    ):
        raise RuntimeError("Refusing to seed dummy content outside the disposable password preview.")


def write_tone(filename: str, index: int) -> None:
    path = Path(settings.AUDIO_DIR) / filename
    if path.exists():
        return  # Never overwrite uploaded media.
    path.parent.mkdir(parents=True, exist_ok=True)
    rate = 22050
    length = rate * 3
    frequency = 310 + index * 45
    # Gentle fade-in/out avoids sharp clicks.
    samples = b"".join(
        struct.pack("<h", int(5000 * min(1, i / (rate / 10), (length - i) / (rate / 10))
                              * math.sin(2 * math.pi * frequency * i / rate)))
        for i in range(length)
    )
    with wave.open(str(path), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(samples)


async def populate_demo(db) -> None:
    require_disposable_preview()
    approved = {entry[0]: entry for entry in APPROVED}
    samples = {entry["neighbourhood"]: entry for entry in TOURS}
    for slug in SLUGS:
        _, name, description, windows, _ = approved[slug]
        sample = samples[slug]
        tour = await db.scalar(
            select(Tour).join(Neighbourhood, Tour.neighbourhood_id == Neighbourhood.id)
            .where(Neighbourhood.slug == slug, Tour.name == name, Tour.archived_at.is_(None))
            .with_for_update(of=Tour)
        )
        if tour is None:
            raise RuntimeError(f"Missing {name} placeholder. Run app.seed_beta first.")

        preview_file = f"{PREFIX}/{slug}/preview.wav"
        if tour.is_published and DEMO_TAG in tour.tags:
            # Restore generated media if a container was replaced but retain any
            # existing demo walk contents, bookings and sessions.
            write_tone(preview_file, 0)
            for i, _ in enumerate(sample["stops"], 1):
                write_tone(f"{PREFIX}/{slug}/{i:02}.wav", i)
            print(f"Demo already present: {name}")
            continue

        # Replace only the empty placeholder created by the beta initializer.
        # Do not turn an edited or historical walk into a dummy walk.
        if (
            tour.is_published or not tour.coming_soon
            or tour.content_version != 1 or tour.description != description
            or tour.duration_min is not None or tour.distance_km is not None
            or tour.route_geojson is not None or tour.start_point is not None
            or tour.preview_audio_filename is not None
        ):
            raise RuntimeError(f"Refusing to overwrite {name}: it is not an empty beta placeholder.")
        for model in (Stop, Purchase, TourSession, TourContentVersion):
            if await db.scalar(select(model.tour_id).where(model.tour_id == tour.id).limit(1)) is not None:
                raise RuntimeError(f"Refusing to overwrite {name}: existing content or history.")

        tour.description = (
            "DEMO WALK — for app testing only. " + description
            + " Sample locations, timing and audio are not verified; do not use for real navigation."
        )
        tour.tags = [DEMO_TAG]
        tour.recommended_windows = windows
        tour.timing_note = "Demonstration only; no verified itinerary or venue opening hours."
        tour.duration_min = sample["duration_min"]
        tour.distance_km = sample["distance_km"]
        tour.start_point = "Demo: " + sample["start_point"]
        tour.theme = sample["theme"]
        tour.difficulty = sample["difficulty"]
        tour.includes = ["Sample audio", "Mock booking", "Offline download"]
        tour.languages = ["English"]
        tour.price_paise = 0 if slug == "malleshwaram" else sample["price_paise"]
        tour.is_free = tour.price_paise == 0
        tour.preview_audio_title = "Sample playback tone"
        tour.preview_audio_filename = preview_file
        write_tone(preview_file, 0)
        for i, stop in enumerate(sample["stops"], 1):
            filename = f"{PREFIX}/{slug}/{i:02}.wav"
            write_tone(filename, i)
            db.add(Stop(tour_id=tour.id, order_index=i, name=f"Demo: {stop['name']}",
                        blurb="Sample stop for app testing", icon=stop["icon"],
                        lat=stop["lat"], lng=stop["lng"],
                        trigger_radius_m=stop["trigger_radius_m"],
                        narrative_text="Demo audio tone; not actual narration.", audio_filename=filename))
        # Leave route_geojson null: the app must show its approximate fallback,
        # never a purportedly verified walking route.
        tour.is_published = True
        tour.coming_soon = False
        await db.flush()
        print(f"Published disposable demo: {name} ({len(sample['stops'])} stops)")
    await db.commit()


async def main() -> None:
    require_disposable_preview()
    async with AsyncSessionLocal() as db:
        await populate_demo(db)


if __name__ == "__main__":
    asyncio.run(main())
