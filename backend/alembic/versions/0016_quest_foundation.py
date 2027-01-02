"""Versioned quest definitions and per-session outcome persistence.

Revision ID: 0016
Revises: 0015
"""
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from alembic import op

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("tours", sa.Column("quest_definitions", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")))
    op.create_table(
        "quest_progress",
        sa.Column("session_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tour_sessions.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("quest_id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("outcome", sa.String(16), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("outcome IN ('completed', 'skipped')", name="ck_quest_progress_outcome"),
    )


def downgrade():
    op.drop_table("quest_progress")
    op.drop_column("tours", "quest_definitions")
