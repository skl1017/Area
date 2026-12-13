"""Changes of runs, broadcast to the SSE streams of this replica.

The consumer of any replica applies an event, then NOTIFYs `run_changed` in the same
transaction: PostgreSQL delivers it on commit to every replica listening.
"""

import asyncio
import contextlib
import logging
import uuid
from collections import defaultdict
from collections.abc import Iterator

import psycopg
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

log = logging.getLogger("run.live")

CHANNEL = "run_changed"
PROBE_INTERVAL = 30.0
_MAX_BACKOFF = 30.0


async def notify(session: AsyncSession, run_id: uuid.UUID) -> None:
    await session.execute(select(func.pg_notify(CHANNEL, str(run_id))))


class RunChanges:
    def __init__(self, conninfo: str) -> None:
        self._conninfo = conninfo
        self._subscribers: defaultdict[uuid.UUID, set[asyncio.Event]] = defaultdict(set)

    @contextlib.contextmanager
    def subscribe(self, run_id: uuid.UUID) -> Iterator[asyncio.Event]:
        """The event is set each time the run may have changed."""
        changed = asyncio.Event()
        self._subscribers[run_id].add(changed)
        try:
            yield changed
        finally:
            subscribers = self._subscribers[run_id]
            subscribers.discard(changed)
            if not subscribers:
                del self._subscribers[run_id]

    def _wake(self, run_id: uuid.UUID) -> None:
        for changed in self._subscribers.get(run_id, ()):
            changed.set()

    def _wake_all(self) -> None:
        for subscribers in self._subscribers.values():
            for changed in subscribers:
                changed.set()

    async def run(self) -> None:
        """Listens until cancelled, reconnecting with a backoff."""
        backoff = 1.0
        while True:
            try:
                async with await psycopg.AsyncConnection.connect(
                    self._conninfo, autocommit=True
                ) as conn:
                    await conn.execute(f"LISTEN {CHANNEL}")
                    log.info("listening to %s", CHANNEL)
                    backoff = 1.0
                    # Notifications sent while no connection listened are lost.
                    self._wake_all()
                    await self._listen(conn)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                log.warning("cannot listen to %s (%r), retry in %.0fs", CHANNEL, exc, backoff)
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, _MAX_BACKOFF)

    async def _listen(self, conn: psycopg.AsyncConnection) -> None:
        while True:
            async for notification in conn.notifies(timeout=PROBE_INTERVAL):
                try:
                    run_id = uuid.UUID(notification.payload)
                except ValueError:
                    log.warning("ignored %s payload %r", CHANNEL, notification.payload)
                    continue
                self._wake(run_id)
            # A silent connection may be a dead one.
            await conn.execute("SELECT 1")
