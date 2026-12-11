import uuid
from datetime import datetime
from enum import StrEnum
from typing import TYPE_CHECKING, Any

from sqlalchemy import CheckConstraint, Index
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, one_of

if TYPE_CHECKING:
    from app.models.run_step import RunStep


class RunMode(StrEnum):
    LIVE = "live"
    TEST = "test"


class RunStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"


TERMINAL_RUN_STATUSES = (RunStatus.SUCCEEDED, RunStatus.FAILED, RunStatus.CANCELLED)


class Run(Base):
    """One execution of a workflow version, built from the run.* events.

    The runs_guard trigger (migration c7e2a91d4f30) refuses any UPDATE that changes
    the identity of a run, or the status, finished_at or error of a finished run.
    """

    __tablename__ = "runs"
    __table_args__ = (
        CheckConstraint("workflow_version >= 1", name="workflow_version_positive"),
        CheckConstraint(one_of("mode", RunMode), name="mode"),
        CheckConstraint(one_of("status", RunStatus), name="status"),
        CheckConstraint(
            f"(finished_at IS NOT NULL) = ({one_of('status', TERMINAL_RUN_STATUSES)})",
            name="finished_iff_terminal",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workflow_id: Mapped[uuid.UUID]
    workflow_version: Mapped[int]
    user_id: Mapped[uuid.UUID]
    mode: Mapped[str]
    status: Mapped[str]
    trigger_event_key: Mapped[str | None]
    error: Mapped[dict[str, Any] | None]
    # Producer time, never consumption time: queuedAt, or until run.queued arrives the
    # startedAt / finishedAt of the event that created the run (run.asyncapi.yaml).
    created_at: Mapped[datetime]
    # Producer clocks: no ordering is enforced between started_at and finished_at.
    started_at: Mapped[datetime | None]
    finished_at: Mapped[datetime | None]

    steps: Mapped[list[RunStep]] = relationship(
        back_populates="run",
        order_by="RunStep.position",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


# GET /runs: the user's runs, most recent first, with a (created_at, id) cursor.
Index("ix_runs_user_recent", Run.user_id, Run.created_at.desc(), Run.id.desc())
Index("ix_runs_workflow_recent", Run.workflow_id, Run.created_at.desc())
