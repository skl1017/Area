"""run.* messages of doc/api/v0/run.asyncapi.yaml, validated on receipt."""

import uuid
from typing import Annotated, Any, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, TypeAdapter, ValidationError

from app.models import RunMode

NodeId = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{0,63}$")]
Position = Annotated[int, Field(ge=0)]
Attempt = Annotated[int, Field(ge=1)]


class PoisonMessageError(Exception):
    """The message does not match the contract: retrying would not help."""


class _Strict(BaseModel):
    # additionalProperties: false in the contract.
    model_config = ConfigDict(extra="forbid", frozen=True)


class NodeError(_Strict):
    code: str
    message: str
    retryable: bool


class RunError(_Strict):
    nodeId: str | None
    code: str
    message: str


class StepPlan(_Strict):
    nodeId: NodeId
    nodeType: str
    position: Position


class _RunFields(_Strict):
    runId: uuid.UUID
    workflowId: uuid.UUID
    workflowVersion: Annotated[int, Field(ge=1)]
    userId: uuid.UUID
    mode: RunMode


class RunQueuedData(_RunFields):
    triggerEventKey: str | None
    queuedAt: AwareDatetime


class RunStartedData(_RunFields):
    triggerEventKey: str | None
    startedAt: AwareDatetime
    steps: Annotated[list[StepPlan], Field(min_length=1)]


class RunFinishedData(_RunFields):
    status: Literal["succeeded", "failed", "cancelled"]
    error: RunError | None
    finishedAt: AwareDatetime


class RunStepStartedData(_Strict):
    runId: uuid.UUID
    nodeId: NodeId
    nodeType: str
    position: Position
    attempt: Attempt
    startedAt: AwareDatetime


class RunStepCompletedData(_Strict):
    runId: uuid.UUID
    nodeId: NodeId
    nodeType: str
    position: Position
    attempt: Attempt
    status: Literal["succeeded", "failed"]
    itemsIn: list[dict[str, Any]]
    itemsOut: list[dict[str, Any]]
    truncated: bool
    error: NodeError | None
    startedAt: AwareDatetime
    finishedAt: AwareDatetime


class _Envelope(BaseModel):
    model_config = ConfigDict(frozen=True)

    messageId: uuid.UUID
    schemaVersion: Literal[1]
    occurredAt: AwareDatetime
    traceparent: str | None = None
    attempt: Attempt


class RunQueued(_Envelope):
    type: Literal["run.queued"]
    data: RunQueuedData


class RunStarted(_Envelope):
    type: Literal["run.started"]
    data: RunStartedData


class RunStepStarted(_Envelope):
    type: Literal["run.step.started"]
    data: RunStepStartedData


class RunStepCompleted(_Envelope):
    type: Literal["run.step.completed"]
    data: RunStepCompletedData


class RunFinished(_Envelope):
    type: Literal["run.finished"]
    data: RunFinishedData


Event = Annotated[
    RunQueued | RunStarted | RunStepStarted | RunStepCompleted | RunFinished,
    Field(discriminator="type"),
]
RunEvent = RunQueued | RunStarted | RunFinished
StepEvent = RunStepStarted | RunStepCompleted

_adapter: TypeAdapter[Event] = TypeAdapter(Event)


def parse(body: bytes) -> Event:
    try:
        return _adapter.validate_json(body)
    except ValidationError as exc:
        raise PoisonMessageError(str(exc)) from exc
