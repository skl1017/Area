"""reject rewriting a finished run

The run-service consumer may still apply late events to a finished run
(run.asyncapi.yaml, consumer rules): created_at, started_at and trigger_event_key
can change, and its steps keep moving. What the database refuses:
- changing what identifies a run (id, owner, workflow version, mode), at any time;
- changing the outcome of a finished run (status, finished_at, error).

Written by hand: Alembic autogenerate does not see functions and triggers.

Revision ID: c7e2a91d4f30
Revises: b515fc2df6d8
Create Date: 2026-12-11 15:00:00.000000
"""

from collections.abc import Sequence

from alembic import op

revision: str = "c7e2a91d4f30"
down_revision: str | None = "b515fc2df6d8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE FUNCTION runs_guard() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            IF (NEW.id, NEW.user_id, NEW.workflow_id, NEW.workflow_version, NEW.mode)
                IS DISTINCT FROM
               (OLD.id, OLD.user_id, OLD.workflow_id, OLD.workflow_version, OLD.mode) THEN
                RAISE EXCEPTION 'run %: its identity columns are immutable', OLD.id
                    USING ERRCODE = 'integrity_constraint_violation';
            END IF;
            IF OLD.status IN ('succeeded', 'failed', 'cancelled')
               AND (NEW.status, NEW.finished_at, NEW.error)
                   IS DISTINCT FROM (OLD.status, OLD.finished_at, OLD.error) THEN
                RAISE EXCEPTION 'run % is finished (%): its outcome is frozen', OLD.id, OLD.status
                    USING ERRCODE = 'integrity_constraint_violation';
            END IF;
            RETURN NEW;
        END
        $$
        """
    )
    op.execute(
        "CREATE TRIGGER runs_guard BEFORE UPDATE ON runs FOR EACH ROW EXECUTE FUNCTION runs_guard()"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER runs_guard ON runs")
    op.execute("DROP FUNCTION runs_guard()")
