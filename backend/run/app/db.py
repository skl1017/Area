from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from app.settings import Settings


def create_engine(settings: Settings) -> AsyncEngine:
    """Lazy engine: no connection is opened until first use."""
    return create_async_engine(
        settings.database_url, pool_pre_ping=True, pool_size=2, max_overflow=2
    )
