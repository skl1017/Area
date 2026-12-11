"""GET /api/v1/runs and GET /api/v1/runs/{runId} (doc/api/v0/run.openapi.yaml)."""

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Path, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app import db, queries
from app.middlewares.auth import CurrentPrincipal
from app.middlewares.problems import ApiProblem, Problem, ProblemError
from app.models import RunMode, RunStatus
from app.schemas import Run, RunPage, run_detail, run_summary

router = APIRouter(prefix="/api/v1/runs", tags=["runs"])

Session = Annotated[AsyncSession, Depends(db.session)]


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
    run_id: Annotated[uuid.UUID, Path(alias="runId")],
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
