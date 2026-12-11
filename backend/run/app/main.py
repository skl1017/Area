import asyncio
import contextlib
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app import db, openapi
from app.consumer import RunEventConsumer
from app.logging import setup_logging
from app.middlewares import problems
from app.middlewares.auth import JwksCache, TokenVerifier, http_fetcher
from app.rabbitmq import RabbitMQ
from app.routes import health, runs
from app.settings import Settings

log = logging.getLogger("run")


def create_app() -> FastAPI:
    setup_logging()
    settings = Settings.from_env()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # Engine and connection are lazy: the service starts even if deps are down.
        app.state.engine = db.create_engine(settings)
        app.state.sessions = db.create_sessionmaker(app.state.engine)
        app.state.verifier = TokenVerifier(
            JwksCache(http_fetcher(settings.jwks_url)), settings.jwt_issuer, settings.jwt_audience
        )
        app.state.rabbitmq = RabbitMQ(settings.amqp_url)
        consumer = RunEventConsumer(app.state.rabbitmq, app.state.sessions)
        consuming = asyncio.create_task(consumer.run(), name="run-event-consumer")
        log.info("run-service started on port %d", settings.port)
        yield
        consuming.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await consuming
        await app.state.rabbitmq.close()
        await app.state.engine.dispose()
        log.info("run-service stopped")

    # /openapi.json is not routed by the gateway: only /api/v1/runs is public.
    app = FastAPI(
        title="AREA run-service",
        version="0.1.0",
        summary="History of workflow runs and of their steps.",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url="/openapi.json",
    )
    problems.install(app)
    openapi.install(app)
    app.include_router(health.router)
    app.include_router(runs.router)
    return app


app = create_app()
