"""GET /api/v1/runs, GET /api/v1/runs/{runId} and its SSE stream GET
/api/v1/runs/{runId}/events (doc/api/v0/run.openapi.yaml)."""

import asyncio
import contextlib
import logging
import math
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Path, Query, Request
from fastapi.sse import EventSourceResponse, ServerSentEvent
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app import db, queries
from app.live import RunChanges
from app.middlewares.auth import CurrentPrincipal
from app.middlewares.problems import ApiProblem, Problem, ProblemError
from app.models import RunMode, RunStatus, StepStatus
from app.schemas import Run, RunPage, run_detail, run_summary
from app.transitions import is_terminal

log = logging.getLogger("run.http")

router = APIRouter(prefix="/api/v1/runs", tags=["runs"])

Session = Annotated[AsyncSession, Depends(db.session)]
RunId = Annotated[uuid.UUID, Path(alias="runId")]

# Rereads a followed run even without notification, should LISTEN be down.
RESYNC_INTERVAL = 10.0
# Step events may land after run.finished (concurrent consumers, q.retry.5s).
SETTLE_GRACE = 10.0
# Streams never take more of the pool (2 + 2) than this: the consumer needs the rest.
STREAM_READS = 2


def _problem(description: str) -> dict[str, Any]:
    # Documented as application/problem+json by app/openapi.py.
    return {"description": description, "model": Problem}


_UNAUTHORIZED = _problem("`UNAUTHORIZED`: missing, invalid or expired access token.")
_NOT_FOUND = _problem("`NOT_FOUND`: the resource does not exist or belongs to another user.")
_VALIDATION_FAILED = _problem(
    "`VALIDATION_FAILED`: the request does not match the schema. `errors` lists each field."
)


@router.get(
    "",
    operation_id="listRuns",
    summary="List the current user's runs",
    response_model=RunPage,
    responses={401: _UNAUTHORIZED, 422: _VALIDATION_FAILED},
)
async def list_runs(
    principal: CurrentPrincipal,
    session: Session,
    workflow_id: Annotated[uuid.UUID | None, Query(alias="workflowId")] = None,
    status: RunStatus | None = None,
    mode: RunMode | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    cursor: Annotated[
        str | None,
        Query(max_length=256, description="`nextCursor` of the previous page. Opaque."),
    ] = None,
) -> RunPage:
    """Runs, most recent first. An admin lists their own runs too."""
    try:
        after = queries.Cursor.decode(cursor) if cursor is not None else None
    except queries.InvalidCursorError:
        raise ApiProblem.validation_failed(
            [
                ProblemError(
                    location="query.cursor",
                    code="INVALID_CURSOR",
                    message="cursor is not a nextCursor of this endpoint",
                    value=cursor,
                )
            ]
        ) from None
    runs, next_cursor = await queries.list_runs(
        session,
        principal.user_id,
        limit,
        after,
        workflow_id=workflow_id,
        status=status,
        mode=mode,
    )
    return RunPage(
        items=[run_summary(run) for run in runs],
        nextCursor=next_cursor.encode() if next_cursor else None,
    )


@router.get(
    "/{runId}",
    operation_id="getRun",
    summary="Get a run and its steps, with inputs and outputs",
    response_model=Run,
    responses={401: _UNAUTHORIZED, 404: _NOT_FOUND, 422: _VALIDATION_FAILED},
)
async def get_run(
    principal: CurrentPrincipal,
    session: Session,
    run_id: RunId,
) -> Run:
    """Visible to its owner only; an admin (`role: admin` claim) reads any run.

    Right after `POST /api/v1/workflows/{id}/test`, the run may answer 404 for a short
    time (the event has not reached run-service yet): retry with a backoff.
    """
    owner_id = None if principal.is_admin else principal.user_id
    run = await queries.get_run(session, run_id, owner_id)
    if run is None:
        raise ApiProblem.not_found()
    return run_detail(run)


@dataclass(frozen=True)
class _Followed:
    first: Run
    changed: asyncio.Event
    read: Callable[[], Awaitable[Run | None]]


async def _follow(
    request: Request, principal: CurrentPrincipal, run_id: RunId
) -> AsyncIterator[_Followed]:
    """Runs before the stream opens, so that a 404 is still a Problem."""
    sessions: async_sessionmaker[AsyncSession] = request.app.state.sessions
    changes: RunChanges = request.app.state.changes
    slots: asyncio.Semaphore = request.app.state.stream_reads
    owner_id = None if principal.is_admin else principal.user_id

    # One short session per read: a stream never holds a pooled connection.
    async def read() -> Run | None:
        async with slots, sessions() as session:
            run = await queries.get_run(session, run_id, owner_id)
            return run_detail(run) if run is not None else None

    # Subscribed before the first read: no change can slip in between.
    with changes.subscribe(run_id) as changed:
        first = await read()
        if first is None:
            raise ApiProblem.not_found()
        yield _Followed(first, changed, read)


@router.get(
    "/{runId}/events",
    operation_id="streamRunEvents",
    summary="Follow a run live (Server-Sent Events)",
    response_class=EventSourceResponse,
    response_description="Stream of `run` events.",
    responses={401: _UNAUTHORIZED, 404: _NOT_FOUND, 422: _VALIDATION_FAILED},
)
async def stream_run_events(
    followed: Annotated[_Followed, Depends(_follow)],
) -> AsyncIterator[ServerSentEvent]:
    """Same visibility as `getRun`. Each `run` event carries the whole `Run`."""
    loop = asyncio.get_running_loop()
    sent = followed.first
    yield ServerSentEvent(event="run", data=sent)
    give_up_at = math.inf
    while not _settled(sent):
        if is_terminal(sent.status) and give_up_at == math.inf:
            give_up_at = loop.time() + SETTLE_GRACE
        with contextlib.suppress(TimeoutError):
            async with asyncio.timeout_at(min(loop.time() + RESYNC_INTERVAL, give_up_at)):
                await followed.changed.wait()
        followed.changed.clear()
        try:
            run = await followed.read()
        except Exception as exc:
            log.warning("cannot reread a followed run: %r", exc)
            run = sent
        if run is None:
            return
        if run != sent:
            sent = run
            yield ServerSentEvent(event="run", data=sent)
        if loop.time() >= give_up_at:
            return


def _settled(run: Run) -> bool:
    return is_terminal(run.status) and all(
        step.status not in (StepStatus.PENDING, StepStatus.RUNNING) for step in run.steps
    )
