"""Admin-managed walk visibility and recommended walking times.

Revision ID: 0015
Revises: 0014
"""
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("tours", sa.Column("archived_at", sa.DateTime(timezone=True)))
    op.add_column("tours", sa.Column("coming_soon", sa.Boolean(), nullable=False, server_default=sa.text("false")))
    op.add_column("tours", sa.Column("recommended_windows", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")))
    op.add_column("tours", sa.Column("timing_note", sa.String(500)))


def downgrade():
    for column in ("timing_note", "recommended_windows", "coming_soon", "archived_at"):
        op.drop_column("tours", column)
