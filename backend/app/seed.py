"""Seeds a couple of demo tours so the app is browsable/purchasable/walkable
right away. Run with:  python -m app.seed
Safe to re-run — skips creation if the admin user / tours already exist.
"""

import asyncio
import copy
import secrets

from app.config import settings
from app.core.security import hash_password
from app.database import AsyncSessionLocal
from app.models import Neighbourhood, Stop, Tour, User
from app.seed_data import NEIGHBOURHOODS, TOURS
from sqlalchemy import select


ADMIN_EMAIL = settings.ADMIN_EMAIL.strip().lower()


async def seed(*, include_demo: bool = True) -> None:
    async with AsyncSessionLocal() as db:
        result = await db.execute(select(User).where(User.email == ADMIN_EMAIL))
        admin = result.scalar_one_or_none()
        if admin is None:
            # Never ship a known default: use ADMIN_PASSWORD from the environment,
            # or generate a one-off random password and show it exactly once.
            password = settings.ADMIN_PASSWORD or secrets.token_urlsafe(16)
            admin = User(
                email=ADMIN_EMAIL,
                password_hash=hash_password(password),
                full_name="NoB Admin",
                role="admin",
            )
            db.add(admin)
            if settings.ADMIN_PASSWORD:
                print(f"Created admin user: {ADMIN_EMAIL} (password from ADMIN_PASSWORD)")
            else:
                print(f"Created admin user: {ADMIN_EMAIL}\n  generated password (shown once): {password}")
        else:
            print(f"Admin user already exists: {ADMIN_EMAIL}")

        hoods: dict[str, Neighbourhood] = {}
        for hood_data in NEIGHBOURHOODS:
            result = await db.execute(select(Neighbourhood).where(Neighbourhood.slug == hood_data["slug"]))
            hood = result.scalar_one_or_none()
            if hood is None:
                hood = Neighbourhood(**hood_data)
                db.add(hood)
                await db.flush()
                print(f"Created neighbourhood: {hood.name}")
            hoods[hood.slug] = hood

        for tour_data in (TOURS if include_demo else []):
            result = await db.execute(select(Tour).where(Tour.name == tour_data["name"]))
            if result.scalar_one_or_none() is not None:
                print(f"Tour already exists, skipping: {tour_data['name']}")
                continue

            tour_data = copy.deepcopy(tour_data)
            stops_data = tour_data.pop("stops")
            tour_data.pop("preview_text", None)  # only used by the audio generator
            hood = hoods[tour_data.pop("neighbourhood")]
            tour = Tour(**tour_data, neighbourhood_id=hood.id, is_published=True)
            db.add(tour)
            await db.flush()

            for i, stop_data in enumerate(stops_data, start=1):
                db.add(Stop(tour_id=tour.id, order_index=i, **stop_data))

            print(f"Created tour: {tour.name} ({len(stops_data)} stops)")

        await db.commit()


if __name__ == "__main__":
    asyncio.run(seed())
