"""Immutable, curator-supplied historical reference image bytes."""
import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, LargeBinary, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class QuestReference(Base):
    __tablename__ = "quest_references"
    __table_args__ = (
        CheckConstraint("octet_length(image_data) BETWEEN 1 AND 524288", name="ck_quest_references_size"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    image_data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
