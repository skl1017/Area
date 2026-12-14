"""create deleted_users

Users whose account was deleted (user.deleted): their runs are purged and late run
events about them are discarded.

Revision ID: d4a8e1f0b927
Revises: c7e2a91d4f30
Create Date: 2026-12-13 17:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d4a8e1f0b927"
down_revision: str | None = "c7e2a91d4f30"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "deleted_users",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_deleted_users")),
    )


def downgrade() -> None:
    op.drop_table("deleted_users")
