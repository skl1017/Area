"""Reads of GET /runs and GET /runs/{runId}. A run is visible to its owner only,
except to an admin on GET /runs/{runId}."""

import base64
import binascii
import json
import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import Select, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.middlewares.auth import Principal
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
            created_at = datetime.fromisoformat(data["c"])
            if created_at.tzinfo is None:
                raise ValueError("naive datetime")
            return cls(created_at=created_at, id=uuid.UUID(data["i"]))
        except (binascii.Error, UnicodeDecodeError, ValueError, KeyError, TypeError) as exc:
            raise InvalidCursorError(str(exc)) from exc


@dataclass(frozen=True)
class RunFilters:
    workflow_id: uuid.UUID | None = None
    status: RunStatus | None = None
    mode: RunMode | None = None


async def list_runs(
    session: AsyncSession,
    user_id: uuid.UUID,
    filters: RunFilters,
    limit: int,
    cursor: Cursor | None,
) -> tuple[list[Run], Cursor | None]:
    """The user's runs, most recent first (index ix_runs_user_recent), and the
    cursor of the next page, None on the last one."""
    query: Select[tuple[Run]] = select(Run).where(Run.user_id == user_id)
    if filters.workflow_id is not None:
        query = query.where(Run.workflow_id == filters.workflow_id)
    if filters.status is not None:
        query = query.where(Run.status == filters.status)
    if filters.mode is not None:
        query = query.where(Run.mode == filters.mode)
    if cursor is not None:
        query = query.where(tuple_(Run.created_at, Run.id) < tuple_(cursor.created_at, cursor.id))
    query = query.order_by(Run.created_at.desc(), Run.id.desc()).limit(limit + 1)

    runs = list((await session.scalars(query)).all())
    if len(runs) <= limit:
        return runs, None
    last = runs[limit - 1]
    return runs[:limit], Cursor(created_at=last.created_at, id=last.id)


async def get_run(session: AsyncSession, run_id: uuid.UUID, principal: Principal) -> Run | None:
    """None when the run does not exist or belongs to someone else (answered 404,
    never 403, so that its existence is not revealed)."""
    query = select(Run).where(Run.id == run_id).options(selectinload(Run.steps))
    if not principal.is_admin:
        query = query.where(Run.user_id == principal.user_id)
    return (await session.scalars(query)).one_or_none()
