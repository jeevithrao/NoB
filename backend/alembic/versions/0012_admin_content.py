"""admin content: stored route, content version, archivable stops, append-only admin audit log

Revision ID: 0012
Revises: 0011
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0012"
down_revision: Union[str, None] = "0011"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Tours: the walked line is stored with the walk; content_version tells the app to re-download.
    op.add_column("tours", sa.Column("route_geojson", postgresql.JSONB(), nullable=True))
    op.add_column("tours", sa.Column("content_version", sa.Integer(), nullable=False, server_default="1"))

    # Stops are archived, never deleted: sessions and history keep pointing at them.
    op.add_column("stops", sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True))
    op.alter_column("stops", "audio_filename", existing_type=sa.String(length=500), nullable=True)
    op.drop_constraint("stops_tour_id_order_index_key", "stops", type_="unique")
    op.create_index(
        "uq_stops_tour_order_active", "stops", ["tour_id", "order_index"],
        unique=True, postgresql_where=sa.text("archived_at IS NULL"),
    )

    op.create_table(
        "admin_audit_log",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("actor_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("action", sa.String(length=60), nullable=False),
        sa.Column("entity_type", sa.String(length=40), nullable=False),
        sa.Column("entity_id", sa.String(length=64), nullable=True),
        sa.Column("details", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("ip", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_admin_audit_created", "admin_audit_log", ["created_at"])
    op.create_index("ix_admin_audit_entity", "admin_audit_log", ["entity_type", "entity_id"])
    # Append-only: even a bug or a stolen admin session cannot rewrite history through the app.
    op.execute(
        """
        CREATE FUNCTION admin_audit_log_immutable() RETURNS trigger AS $$
        BEGIN
            RAISE EXCEPTION 'admin_audit_log is append-only';
        END;
        $$ LANGUAGE plpgsql;
        """
    )
    op.execute(
        "CREATE TRIGGER admin_audit_log_no_change BEFORE UPDATE OR DELETE ON admin_audit_log "
        "FOR EACH ROW EXECUTE FUNCTION admin_audit_log_immutable();"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS admin_audit_log_no_change ON admin_audit_log")
    op.execute("DROP FUNCTION IF EXISTS admin_audit_log_immutable()")
    op.drop_table("admin_audit_log")
    op.drop_index("uq_stops_tour_order_active", table_name="stops")
    op.create_unique_constraint("stops_tour_id_order_index_key", "stops", ["tour_id", "order_index"])
    op.execute("UPDATE stops SET audio_filename = '' WHERE audio_filename IS NULL")
    op.alter_column("stops", "audio_filename", existing_type=sa.String(length=500), nullable=False)
    op.drop_column("stops", "archived_at")
    op.drop_column("tours", "content_version")
    op.drop_column("tours", "route_geojson")
