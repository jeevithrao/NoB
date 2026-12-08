"""Admin audit trail. Rows are added to the caller's session, so they commit (or roll back) together
with the change they describe: there is never a change without a record, or a record of a change that failed."""
import uuid
from typing import Any

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import client_ip
from app.models import AdminAuditLog, User


def record(
    db: AsyncSession,
    admin: User,
    request: Request,
    action: str,
    entity_type: str,
    entity_id: uuid.UUID | str | None = None,
    **details: Any,
) -> None:
    """Never put secrets or whole narration texts in details; ids and the names of changed fields are enough."""
    db.add(
        AdminAuditLog(
            actor_id=admin.id,
            action=action,
            entity_type=entity_type,
            entity_id=str(entity_id) if entity_id is not None else None,
            details=details,
            ip=client_ip(request),
        )
    )
