import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app import db
from app.logging import setup_logging
from app.rabbitmq import RabbitMQ
from app.routes import health
from app.settings import Settings

log = logging.getLogger("run")


def create_app() -> FastAPI:
    setup_logging()
    settings = Settings.from_env()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # Engine and connection are lazy: the service starts even if deps are down.
        app.state.engine = db.create_engine(settings)
        app.state.rabbitmq = RabbitMQ(settings.amqp_url)
        log.info("run-service started on port %d", settings.port)
        yield
        await app.state.rabbitmq.close()
        await app.state.engine.dispose()
        log.info("run-service stopped")

    app = FastAPI(title="run-service", lifespan=lifespan, docs_url=None, redoc_url=None)
    app.include_router(health.router)
    return app


app = create_app()
