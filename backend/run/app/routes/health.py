import asyncio

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.rabbitmq import CHECK_TIMEOUT

# Probes of Compose and Dokploy: not part of the public contract.
router = APIRouter(prefix="/health", include_in_schema=False)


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
