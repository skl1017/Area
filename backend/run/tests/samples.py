"""run.* messages built from the examples of doc/api/v0/run.asyncapi.yaml.

Shared by the tests and scripts/simulate_run.py.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

WORKFLOW_ID = "3f1b8c2e-1d4a-4b6f-9a2c-5e7d8f9a0b1c"
USER_ID = "8a2d4e6f-0b1c-4d3e-8f5a-6b7c8d9e0f1a"
T0 = datetime(2026, 12, 8, 10, 0, 0, tzinfo=UTC)

STEPS = [
    {"nodeId": "trigger", "nodeType": "github.issue_opened", "position": 0},
    {"nodeId": "node_1", "nodeType": "condition.label_contains", "position": 1},
    {"nodeId": "node_2", "nodeType": "discord.send_message", "position": 2},
]
_STEP = {step["nodeId"]: step for step in STEPS}


def ts(seconds: float = 0) -> str:
    """RFC 3339, UTC, milliseconds, `seconds` after T0."""
    return (
        (T0 + timedelta(seconds=seconds)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    )


def envelope(type_: str, data: dict[str, Any], attempt: int = 1) -> dict[str, Any]:
    return {
        "messageId": str(uuid.uuid4()),
        "type": type_,
        "schemaVersion": 1,
        "occurredAt": ts(),
        "attempt": attempt,
        "data": data,
    }


def _run_fields(run_id: str, mode: str, user_id: str) -> dict[str, Any]:
    return {
        "runId": run_id,
        "workflowId": WORKFLOW_ID,
        "workflowVersion": 3,
        "userId": user_id,
        "mode": mode,
    }


def run_queued(
    run_id: str,
    at: float = 0,
    mode: str = "live",
    trigger_event_key: str | None = "123456:opened",
    user_id: str = USER_ID,
) -> dict[str, Any]:
    data = _run_fields(run_id, mode, user_id) | {
        "triggerEventKey": trigger_event_key,
        "queuedAt": ts(at),
    }
    return envelope("run.queued", data)


def run_started(
    run_id: str, at: float = 1, mode: str = "live", user_id: str = USER_ID
) -> dict[str, Any]:
    data = _run_fields(run_id, mode, user_id) | {
        "triggerEventKey": "123456:opened" if mode == "live" else None,
        "startedAt": ts(at),
        "steps": STEPS,
    }
    return envelope("run.started", data)


def step_started(run_id: str, node_id: str, at: float = 1.5, attempt: int = 1) -> dict[str, Any]:
    data = {"runId": run_id, "nodeId": node_id, **_node(node_id)} | {
        "attempt": attempt,
        "startedAt": ts(at),
    }
    return envelope("run.step.started", data)


def step_completed(
    run_id: str,
    node_id: str,
    at: float = 1.9,
    attempt: int = 1,
    status: str = "succeeded",
) -> dict[str, Any]:
    failed = status == "failed"
    data = {"runId": run_id, "nodeId": node_id, **_node(node_id)} | {
        "attempt": attempt,
        "status": status,
        "itemsIn": [{"channelId": "1122334455", "content": "Critical issue", "token": "***"}],
        "itemsOut": [] if failed else [{"messageId": "998877665544"}],
        "truncated": False,
        "error": (
            {"code": "MISSING_VALUE", "message": 'input "content" is required', "retryable": False}
            if failed
            else None
        ),
        "startedAt": ts(at - 0.4),
        "finishedAt": ts(at),
    }
    return envelope("run.step.completed", data)


def run_finished(
    run_id: str,
    at: float = 2,
    status: str = "succeeded",
    mode: str = "live",
    user_id: str = USER_ID,
) -> dict[str, Any]:
    error = (
        {"nodeId": "node_2", "code": "MISSING_VALUE", "message": 'input "content" is required'}
        if status == "failed"
        else None
    )
    data = _run_fields(run_id, mode, user_id) | {
        "status": status,
        "error": error,
        "finishedAt": ts(at),
    }
    return envelope("run.finished", data)


def full_run(run_id: str, user_id: str = USER_ID) -> list[dict[str, Any]]:
    """A successful three-node run, in the order the producers publish it."""
    messages = [run_queued(run_id, at=0, user_id=user_id), run_started(run_id, 1, user_id=user_id)]
    for i, step in enumerate(STEPS):
        start = 1.2 + i * 0.5
        messages.append(step_started(run_id, step["nodeId"], at=start))
        messages.append(step_completed(run_id, step["nodeId"], at=start + 0.4))
    messages.append(run_finished(run_id, at=3, user_id=user_id))
    return messages


def _node(node_id: str) -> dict[str, Any]:
    step = _STEP[node_id]
    return {"nodeType": step["nodeType"], "position": step["position"]}
