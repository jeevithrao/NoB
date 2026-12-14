"""Only for disposable CI: retain two bookable demo routes to exercise UI checkout.
Real development uses app.seed_beta and never publishes unverified content.
"""
import asyncio
import os
from datetime import datetime, timezone
from sqlalchemy import select

from app.database import AsyncSessionLocal
from app.models import Neighbourhood, Tour
from app.seed_beta import APPROVED

if (os.environ.get("ENVIRONMENT") != "development"
    or os.environ.get("DATABASE_URL_SYNC") != "postgresql://nob_ci:nob_ci_only@localhost:5432/nob_ci"
    or os.environ.get("DATABASE_URL") != "postgresql+asyncpg://nob_ci:nob_ci_only@localhost:5432/nob_ci"
    or os.environ.get("MOCK_PAYMENTS") != "true"
    or os.environ.get("ADMIN_EMAIL") != "ci-admin@example.com"):
    raise SystemExit("Refusing non-disposable CI settings")


async def fixture():
    async with AsyncSessionLocal() as db:
        items = (await db.scalars(select(Tour))).unique().all()
        known = {"Sampige Road & the Agraharam": APPROVED[0],
                 "Gandhi Bazaar Book Lanes": APPROVED[1]}
        for tour in items:
            if tour.name in known:
                _, tour.name, tour.description, tour.recommended_windows, tour.timing_note = known[tour.name]
            elif tour.name in {"Cubbon Park Green Heart", "Colonial Cantonment Walk"}:
                tour.archived_at = datetime.now(timezone.utc)
        slug, name, description, windows, note = APPROVED[2]
        hood = await db.scalar(select(Neighbourhood).where(Neighbourhood.slug == slug))
        if hood is None:
            hood = Neighbourhood(name=name, slug=slug, city="Bangalore", emoji="🚶")
            db.add(hood)
            await db.flush()
        if not await db.scalar(select(Tour.id).where(Tour.name == name).limit(1)):
            db.add(Tour(name=name, description=description, recommended_windows=windows, timing_note=note,
                        city=hood.city, neighbourhood_id=hood.id, price_paise=0, is_free=True,
                        coming_soon=True, is_published=False, is_featured=True))
        await db.commit()


if __name__ == "__main__":
    asyncio.run(fixture())
