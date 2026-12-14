"""Applies one run.* event to runs / run_steps (consumer rules of run.asyncapi.yaml).

Call apply() inside a transaction: every event of a run locks its `runs` row first,
so concurrent consumers apply the events of one run one at a time. Applying the
same event twice leaves the same state, so redeliveries need no message log.
"""

import uuid
from datetime import datetime

from sqlalchemy import update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import users
from app.events import (
    Event,
    PoisonMessageError,
    RunFinished,
    RunFinishedData,
    RunQueued,
    RunStarted,
    RunStepCompleted,
    RunStepStarted,
)
from app.models import Run, RunStatus, RunStep, StepStatus
from app.transitions import (
    StepState,
    StepUpdate,
    earliest,
    is_terminal,
    merge_step,
    new_step,
    next_run_status,
)


class RunNotFoundError(Exception):
    """A step event arrived before any run-level event: retry it later."""


class RunIdentityError(PoisonMessageError):
    """The event names another owner, workflow version or mode than the stored run:
    retrying would not help (the runs_guard trigger refuses it too)."""


async def apply(session: AsyncSession, event: Event) -> None:
    match event:
        case RunQueued() | RunStarted() | RunFinished():
            await _apply_run_event(session, event)
        case RunStepStarted() | RunStepCompleted():
            await _apply_step_event(session, event)


async def _apply_run_event(
    session: AsyncSession, event: RunQueued | RunStarted | RunFinished
) -> None:
    data = event.data
    # A run still in flight when its user deleted their account: never recreated.
    if await users.is_deleted(session, data.userId):
        return
    match event:
        case RunQueued():
            status, at = RunStatus.QUEUED, event.data.queuedAt
        case RunStarted():
            status, at = RunStatus.RUNNING, event.data.startedAt
        case RunFinished():
            status, at = RunStatus(event.data.status), event.data.finishedAt
    run = await _lock_or_create_run(session, event, status, at)
    stored = (run.workflow_id, run.workflow_version, run.user_id, run.mode)
    if stored != (data.workflowId, data.workflowVersion, data.userId, data.mode):
        raise RunIdentityError(f"run {run.id}: event identity differs from the stored run")

    match event:
        case RunQueued():
            run.trigger_event_key = event.data.triggerEventKey
            run.created_at = event.data.queuedAt
            run.status = next_run_status(run.status, RunStatus.QUEUED)
        case RunStarted():
            run.trigger_event_key = event.data.triggerEventKey
            run.started_at = earliest(run.started_at, event.data.startedAt)
            run.status = next_run_status(run.status, RunStatus.RUNNING)
            await _plan_steps(session, run, event)
        case RunFinished():
            if not is_terminal(run.status):
                # error and finished_at describe the transition that ended the run.
                run.status = event.data.status
                run.finished_at = event.data.finishedAt
                run.error = event.data.error.model_dump() if event.data.error else None
            await session.execute(
                update(RunStep)
                .where(RunStep.run_id == run.id, RunStep.status == StepStatus.PENDING)
                .values(status=StepStatus.SKIPPED)
            )


async def _lock_or_create_run(
    session: AsyncSession,
    event: RunQueued | RunStarted | RunFinished,
    status: RunStatus,
    at: datetime,
) -> Run:
    """Creates the run from its first event if absent, then locks it."""
    data = event.data
    terminal = is_terminal(status)
    error = data.error if isinstance(data, RunFinishedData) else None
    await session.execute(
        insert(Run)
        .values(
            id=data.runId,
            workflow_id=data.workflowId,
            workflow_version=data.workflowVersion,
            user_id=data.userId,
            mode=data.mode,
            status=status,
            trigger_event_key=getattr(data, "triggerEventKey", None),
            error=error.model_dump() if error else None,
            created_at=at,
            started_at=at if status == RunStatus.RUNNING else None,
            finished_at=at if terminal else None,
        )
        .on_conflict_do_nothing(index_elements=[Run.id])
    )
    run = await _lock_run(session, data.runId)
    assert run is not None  # inserted above or already there
    return run


async def _lock_run(session: AsyncSession, run_id: uuid.UUID) -> Run | None:
    return await session.get(Run, run_id, with_for_update=True, populate_existing=True)


async def _plan_steps(session: AsyncSession, run: Run, event: RunStarted) -> None:
    status = StepStatus.SKIPPED if is_terminal(run.status) else StepStatus.PENDING
    await session.execute(
        insert(RunStep)
        .values(
            [
                {
                    "run_id": run.id,
                    "node_id": step.nodeId,
                    "node_type": step.nodeType,
                    "position": step.position,
                    "status": status,
                }
                for step in event.data.steps
            ]
        )
        .on_conflict_do_nothing(index_elements=[RunStep.run_id, RunStep.node_id])
    )


async def _apply_step_event(
    session: AsyncSession, event: RunStepStarted | RunStepCompleted
) -> None:
    data = event.data
    if await _lock_run(session, data.runId) is None:
        raise RunNotFoundError(str(data.runId))

    match event:
        case RunStepStarted():
            change = StepUpdate(
                status=StepStatus.RUNNING, attempt=data.attempt, started_at=data.startedAt
            )
        case RunStepCompleted():
            change = StepUpdate(
                status=event.data.status,
                attempt=data.attempt,
                started_at=data.startedAt,
                finished_at=event.data.finishedAt,
                items_in=event.data.itemsIn,
                items_out=event.data.itemsOut,
                truncated=event.data.truncated,
                error=event.data.error.model_dump() if event.data.error else None,
            )

    step = await session.get(RunStep, (data.runId, data.nodeId), populate_existing=True)
    if step is None:
        step = RunStep(run_id=data.runId, node_id=data.nodeId)
        session.add(step)
        state = new_step(change)
    else:
        state = merge_step(_state_of(step), change)

    step.node_type = data.nodeType
    step.position = data.position
    step.status = state.status
    step.attempt = state.attempt
    step.items_in = state.items_in
    step.items_out = state.items_out
    step.truncated = state.truncated
    step.error = state.error
    step.started_at = state.started_at
    step.finished_at = state.finished_at


def _state_of(step: RunStep) -> StepState:
    return StepState(
        status=step.status,
        attempt=step.attempt,
        items_in=step.items_in,
        items_out=step.items_out,
        truncated=step.truncated,
        error=step.error,
        started_at=step.started_at,
        finished_at=step.finished_at,
    )
