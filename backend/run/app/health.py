import asyncio

import aio_pika
from aio_pika.abc import AbstractRobustConnection
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

CHECK_TIMEOUT = 2.0

router = APIRouter(prefix="/health")


class RabbitMQ:
    """Lazily created robust connection; reconnects on demand."""

    def __init__(self, url: str) -> None:
        self._url = url
        self._connection: AbstractRobustConnection | None = None
        self._lock = asyncio.Lock()

    async def check(self) -> None:
        async with self._lock:
            if self._connection is None or self._connection.is_closed:
                self._connection = await aio_pika.connect_robust(self._url, timeout=CHECK_TIMEOUT)
            # Probe the live connection: fails if the broker went away.
            channel = await self._connection.channel()
            await channel.close()

    async def close(self) -> None:
        if self._connection is not None:
            await self._connection.close()


async def _run(check) -> str:
    try:
        await asyncio.wait_for(check(), CHECK_TIMEOUT)
    except TimeoutError:
        return "error: timeout"
    except Exception as exc:
        return f"error: {type(exc).__name__}"
    return "ok"


async def _check_postgres(engine: AsyncEngine) -> None:
    async with engine.connect() as conn:
        await conn.execute(text("SELECT 1"))


@router.get("/live")
async def live() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/ready")
async def ready(request: Request) -> JSONResponse:
    state = request.app.state
    postgres, rabbitmq = await asyncio.gather(
        _run(lambda: _check_postgres(state.engine)),
        _run(state.rabbitmq.check),
    )
    checks = {"postgres": postgres, "rabbitmq": rabbitmq}
    ok = all(v == "ok" for v in checks.values())
    return JSONResponse(
        {"status": "ok" if ok else "error", "checks": checks},
        status_code=200 if ok else 503,
    )
