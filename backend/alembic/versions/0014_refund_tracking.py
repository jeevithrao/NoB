"""Persistent refund attempt tracking.

Revision ID: 0014
Revises: 0013
"""
import sqlalchemy as sa
from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("purchases", sa.Column("refund_requested_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("purchases", sa.Column("gateway_refund_id", sa.String(255), nullable=True))
    op.create_unique_constraint("uq_purchases_gateway_refund_id", "purchases", ["gateway_refund_id"])


def downgrade():
    op.drop_constraint("uq_purchases_gateway_refund_id", "purchases", type_="unique")
    op.drop_column("purchases", "gateway_refund_id")
    op.drop_column("purchases", "refund_requested_at")
