import uuid
from datetime import datetime
from enum import StrEnum
from typing import TYPE_CHECKING, Any

from sqlalchemy import CheckConstraint, ForeignKey, Index, SmallInteger, false, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, one_of

if TYPE_CHECKING:
    from app.models.run import Run


class StepStatus(StrEnum):
    PENDING = "pending"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    SKIPPED = "skipped"


class RunStep(Base):
    """State of one node of a run, with its (masked, truncated) inputs and outputs."""

    __tablename__ = "run_steps"
    __table_args__ = (
        CheckConstraint("position >= 0", name="position_positive"),
        CheckConstraint("attempt >= 0", name="attempt_positive"),
        CheckConstraint(one_of("status", StepStatus), name="status"),
        CheckConstraint("finished_at >= started_at", name="finished_after_started"),
    )

    run_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("runs.id", ondelete="CASCADE"), primary_key=True
    )
    node_id: Mapped[str] = mapped_column(primary_key=True)
    node_type: Mapped[str]
    position: Mapped[int] = mapped_column(SmallInteger)
    status: Mapped[str]
    attempt: Mapped[int] = mapped_column(server_default=text("0"))
    items_in: Mapped[list[dict[str, Any]]] = mapped_column(server_default=text("'[]'::jsonb"))
    items_out: Mapped[list[dict[str, Any]]] = mapped_column(server_default=text("'[]'::jsonb"))
    truncated: Mapped[bool] = mapped_column(server_default=false())
    error: Mapped[dict[str, Any] | None]
    started_at: Mapped[datetime | None]
    finished_at: Mapped[datetime | None]

    run: Mapped[Run] = relationship(back_populates="steps")


Index("ix_run_steps_order", RunStep.run_id, RunStep.position)
