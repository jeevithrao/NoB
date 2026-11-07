"""Recording consent: current columns on the user plus an append-only history."""
from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import ConsentEvent, User


async def record_current_consent(db: AsyncSession, user: User, source: str) -> None:
    """Mark the user as having accepted the CURRENT Terms and Privacy Policy versions."""
    now = datetime.now(timezone.utc)
    user.terms_version, user.terms_accepted_at = settings.TERMS_VERSION, now
    user.privacy_version, user.privacy_accepted_at = settings.PRIVACY_VERSION, now
    db.add(ConsentEvent(user_id=user.id, document="terms", version=settings.TERMS_VERSION, source=source, accepted_at=now))
    db.add(ConsentEvent(user_id=user.id, document="privacy", version=settings.PRIVACY_VERSION, source=source, accepted_at=now))
