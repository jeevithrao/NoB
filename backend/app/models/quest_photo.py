"""Private, bounded normalized photographs; ownership derives from TourSession."""
import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKeyConstraint, LargeBinary, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class QuestPhoto(Base):
    __tablename__ = "quest_photos"
    __table_args__ = (
        ForeignKeyConstraint(["session_id", "quest_id"], ["quest_progress.session_id", "quest_progress.quest_id"], ondelete="CASCADE"),
        CheckConstraint("octet_length(image_data) BETWEEN 1 AND 524288", name="ck_quest_photos_size"),
    )

    session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    quest_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    image_data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
