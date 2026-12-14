"""user.deleted: purge of a deleted user's runs (doc/api/v0/user.asyncapi.yaml)."""

import asyncio
import json
import uuid

import pytest
from sqlalchemy import Engine, text

from app import store, users
from app.events import PoisonMessageError, parse
from tests import samples

OTHER_USER = "0193a000-0000-7000-8000-0000000000aa"


def user_deleted(user_id: str, attempt: int = 1) -> dict:
    return samples.envelope(
        "user.deleted", {"userId": user_id, "deletedAt": samples.ts(100)}, attempt
    )


def _apply(sessions, apply, messages: list[dict], parser) -> None:
    async def scenario() -> None:
        for message in messages:
            async with sessions.begin() as session:
                await apply(session, parser(json.dumps(message).encode()))

    asyncio.run(scenario())


def _count(engine: Engine, sql: str, **params) -> int:
    with engine.connect() as conn:
        return conn.execute(text(sql), params).scalar_one()


def test_purge_deletes_the_runs_and_steps_of_the_user_only(engine: Engine, sessions) -> None:
    mine, theirs = str(uuid.uuid4()), str(uuid.uuid4())
    _apply(
        sessions,
        store.apply,
        samples.full_run(mine) + samples.full_run(theirs, user_id=OTHER_USER),
        parse,
    )
    assert _count(engine, "SELECT count(*) FROM run_steps WHERE run_id = :id", id=mine) > 0

    _apply(sessions, users.purge, [user_deleted(samples.USER_ID)], users.parse)

    assert _count(engine, "SELECT count(*) FROM runs WHERE user_id = :u", u=samples.USER_ID) == 0
    assert _count(engine, "SELECT count(*) FROM run_steps WHERE run_id = :id", id=mine) == 0
    assert _count(engine, "SELECT count(*) FROM runs WHERE id = :id", id=theirs) == 1
    assert (
        _count(engine, "SELECT count(*) FROM deleted_users WHERE user_id = :u", u=samples.USER_ID)
        == 1
    )


def test_purge_is_idempotent(engine: Engine, sessions) -> None:
    event = user_deleted(samples.USER_ID)
    _apply(sessions, users.purge, [event, event], users.parse)
    assert (
        _count(engine, "SELECT count(*) FROM deleted_users WHERE user_id = :u", u=samples.USER_ID)
        == 1
    )


def test_a_late_run_event_does_not_recreate_the_run(engine: Engine, sessions) -> None:
    run_id = str(uuid.uuid4())
    _apply(sessions, users.purge, [user_deleted(samples.USER_ID)], users.parse)
    _apply(
        sessions,
        store.apply,
        [samples.run_queued(run_id, at=0), samples.run_finished(run_id, at=5)],
        parse,
    )
    assert _count(engine, "SELECT count(*) FROM runs WHERE id = :id", id=run_id) == 0


@pytest.mark.parametrize(
    "body",
    [
        b"not json",
        json.dumps(samples.envelope("user.deleted", {"userId": "nope", "deletedAt": samples.ts()})),
        json.dumps(
            samples.envelope(
                "user.deleted",
                {"userId": samples.USER_ID, "deletedAt": samples.ts(), "email": "a@b.c"},
            )
        ),
        json.dumps(samples.envelope("run.queued", {"userId": samples.USER_ID})),
    ],
)
def test_invalid_messages_are_poison(body) -> None:
    with pytest.raises(PoisonMessageError):
        users.parse(body if isinstance(body, bytes) else body.encode())
