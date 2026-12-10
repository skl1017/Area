"""Consumer rules of run.asyncapi.yaml as pure functions: no I/O, unit tested."""

from dataclasses import dataclass, replace
from datetime import datetime
from typing import Any

from app.models import TERMINAL_RUN_STATUSES, RunStatus, StepStatus

_RUN_RANK = {RunStatus.QUEUED: 0, RunStatus.RUNNING: 1}
_STEP_RANK = {
    StepStatus.PENDING: 0,
    StepStatus.SKIPPED: 0,
    StepStatus.RUNNING: 1,
    StepStatus.SUCCEEDED: 2,
    StepStatus.FAILED: 2,
}


def is_terminal(status: str) -> bool:
    return status in TERMINAL_RUN_STATUSES


def next_run_status(current: str, incoming: str) -> str:
    """queued -> running -> terminal, never backwards, frozen once terminal."""
    if is_terminal(current):
        return current
    if is_terminal(incoming):
        return incoming
    return incoming if _RUN_RANK[RunStatus(incoming)] > _RUN_RANK[RunStatus(current)] else current


def earliest(stored: datetime | None, incoming: datetime) -> datetime:
    return incoming if stored is None else min(stored, incoming)


@dataclass(frozen=True)
class StepState:
    status: str
    attempt: int
    items_in: list[dict[str, Any]]
    items_out: list[dict[str, Any]]
    truncated: bool
    error: dict[str, Any] | None
    started_at: datetime | None
    finished_at: datetime | None


@dataclass(frozen=True)
class StepUpdate:
    """What one step event says about its step."""

    status: str  # running (run.step.started), succeeded or failed (run.step.completed)
    attempt: int
    started_at: datetime
    finished_at: datetime | None = None
    items_in: list[dict[str, Any]] | None = None
    items_out: list[dict[str, Any]] | None = None
    truncated: bool = False
    error: dict[str, Any] | None = None


def new_step(update: StepUpdate) -> StepState:
    """A step first seen through a step event (run.started not applied yet)."""
    blank = StepState(StepStatus.PENDING, update.attempt, [], [], False, None, None, None)
    return merge_step(blank, update)


def merge_step(stored: StepState, update: StepUpdate) -> StepState:
    if update.attempt < stored.attempt:
        return stored
    if update.attempt > stored.attempt:
        stored = StepState(StepStatus.RUNNING, update.attempt, [], [], False, None, None, None)
    if _STEP_RANK[StepStatus(update.status)] < _STEP_RANK[StepStatus(stored.status)]:
        return stored
    if update.status == StepStatus.RUNNING:
        if stored.status == StepStatus.RUNNING:
            # Same attempt, same state: a redelivery or a duplicate.
            return replace(stored, started_at=stored.started_at or update.started_at)
        return replace(stored, status=StepStatus.RUNNING, started_at=update.started_at)
    if _STEP_RANK[StepStatus(stored.status)] == _STEP_RANK[StepStatus(update.status)]:
        # Already completed in this attempt: the first completion wins.
        return stored
    return StepState(
        status=update.status,
        attempt=update.attempt,
        items_in=update.items_in or [],
        items_out=update.items_out or [],
        truncated=update.truncated,
        error=update.error,
        started_at=update.started_at,
        finished_at=update.finished_at,
    )
