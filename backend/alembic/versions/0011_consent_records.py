"""privacy consent on users and an append-only consent history

Revision ID: 0011
Revises: 0010
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0011"
down_revision: Union[str, None] = "0010"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("users", sa.Column("privacy_accepted_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("users", sa.Column("privacy_version", sa.String(length=20), nullable=True))
    op.create_table(
        "consent_events",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("document", sa.String(length=20), nullable=False),
        sa.Column("version", sa.String(length=20), nullable=False),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.Column("accepted_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("document IN ('terms', 'privacy')", name="ck_consent_events_document"),
    )
    op.create_index("ix_consent_events_user", "consent_events", ["user_id", "accepted_at"])

    # Existing users ticked one box covering the Terms and the Privacy Policy at sign-up:
    # carry that forward as both acceptances so nobody is asked twice for the same version.
    op.execute(
        "UPDATE users SET privacy_version = terms_version, privacy_accepted_at = terms_accepted_at "
        "WHERE terms_version IS NOT NULL"
    )
    for doc in ("terms", "privacy"):
        op.execute(
            "INSERT INTO consent_events (id, user_id, document, version, source, accepted_at) "
            f"SELECT gen_random_uuid(), id, '{doc}', terms_version, 'signup', COALESCE(terms_accepted_at, now()) "
            "FROM users WHERE terms_version IS NOT NULL"
        )


def downgrade() -> None:
    op.drop_index("ix_consent_events_user", table_name="consent_events")
    op.drop_table("consent_events")
    op.drop_column("users", "privacy_version")
    op.drop_column("users", "privacy_accepted_at")
