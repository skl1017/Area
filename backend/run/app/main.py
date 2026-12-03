import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from sqlalchemy.ext.asyncio import create_async_engine

from app.health import RabbitMQ, router
from app.logging import setup_logging
from app.settings import Settings

log = logging.getLogger("run")


def create_app() -> FastAPI:
    setup_logging()
    settings = Settings.from_env()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # Engine and connection are lazy: the service starts even if deps are down.
        app.state.engine = create_async_engine(
            settings.database_url, pool_pre_ping=True, pool_size=2, max_overflow=2
        )
        app.state.rabbitmq = RabbitMQ(settings.amqp_url)
        log.info("run-service started on port %d", settings.port)
        yield
        await app.state.rabbitmq.close()
        await app.state.engine.dispose()
        log.info("run-service stopped")

    app = FastAPI(title="run-service", lifespan=lifespan, docs_url=None, redoc_url=None)
    app.include_router(router)
    return app


app = create_app()
