"""Initialize the approved development catalogue without deleting historical data.

Run explicitly after migrations: python -m app.seed_beta
The legacy app.seed remains available for disposable demo/test environments.
"""
import asyncio
from datetime import datetime, timezone

from sqlalchemy import select

from app.config import settings
from app.database import AsyncSessionLocal
from app.models import AdminAuditLog, Neighbourhood, Tour, User
from app.seed import ADMIN_EMAIL, seed
from app.seed_data import TOURS

APPROVED = (
    ("malleshwaram", "Malleshwaram", "Discover the rhythm of old Bengaluru through Malleshwaram’s heritage, everyday neighbourhood traditions and lively street culture. A self-guided audio experience invites you to slow down, notice the details and connect with the character of this neighbourhood.", ["7:00–11:00 AM", "4:30–7:00 PM"], "Provisional recommendations. Venue access and timings are not yet verified."),
    ("basavanagudi", "Basavanagudi", "Experience the cultural and spiritual character of Basavanagudi through its traditional streets, local life and temple heritage. Follow an audio-led story at your own pace and discover the quieter details of this beloved Bengaluru neighbourhood.", ["7:00 AM–12:00 PM", "6:00–8:00 PM"], "Morning and evening are recommended for this temple-focused walk. Individual temple opening hours and access must be confirmed before visiting."),
    ("rt-nagar", "RT Nagar", "An audio-led exploration of RT Nagar is being prepared. The final story, route and practical details will be shared when the walk is ready.", ["7:00–10:00 AM", "4:00–6:00 PM"], "Provisional suggestions only. The final route and walking windows have not been confirmed."),
)


async def seed_beta():
    if settings.ENVIRONMENT != "development":
        raise RuntimeError("This initializer is intended for the local development database only.")
    await seed(include_demo=False)
    async with AsyncSessionLocal() as db:
        admin = await db.scalar(select(User).where(User.email == ADMIN_EMAIL, User.role == "admin"))
        if admin is None:
            raise RuntimeError("Configured admin account is missing.")
        hoods = {h.slug: h for h in (await db.scalars(select(Neighbourhood))).all()}
        if "rt-nagar" not in hoods:
            hoods["rt-nagar"] = Neighbourhood(name="RT Nagar", slug="rt-nagar", city="Bangalore", emoji="🚶")
            db.add(hoods["rt-nagar"])
            await db.flush()

        for sample in TOURS:
            hood = hoods[sample["neighbourhood"]]
            matches = (await db.scalars(select(Tour).where(Tour.name == sample["name"],
                Tour.neighbourhood_id == hood.id).with_for_update(of=Tour))).unique().all()
            for tour in matches:
                if tour.archived_at is not None:
                    continue
                if tour.content_version != 1:
                    print(f"Review edited demo manually: {tour.name}")
                    continue
                tour.archived_at = datetime.now(timezone.utc)
                db.add(AdminAuditLog(actor_id=admin.id, action="tour.archive", entity_type="tour",
                    entity_id=str(tour.id), details={"reason": "approved_beta_catalogue"}))
                print(f"Archived demo: {tour.name}")

        for slug, name, description, windows, timing_note in APPROVED:
            hood = hoods[slug]
            existing = await db.scalar(select(Tour.id).where(Tour.name == name,
                Tour.neighbourhood_id == hood.id).limit(1))
            if existing is not None:
                print(f"Existing listing retained: {name}")
                continue
            # An incomplete listing is not sold, even though a zero price is stored.
            # Actual route, stops, narration, duration and price are supplied by the admin.
            tour = Tour(name=name, city=hood.city, neighbourhood_id=hood.id, description=description,
                recommended_windows=windows, timing_note=timing_note, is_published=False,
                coming_soon=True, is_featured=True, price_paise=0, is_free=True)
            db.add(tour)
            await db.flush()
            db.add(AdminAuditLog(actor_id=admin.id, action="tour.create", entity_type="tour",
                entity_id=str(tour.id), details={"reason": "approved_beta_catalogue"}))
            print(f"Created coming-soon listing: {name}")
        await db.commit()


if __name__ == "__main__":
    asyncio.run(seed_beta())
