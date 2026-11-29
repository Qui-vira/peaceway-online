"""add website order fields: fulfilment, access token, attribution

Revision ID: b7e2c9d41f60
Revises: a1f4c8e26b93
Create Date: 2026-11-29 00:00:00.000000

Guest checkout, shop pickup and campaign tracking for website orders. Additive and
idempotent (checks the columns first, like a1f4c8e26b93), so a redeploy is a no-op.
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "b7e2c9d41f60"
down_revision = "a1f4c8e26b93"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    columns = {c["name"] for c in sa.inspect(bind).get_columns("orders")}
    json_type = postgresql.JSONB() if bind.dialect.name == "postgresql" else sa.JSON()

    if "fulfilment" not in columns:
        op.add_column(
            "orders",
            sa.Column("fulfilment", sa.String(20), nullable=False, server_default="DELIVERY"),
        )
    if "access_token" not in columns:
        op.add_column("orders", sa.Column("access_token", sa.String(64), nullable=True))
        op.create_index("ix_orders_access_token", "orders", ["access_token"])
    if "attribution" not in columns:
        op.add_column("orders", sa.Column("attribution", json_type, nullable=True))
    if "heard_about" not in columns:
        op.add_column("orders", sa.Column("heard_about", sa.String(120), nullable=True))


def downgrade() -> None:
    op.drop_column("orders", "heard_about")
    op.drop_column("orders", "attribution")
    op.drop_index("ix_orders_access_token", table_name="orders")
    op.drop_column("orders", "access_token")
    op.drop_column("orders", "fulfilment")
