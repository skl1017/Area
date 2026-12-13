import os
from dataclasses import dataclass

from sqlalchemy import make_url


def _require(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise SystemExit(f"missing required environment variable: {name}")
    return value


def _normalize_database_url(url: str) -> str:
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix) :]
    return url


def database_url_from_env() -> str:
    """DATABASE_URL alone: all that migrations need (app/migrations/env.py)."""
    return _normalize_database_url(_require("DATABASE_URL"))


@dataclass(frozen=True)
class Settings:
    port: int
    database_url: str
    amqp_url: str
    # User access tokens: auth-service JWKS, exact `iss` and `aud` claims.
    jwks_url: str
    jwt_issuer: str
    jwt_audience: str

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            port=int(os.environ.get("PORT", "8080")),
            database_url=database_url_from_env(),
            amqp_url=_require("AMQP_URL"),
            jwks_url=_require("JWKS_URL"),
            jwt_issuer=_require("JWT_ISSUER"),
            jwt_audience=_require("JWT_AUDIENCE"),
        )

    @property
    def listen_url(self) -> str:
        """database_url for psycopg itself, without the SQLAlchemy driver."""
        url = make_url(self.database_url).set(drivername="postgresql")
        return url.render_as_string(hide_password=False)
