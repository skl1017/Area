"""The runs_guard trigger: the database refuses to rewrite a finished run, while the
late events allowed by run.asyncapi.yaml (consumer rules) still apply."""

import asyncio
import json
import uuid

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError

from app import store
from app.events import PoisonMessageError, parse
from tests import samples
from tests.conftest import seed_run

USER = uuid.UUID(samples.USER_ID)


def update(engine: Engine, run_id: uuid.UUID, assignments: str, **params) -> None:
    with engine.begin() as conn:
        conn.execute(text(f"UPDATE runs SET {assignments} WHERE id = :id"), {"id": run_id} | params)


def row(engine: Engine, run_id: uuid.UUID):
    with engine.connect() as conn:
        return conn.execute(text("SELECT * FROM runs WHERE id = :id"), {"id": run_id}).one()


@pytest.mark.parametrize(
    "assignments",
    [
        "status = 'failed'",
        "finished_at = finished_at + interval '1 second'",
        'error = \'{"nodeId": null, "code": "TIMEOUT", "message": "late"}\'::jsonb',
    ],
    ids=["status", "finished_at", "error"],
)
def test_the_outcome_of_a_finished_run_is_frozen(engine: Engine, assignments: str) -> None:
    run_id = seed_run(engine, USER, status="succeeded")
    with pytest.raises(DBAPIError, match="is finished"):
        update(engine, run_id, assignments)
    assert row(engine, run_id).status == "succeeded"


def test_a_finished_run_cannot_be_reopened(engine: Engine) -> None:
    run_id = seed_run(engine, USER, status="failed")
    with pytest.raises(DBAPIError, match="is finished"):
        update(engine, run_id, "status = 'running', finished_at = NULL, error = NULL")


@pytest.mark.parametrize("status", ["queued", "running", "cancelled"])
@pytest.mark.parametrize(
    "assignments",
    [
        "user_id = gen_random_uuid()",
        "workflow_id = gen_random_uuid()",
        "workflow_version = workflow_version + 1",
        "mode = 'test'",
        "id = gen_random_uuid()",
    ],
    ids=["user_id", "workflow_id", "workflow_version", "mode", "id"],
)
def test_the_identity_of_a_run_never_changes(engine: Engine, status: str, assignments) -> None:
    run_id = seed_run(engine, USER, status=status)
    with pytest.raises(DBAPIError, match="immutable"):
        update(engine, run_id, assignments)


def test_late_fields_still_apply_to_a_finished_run(engine: Engine) -> None:
    run_id = seed_run(engine, USER, status="succeeded")
    update(
        engine,
        run_id,
        "created_at = created_at - interval '1 second',"
        " started_at = started_at - interval '1 second', trigger_event_key = 'other'",
    )
    assert row(engine, run_id).trigger_event_key == "other"


def test_a_running_run_can_finish(engine: Engine) -> None:
    run_id = seed_run(engine, USER, status="running")
    update(engine, run_id, "status = 'succeeded', finished_at = now()")
    assert row(engine, run_id).status == "succeeded"


def test_steps_of_a_finished_run_still_move(engine: Engine) -> None:
    run_id = seed_run(
        engine,
        USER,
        status="failed",
        steps=[{"node_id": "trigger", "node_type": "t", "position": 0, "status": "skipped"}],
    )
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE run_steps SET status = 'succeeded' WHERE run_id = :id"), {"id": run_id}
        )


def _apply_all(sessions, messages: list[dict]) -> None:
    async def scenario() -> None:
        for message in messages:
            async with sessions.begin() as session:
                await store.apply(session, parse(json.dumps(message).encode()))

    asyncio.run(scenario())


def test_the_consumer_applies_late_events_to_a_finished_run(engine: Engine, sessions) -> None:
    """Non-regression T043: run.finished first, then run.queued, run.started and the
    steps, every one a valid UPDATE for the trigger."""
    run_id = str(uuid.uuid4())
    _apply_all(
        sessions,
        [
            samples.run_finished(run_id, at=5),
            samples.run_queued(run_id, at=0),
            samples.run_started(run_id, at=1),
            samples.step_completed(run_id, "trigger", at=1.5),
            samples.run_finished(run_id, at=6),
        ],
    )
    stored = row(engine, uuid.UUID(run_id))
    assert stored.status == "succeeded"
    assert stored.created_at == samples.T0


@pytest.mark.parametrize("field", ["userId", "workflowId", "workflowVersion", "mode"])
def test_an_event_that_changes_the_identity_is_poison(engine: Engine, sessions, field) -> None:
    """Refused before the UPDATE: straight to q.dead, no retry (the trigger is the
    backstop)."""
    run_id = str(uuid.uuid4())
    hijack = samples.run_queued(run_id)
    hijack["data"][field] = {
        "userId": str(uuid.uuid4()),
        "workflowId": str(uuid.uuid4()),
        "workflowVersion": 4,
        "mode": "test",
    }[field]
    with pytest.raises(PoisonMessageError, match="identity"):
        _apply_all(sessions, [samples.run_finished(run_id), hijack])
    assert str(row(engine, uuid.UUID(run_id)).user_id) == samples.USER_ID
