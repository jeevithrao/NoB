import uuid
from datetime import datetime

from app.schemas.common import ORMBase


class UserOut(ORMBase):
    id: uuid.UUID
    email: str
    full_name: str | None
    avatar_url: str | None
    username: str | None = None
    role: str
    notifications_enabled: bool = True
    analytics_opt_in: bool = False
    marketing_opt_in: bool = False
    # True until the user has accepted the current Terms AND Privacy Policy (new Google/OTP accounts,
    # or after a version bump). The app must show the consent screen; purchases are refused meanwhile.
    consent_required: bool = False
    terms_version: str | None = None
    privacy_version: str | None = None
    created_at: datetime
