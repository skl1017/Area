"""RunChanges against a real PostgreSQL: store.apply notifies on commit only, and
each follower is woken for its own run."""

import asyncio
import contextlib
import json
import uuid

import pytest

from app import store
from app.events import parse
from app.live import RunChanges
from app.settings import Settings
from tests import samples

TIMEOUT = 5


async def apply(sessions, message: dict) -> None:
    async with sessions.begin() as session:
        await store.apply(session, parse(json.dumps(message).encode()))


@contextlib.asynccontextmanager
async def listening(changes: RunChanges):
    task = asyncio.create_task(changes.run())
    try:
        with changes.subscribe(uuid.uuid4()) as connected:
            await asyncio.wait_for(connected.wait(), TIMEOUT)
        yield
    finally:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


def test_followers_are_woken_when_the_listener_connects(database_url: str) -> None:
    async def scenario() -> None:
        changes = RunChanges(Settings.from_env().listen_url)
        with changes.subscribe(uuid.uuid4()) as changed:
            async with listening(changes):
                assert changed.is_set()

    asyncio.run(scenario())


def test_a_committed_event_wakes_the_followers_of_its_run_only(engine, sessions) -> None:
    mine, other = uuid.uuid4(), uuid.uuid4()

    async def scenario() -> None:
        changes = RunChanges(Settings.from_env().listen_url)
        async with listening(changes):
            with changes.subscribe(mine) as mine_changed, changes.subscribe(other) as other_changed:
                await apply(sessions, samples.run_queued(str(mine)))
                await asyncio.wait_for(mine_changed.wait(), TIMEOUT)
                assert not other_changed.is_set()

    asyncio.run(scenario())


def test_a_rolled_back_event_wakes_nobody(engine, sessions) -> None:
    rolled_back, committed = uuid.uuid4(), uuid.uuid4()

    async def scenario() -> None:
        changes = RunChanges(Settings.from_env().listen_url)
        async with listening(changes):
            with (
                changes.subscribe(rolled_back) as rolled_back_changed,
                changes.subscribe(committed) as committed_changed,
            ):
                with pytest.raises(RuntimeError):
                    async with sessions.begin() as session:
                        message = samples.run_queued(str(rolled_back))
                        await store.apply(session, parse(json.dumps(message).encode()))
                        raise RuntimeError("rollback")
                await apply(sessions, samples.run_queued(str(committed)))
                await asyncio.wait_for(committed_changed.wait(), TIMEOUT)
                assert not rolled_back_changed.is_set()

    asyncio.run(scenario())
