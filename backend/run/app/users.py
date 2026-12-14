"""user.deleted (doc/api/v0/user.asyncapi.yaml): purge of a deleted user's runs."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, ValidationError
from sqlalchemy import delete, exists, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.events import Attempt, PoisonMessageError
from app.models import DeletedUser, Run


class UserDeletedData(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    userId: uuid.UUID
    deletedAt: AwareDatetime


class UserDeleted(BaseModel):
    model_config = ConfigDict(frozen=True)

    messageId: uuid.UUID
    type: Literal["user.deleted"]
    schemaVersion: Literal[1]
    occurredAt: AwareDatetime
    traceparent: str | None = None
    attempt: Attempt
    data: UserDeletedData


def parse(body: bytes) -> UserDeleted:
    try:
        return UserDeleted.model_validate_json(body)
    except ValidationError as exc:
        raise PoisonMessageError(str(exc)) from exc


async def purge(session: AsyncSession, event: UserDeleted) -> None:
    """Deletes every run of the user (their steps follow by cascade) and remembers the
    user. Idempotent: a redelivery deletes nothing more."""
    await record_deleted(session, event.data.userId, event.data.deletedAt)
    await session.execute(delete(Run).where(Run.user_id == event.data.userId))


async def record_deleted(session: AsyncSession, user_id: uuid.UUID, at: datetime) -> None:
    await session.execute(
        insert(DeletedUser).values(user_id=user_id, deleted_at=at).on_conflict_do_nothing()
    )


async def is_deleted(session: AsyncSession, user_id: uuid.UUID) -> bool:
    return bool(await session.scalar(select(exists().where(DeletedUser.user_id == user_id))))
