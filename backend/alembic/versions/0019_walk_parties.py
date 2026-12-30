"""Shared walk parties with stable member slots.

Revision ID: 0019
Revises: 0018
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "walk_parties",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("code", sa.String(12), nullable=False, unique=True),
        sa.Column("tour_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tours.id", ondelete="CASCADE"), nullable=False),
        sa.Column("content_version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_table(
        "walk_party_members",
        sa.Column("session_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tour_sessions.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("party_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("walk_parties.id", ondelete="CASCADE"), nullable=False),
        sa.Column("slot", sa.Integer(), nullable=False),
        sa.UniqueConstraint("party_id", "slot", name="uq_walk_party_slot"),
    )


def downgrade():
    op.drop_table("walk_party_members")
    op.drop_table("walk_parties")
