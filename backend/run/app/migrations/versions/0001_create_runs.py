"""Create runs and run_steps, fed by the run.* events (doc/api/v0/run.asyncapi.yaml).

Revision ID: 0001
Revises:
Create Date: 2026-12-08
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0001"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE runs (
            id                uuid        PRIMARY KEY,
            workflow_id       uuid        NOT NULL,
            workflow_version  integer     NOT NULL CHECK (workflow_version >= 1),
            user_id           uuid        NOT NULL,
            mode              text        NOT NULL CHECK (mode IN ('live', 'test')),
            status            text        NOT NULL
                CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
            trigger_event_key text,
            error             jsonb,
            created_at        timestamptz NOT NULL DEFAULT now(),
            started_at        timestamptz,
            finished_at       timestamptz,
            CONSTRAINT runs_finished_iff_terminal CHECK (
                (finished_at IS NOT NULL) = (status IN ('succeeded', 'failed', 'cancelled'))
            ),
            CONSTRAINT runs_finished_after_started CHECK (finished_at >= started_at)
        )
        """
    )
    op.execute("CREATE INDEX runs_user_recent_idx ON runs (user_id, created_at DESC, id DESC)")
    op.execute("CREATE INDEX runs_workflow_recent_idx ON runs (workflow_id, created_at DESC)")

    op.execute(
        """
        CREATE TABLE run_steps (
            run_id      uuid        NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
            node_id     text        NOT NULL,
            node_type   text        NOT NULL,
            position    smallint    NOT NULL CHECK (position >= 0),
            status      text        NOT NULL
                CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'skipped')),
            attempt     integer     NOT NULL DEFAULT 0 CHECK (attempt >= 0),
            items_in    jsonb       NOT NULL DEFAULT '[]'::jsonb,
            items_out   jsonb       NOT NULL DEFAULT '[]'::jsonb,
            truncated   boolean     NOT NULL DEFAULT false,
            error       jsonb,
            started_at  timestamptz,
            finished_at timestamptz,
            PRIMARY KEY (run_id, node_id),
            CONSTRAINT run_steps_finished_after_started CHECK (finished_at >= started_at)
        )
        """
    )
    op.execute("CREATE INDEX run_steps_order_idx ON run_steps (run_id, position)")


def downgrade() -> None:
    op.execute("DROP TABLE run_steps")
    op.execute("DROP TABLE runs")
