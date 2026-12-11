"""Response bodies of doc/api/v0/run.openapi.yaml, built from the ORM rows."""

import uuid
from datetime import datetime
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field
from pydantic.json_schema import SkipJsonSchema

from app.models import Run as RunRow
from app.models import RunMode, RunStatus, StepStatus
from app.models import RunStep as RunStepRow

NonNegative = Annotated[int, Field(ge=0)]


class _Out(BaseModel):
    # additionalProperties: false in the contract.
    model_config = ConfigDict(extra="forbid")


class NodeError(_Out):
    code: str
    message: str
    retryable: bool


class RunError(_Out):
    nodeId: str | None
    code: str
    message: str


class RunStep(_Out):
    nodeId: str
    nodeType: str
    status: StepStatus
    attempt: NonNegative
    itemsIn: list[dict[str, Any]]
    itemsOut: list[dict[str, Any]]
    truncated: bool
    error: NodeError | None
    startedAt: datetime | None
    finishedAt: datetime | None
    durationMs: NonNegative | None


class RunSummary(_Out):
    id: uuid.UUID
    workflowId: uuid.UUID
    workflowVersion: Annotated[int, Field(ge=1)]
    mode: RunMode
    status: RunStatus
    triggerEventKey: str | None
    createdAt: datetime
    startedAt: datetime | None
    finishedAt: datetime | None
    durationMs: NonNegative | None


class Run(RunSummary):
    error: RunError | None
    steps: list[RunStep]


class RunPage(_Out):
    items: list[RunSummary]
    nextCursor: str | None


def duration_ms(started_at: datetime | None, finished_at: datetime | None) -> int | None:
    """Clocks of different producers: a negative skew is reported as 0."""
    if started_at is None or finished_at is None:
        return None
    return max(0, int((finished_at - started_at).total_seconds() * 1000))


def _summary_fields(row: RunRow) -> dict[str, Any]:
    return {
        "id": row.id,
        "workflowId": row.workflow_id,
        "workflowVersion": row.workflow_version,
        "mode": row.mode,
        "status": row.status,
        "triggerEventKey": row.trigger_event_key,
        "createdAt": row.created_at,
        "startedAt": row.started_at,
        "finishedAt": row.finished_at,
        "durationMs": duration_ms(row.started_at, row.finished_at),
    }


def run_summary(row: RunRow) -> RunSummary:
    return RunSummary(**_summary_fields(row))


def run_step(row: RunStepRow) -> RunStep:
    return RunStep(
        nodeId=row.node_id,
        nodeType=row.node_type,
        status=row.status,
        attempt=row.attempt,
        itemsIn=row.items_in,
        itemsOut=row.items_out,
        truncated=row.truncated,
        error=row.error,
        startedAt=row.started_at,
        finishedAt=row.finished_at,
        durationMs=duration_ms(row.started_at, row.finished_at),
    )


def run_detail(row: RunRow) -> Run:
    """`row.steps` must be loaded (relationship ordered by position)."""
    return Run(
        **_summary_fields(row),
        error=row.error,
        steps=[run_step(step) for step in row.steps],
    )


ProblemCode = Annotated[str, Field(pattern=r"^[A-Z][A-Z0-9_]*$")]
UriReference = Annotated[str, Field(json_schema_extra={"format": "uri-reference"})]


class ProblemError(BaseModel):
    location: str
    code: ProblemCode
    message: str
    value: Any = None


class Problem(BaseModel):
    """RFC 9457 Problem Details (app/middlewares/problems.py), for the OpenAPI only.
    Optional members are omitted, never null."""

    type: UriReference
    title: str
    status: int
    detail: str | SkipJsonSchema[None] = None
    instance: UriReference | SkipJsonSchema[None] = None
    code: ProblemCode
    errors: list[ProblemError] | SkipJsonSchema[None] = None
