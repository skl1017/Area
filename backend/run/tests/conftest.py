"""Shared fixtures: a signing key and its JWKS, and a real PostgreSQL when DATABASE_URL
is set (`make test-python` starts one). Without it, database tests are skipped."""

import os
import time
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from jwt.algorithms import OKPAlgorithm
from sqlalchemy import Engine, text

DATABASE_URL = os.environ.get("DATABASE_URL")

# app.main builds the app at import: Settings.from_env() needs these.
os.environ.setdefault("DATABASE_URL", "postgresql://unused@localhost/unused")
os.environ.setdefault("AMQP_URL", "amqp://unused@localhost/")
os.environ.setdefault("JWKS_URL", "http://unused/.well-known/jwks.json")
os.environ.setdefault("JWT_ISSUER", "http://localhost")
os.environ.setdefault("JWT_AUDIENCE", "area-api")

ISSUER = "http://localhost"
AUDIENCE = "area-api"
KID = "test-key"

PRIVATE_KEY = Ed25519PrivateKey.generate()


def jwk(private_key: Ed25519PrivateKey = PRIVATE_KEY, kid: str = KID) -> dict[str, Any]:
    public = OKPAlgorithm.to_jwk(private_key.public_key(), as_dict=True)
    return public | {"kid": kid, "alg": "EdDSA", "use": "sig"}


JWKS = {"keys": [jwk()]}


def token(
    user: uuid.UUID | str,
    role: str | None = None,
    *,
    key: Ed25519PrivateKey = PRIVATE_KEY,
    kid: str = KID,
    **claims: Any,
) -> str:
    now = int(time.time())
    payload: dict[str, Any] = {
        "iss": ISSUER,
        "aud": AUDIENCE,
        "sub": str(user),
        "iat": now,
        "exp": now + 900,
        "jti": str(uuid.uuid4()),
    }
    if role is not None:
        payload["role"] = role
    payload.update(claims)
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
    from sqlalchemy import create_engine

    sync_engine = create_engine(database_url)
    with sync_engine.begin() as conn:
        conn.execute(text("TRUNCATE runs, run_steps"))
    yield sync_engine
    sync_engine.dispose()


T0 = datetime(2026, 12, 8, 10, 0, 0, tzinfo=UTC)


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
    """Inserts a run created `at` seconds after T0, finished 1.5 s after its start
    when terminal, with the given steps (dicts of RunStep columns)."""
    from app.models import TERMINAL_RUN_STATUSES

    run_id = uuid.uuid4()
    created_at = T0 + timedelta(seconds=at)
    started_at = None if status == "queued" else created_at + timedelta(seconds=1)
    finished_at = (
        started_at + timedelta(milliseconds=1500) if status in TERMINAL_RUN_STATUSES else None
    )
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO runs (id, workflow_id, workflow_version, user_id, mode, status,"
                " trigger_event_key, error, created_at, started_at, finished_at)"
                " VALUES (:id, :workflow_id, 3, :user_id, :mode, :status, :key,"
                " CAST(:error AS jsonb), :created_at, :started_at, :finished_at)"
            ),
            {
                "id": run_id,
                "workflow_id": workflow_id or uuid.uuid4(),
                "user_id": user_id,
                "mode": mode,
                "status": status,
                "key": "123456:opened" if mode == "live" else None,
                "error": (
                    '{"nodeId": "node_2", "code": "TIMEOUT", "message": "too slow"}'
                    if status == "failed"
                    else None
                ),
                "created_at": created_at,
                "started_at": started_at,
                "finished_at": finished_at,
            },
        )
        for step in steps or []:
            conn.execute(
                text(
                    "INSERT INTO run_steps (run_id, node_id, node_type, position, status,"
                    " attempt, items_in, items_out, started_at, finished_at)"
                    " VALUES (:run_id, :node_id, :node_type, :position, :status, :attempt,"
                    " CAST(:items_in AS jsonb), CAST(:items_out AS jsonb),"
                    " :started_at, :finished_at)"
                ),
                {
                    "run_id": run_id,
                    "attempt": 1,
                    "items_in": "[]",
                    "items_out": "[]",
                    "started_at": None,
                    "finished_at": None,
                }
                | step,
            )
    return run_id
