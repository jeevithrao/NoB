"""Private walker quest photos, stored transactionally with quest progress.

Revision ID: 0017
Revises: 0016
"""
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from alembic import op

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "quest_photos",
        sa.Column("session_id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("quest_id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("image_data", sa.LargeBinary(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["session_id", "quest_id"], ["quest_progress.session_id", "quest_progress.quest_id"], ondelete="CASCADE"),
        sa.CheckConstraint("octet_length(image_data) BETWEEN 1 AND 524288", name="ck_quest_photos_size"),
    )


def downgrade():
    op.drop_table("quest_photos")
