"""One outcome per quest per pinned walk session; no private answers stored."""
import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class QuestProgress(Base):
    __tablename__ = "quest_progress"
    __table_args__ = (
        CheckConstraint("outcome IN ('completed', 'skipped')", name="ck_quest_progress_outcome"),
    )

    session_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tour_sessions.id", ondelete="CASCADE"), primary_key=True
    )
    # Quest identity lives in the session's immutable tour-content manifest.
    quest_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    outcome: Mapped[str] = mapped_column(String(16), nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
