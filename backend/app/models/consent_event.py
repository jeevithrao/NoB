import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class ConsentEvent(Base):
    """Append-only evidence of what a user accepted, which version, and when (DPDP consent record).

    Kept when an account is deleted: the user row is anonymised, so this holds no personal data.
    """

    __tablename__ = "consent_events"
    __table_args__ = (
        CheckConstraint("document IN ('terms', 'privacy')", name="ck_consent_events_document"),
        Index("ix_consent_events_user", "user_id", "accepted_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    document: Mapped[str] = mapped_column(String(20), nullable=False)
    version: Mapped[str] = mapped_column(String(20), nullable=False)
    source: Mapped[str] = mapped_column(String(20), nullable=False)  # signup | prompt
    accepted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
