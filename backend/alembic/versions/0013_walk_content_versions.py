"""Immutable walk content manifests and nullable session version pins.

Revision ID: 0013
Revises: 0012
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0013"
down_revision: Union[str, None] = "0012"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "tour_content_versions",
        sa.Column("tour_id", postgresql.UUID(as_uuid=True),
                  sa.ForeignKey("tours.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("content_version", sa.Integer(), primary_key=True),
        sa.Column("manifest", postgresql.JSONB(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("content_version >= 1", name="ck_tour_content_versions_positive"),
    )
    # Existing sessions and downloads cannot be reliably assigned historical versions.
    # Keep old rows NULL, not the current tour version.
    op.add_column("tour_sessions", sa.Column("content_version", sa.Integer(), nullable=True))
    op.create_foreign_key("fk_tour_sessions_content_version", "tour_sessions", "tour_content_versions",
                          ["tour_id", "content_version"], ["tour_id", "content_version"])
    op.execute("""
        CREATE FUNCTION tour_content_version_immutable() RETURNS trigger AS $$
        BEGIN
            RAISE EXCEPTION 'tour content manifests cannot be updated';
        END;
        $$ LANGUAGE plpgsql;
    """)
    op.execute("""
        CREATE TRIGGER tour_content_version_no_update BEFORE UPDATE ON tour_content_versions
        FOR EACH ROW EXECUTE FUNCTION tour_content_version_immutable();
    """)


def downgrade() -> None:
    # The old application has no version protocol. This removes the pins and
    # manifests; do not use this as a production rollback without a backup.
    op.drop_constraint("fk_tour_sessions_content_version", "tour_sessions", type_="foreignkey")
    op.drop_column("tour_sessions", "content_version")
    op.execute("DROP TRIGGER IF EXISTS tour_content_version_no_update ON tour_content_versions")
    op.execute("DROP FUNCTION IF EXISTS tour_content_version_immutable()")
    op.drop_table("tour_content_versions")
