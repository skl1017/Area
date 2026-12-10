import json
import uuid

import pytest

from app.events import (
    PoisonMessageError,
    RunFinished,
    RunQueued,
    RunStarted,
    RunStepCompleted,
    RunStepStarted,
    parse,
)
from tests.samples import (
    run_finished,
    run_queued,
    run_started,
    step_completed,
    step_started,
)

RUN_ID = str(uuid.uuid4())


def encode(message: dict) -> bytes:
    return json.dumps(message).encode()


@pytest.mark.parametrize(
    ("message", "expected"),
    [
        (run_queued(RUN_ID), RunQueued),
        (run_started(RUN_ID), RunStarted),
        (step_started(RUN_ID, "node_2"), RunStepStarted),
        (step_completed(RUN_ID, "node_2"), RunStepCompleted),
        (run_finished(RUN_ID, status="failed"), RunFinished),
    ],
)
def test_contract_examples_parse(message: dict, expected: type) -> None:
    event = parse(encode(message))
    assert isinstance(event, expected)
    assert str(event.data.runId) == RUN_ID


def test_null_trigger_event_key_in_test_mode() -> None:
    event = parse(encode(run_queued(RUN_ID, mode="test", trigger_event_key=None)))
    assert event.data.triggerEventKey is None


@pytest.mark.parametrize(
    "mutate",
    [
        lambda m: m.update(type="run.exploded"),
        lambda m: m.update(schemaVersion=2),
        lambda m: m.pop("messageId"),
        lambda m: m.update(attempt=0),
        lambda m: m["data"].update(extra="field"),
        lambda m: m["data"].update(queuedAt="2026-12-08T10:00:00"),
        lambda m: m["data"].update(mode="dry"),
        lambda m: m["data"].update(workflowVersion=0),
    ],
    ids=[
        "unknown type",
        "schema version",
        "missing messageId",
        "attempt 0",
        "extra data field",
        "timestamp without offset",
        "unknown mode",
        "version 0",
    ],
)
def test_off_contract_message_is_poison(mutate) -> None:
    message = run_queued(RUN_ID)
    mutate(message)
    with pytest.raises(PoisonMessageError):
        parse(encode(message))


def test_invalid_json_is_poison() -> None:
    with pytest.raises(PoisonMessageError):
        parse(b"{not json")


def test_invalid_node_id_is_poison() -> None:
    message = step_started(RUN_ID, "node_2")
    message["data"]["nodeId"] = "Node-2"
    with pytest.raises(PoisonMessageError):
        parse(encode(message))


def test_run_started_needs_steps() -> None:
    message = run_started(RUN_ID)
    message["data"]["steps"] = []
    with pytest.raises(PoisonMessageError):
        parse(encode(message))
