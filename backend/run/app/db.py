from collections.abc import AsyncIterator

from fastapi import Request
from sqlalchemy import Engine
from sqlalchemy import create_engine as create_sync_engine
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.settings import Settings


def create_engine(settings: Settings) -> AsyncEngine:
    """Lazy engine: no connection is opened until first use."""
    return create_async_engine(
        settings.database_url, pool_pre_ping=True, pool_size=2, max_overflow=2
    )


def create_sessionmaker(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(engine, expire_on_commit=False)


def create_migration_engine(database_url: str) -> Engine:
    """Short-lived sync engine used only by Alembic (app/migrations/env.py)."""
    return create_sync_engine(database_url, pool_size=1, max_overflow=0)


async def session(request: Request) -> AsyncIterator[AsyncSession]:
    """FastAPI dependency: one read session per request, from app.state.sessions."""
    sessions: async_sessionmaker[AsyncSession] = request.app.state.sessions
    async with sessions() as db_session:
        yield db_session
