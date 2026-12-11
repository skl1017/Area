"""Shared fixtures: a signing key and its JWKS, and a real PostgreSQL when DATABASE_URL
is set (`make test-python` starts one). Without it, database tests are skipped."""

import asyncio
import os
import time
import uuid
from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from jwt.algorithms import OKPAlgorithm
from sqlalchemy import Engine, insert, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from tests.samples import T0

ISSUER = "http://localhost"
AUDIENCE = "area-api"
KID = "test-key"

DATABASE_URL = os.environ.get("DATABASE_URL")

# app.main builds the app at import: Settings.from_env() needs these.
os.environ.setdefault("DATABASE_URL", "postgresql://unused@localhost/unused")
os.environ.setdefault("AMQP_URL", "amqp://unused@localhost/")
os.environ.setdefault("JWKS_URL", "http://unused/.well-known/jwks.json")
os.environ.setdefault("JWT_ISSUER", ISSUER)
os.environ.setdefault("JWT_AUDIENCE", AUDIENCE)

from app import db  # noqa: E402  (needs the environment above)
from app.models import TERMINAL_RUN_STATUSES, Run, RunStep  # noqa: E402

PRIVATE_KEY = Ed25519PrivateKey.generate()


def jwk(private_key: Ed25519PrivateKey = PRIVATE_KEY, kid: str = KID) -> dict[str, Any]:
    public = OKPAlgorithm.to_jwk(private_key.public_key(), as_dict=True)
    return public | {"kid": kid, "alg": "EdDSA", "use": "sig"}


JWKS = {"keys": [jwk()]}


def token(
    user: uuid.UUID | str,
    *,
    key: Ed25519PrivateKey = PRIVATE_KEY,
    kid: str = KID,
    **claims: Any,
) -> str:
    """An access token like auth-service's; a claim set to None is left out."""
    now = int(time.time())
    payload: dict[str, Any] = {
        "iss": ISSUER,
        "aud": AUDIENCE,
        "sub": str(user),
        "iat": now,
        "exp": now + 900,
        "jti": str(uuid.uuid4()),
    } | claims
    payload = {name: value for name, value in payload.items() if value is not None}
    return jwt.encode(payload, key, algorithm="EdDSA", headers={"kid": kid})


@pytest.fixture
def database_url() -> str:
    if not DATABASE_URL:
        pytest.skip("DATABASE_URL not set: run `make test-python`")
    from app.settings import database_url_from_env

    return database_url_from_env()


@pytest.fixture
def engine(database_url: str) -> Iterator[Engine]:
    """Sync engine to seed and inspect run_db (migrated to head by the caller)."""
    sync_engine = db.create_migration_engine(database_url)
    with sync_engine.begin() as conn:
        conn.execute(text("TRUNCATE runs, run_steps"))
    yield sync_engine
    sync_engine.dispose()


@pytest.fixture
def sessions(engine: Engine, database_url: str) -> Iterator[async_sessionmaker[AsyncSession]]:
    """The service's session factory. NullPool: no connection outlives the event loop
    that opened it (each asyncio.run, each TestClient request)."""
    async_engine = create_async_engine(database_url, poolclass=NullPool)
    yield db.create_sessionmaker(async_engine)
    asyncio.run(async_engine.dispose())


def seed_run(
    engine: Engine,
    user_id: uuid.UUID,
    *,
    at: float = 0,
    status: str = "succeeded",
    mode: str = "live",
    workflow_id: uuid.UUID | None = None,
    steps: list[dict[str, Any]] | None = None,
) -> uuid.UUID:
    """Inserts a run created `at` seconds after samples.T0, started 1 s later and,
    when terminal, finished 1.5 s after its start, with the given steps (RunStep
    columns)."""
    run_id = uuid.uuid4()
    created_at = T0 + timedelta(seconds=at)
    started_at = None if status == "queued" else created_at + timedelta(seconds=1)
    terminal = status in TERMINAL_RUN_STATUSES
    with engine.begin() as conn:
        conn.execute(
            insert(Run).values(
                id=run_id,
                workflow_id=workflow_id or uuid.uuid4(),
                workflow_version=3,
                user_id=user_id,
                mode=mode,
                status=status,
                trigger_event_key="123456:opened" if mode == "live" else None,
                error=(
                    {"nodeId": "node_2", "code": "TIMEOUT", "message": "too slow"}
                    if status == "failed"
                    else None
                ),
                created_at=created_at,
                started_at=started_at,
                finished_at=started_at + timedelta(milliseconds=1500) if terminal else None,
            )
        )
        for step in steps or []:
            conn.execute(insert(RunStep).values({"run_id": run_id, "attempt": 1} | step))
    return run_id
