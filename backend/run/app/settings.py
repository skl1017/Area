import os
from dataclasses import dataclass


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


@dataclass(frozen=True)
class Settings:
    port: int
    database_url: str
    amqp_url: str

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            port=int(os.environ.get("PORT", "8080")),
            database_url=_normalize_database_url(_require("DATABASE_URL")),
            amqp_url=_require("AMQP_URL"),
        )
