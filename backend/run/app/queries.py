"""Reads of GET /runs and GET /runs/{runId}."""

import base64
import binascii
import json
import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import Select, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import Run, RunMode, RunStatus


class InvalidCursorError(ValueError):
    pass


@dataclass(frozen=True)
class Cursor:
    """Position after the last run of a page, in (created_at DESC, id DESC) order."""

    created_at: datetime
    id: uuid.UUID

    def encode(self) -> str:
        raw = json.dumps({"c": self.created_at.isoformat(), "i": str(self.id)})
        return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")

    @classmethod
    def decode(cls, value: str) -> Cursor:
        try:
            raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
            data = json.loads(raw)
            if not (
                isinstance(data, dict)
                and isinstance(data.get("c"), str)
                and isinstance(data.get("i"), str)
            ):
                raise ValueError("malformed cursor")
            created_at = datetime.fromisoformat(data["c"])
            if created_at.tzinfo is None:
                raise ValueError("naive datetime")
            return cls(created_at=created_at, id=uuid.UUID(data["i"]))
        except (binascii.Error, ValueError) as exc:
            raise InvalidCursorError(str(exc)) from exc


async def list_runs(
    session: AsyncSession,
    user_id: uuid.UUID,
    limit: int,
    cursor: Cursor | None,
    *,
    workflow_id: uuid.UUID | None = None,
    status: RunStatus | None = None,
    mode: RunMode | None = None,
) -> tuple[list[Run], Cursor | None]:
    """The user's runs, most recent first (index ix_runs_user_recent), and the
    cursor of the next page, None on the last one."""
    query: Select[tuple[Run]] = select(Run).where(Run.user_id == user_id)
    for column, value in ((Run.workflow_id, workflow_id), (Run.status, status), (Run.mode, mode)):
        if value is not None:
            query = query.where(column == value)
    if cursor is not None:
        query = query.where(tuple_(Run.created_at, Run.id) < tuple_(cursor.created_at, cursor.id))
    query = query.order_by(Run.created_at.desc(), Run.id.desc()).limit(limit + 1)

    runs = list((await session.scalars(query)).all())
    if len(runs) <= limit:
        return runs, None
    last = runs[limit - 1]
    return runs[:limit], Cursor(created_at=last.created_at, id=last.id)


async def get_run(
    session: AsyncSession, run_id: uuid.UUID, owner_id: uuid.UUID | None
) -> Run | None:
    """The run with its steps, if it belongs to owner_id (None: any owner). None when
    absent or someone else's: answered 404, never 403, so its existence is not revealed."""
    query = select(Run).where(Run.id == run_id).options(selectinload(Run.steps))
    if owner_id is not None:
        query = query.where(Run.user_id == owner_id)
    return (await session.scalars(query)).one_or_none()
