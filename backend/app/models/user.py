import uuid
from datetime import datetime
from sqlalchemy import String, DateTime, func, Boolean, CheckConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.dialects.postgresql import UUID
from app.database import Base


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("role IN ('user', 'admin')", name="ck_users_role"),
        CheckConstraint("username IS NULL OR username ~ '^[a-z0-9_]{3,30}$'", name="ck_users_username_format"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(nullable=False)
    full_name: Mapped[str | None] = mapped_column(String(255))
    avatar_url: Mapped[str | None] = mapped_column(String(500))
    role: Mapped[str] = mapped_column(String(20), default="user", nullable=False)
    # Consent evidence (DPDP): when/what version of the terms the user accepted.
    terms_accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    terms_version: Mapped[str | None] = mapped_column(String(20))
    privacy_accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    privacy_version: Mapped[str | None] = mapped_column(String(20))
    username: Mapped[str | None] = mapped_column(String(30), unique=True)  # lower-case, shown as @username
    notifications_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, server_default="true")
    analytics_opt_in: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, server_default="false")
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # set when the account is anonymised
    marketing_opt_in: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, server_default="false")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    @property
    def consent_required(self) -> bool:
        """True until the user has accepted the CURRENT Terms and Privacy Policy versions."""
        from app.config import settings

        return self.terms_version != settings.TERMS_VERSION or self.privacy_version != settings.PRIVACY_VERSION

    # Relationships
    login_sessions: Mapped[list["UserLoginSession"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    purchases: Mapped[list["Purchase"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    tour_sessions: Mapped[list["TourSession"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    saved_tours: Mapped[list["SavedTour"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    likes: Mapped[list["TourLike"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    comments: Mapped[list["TourComment"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )