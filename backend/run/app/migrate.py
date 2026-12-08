"""Versioned schema migrations (Alembic), run at container start.

Usage: ``python -m app.migrate [upgrade|downgrade] [revision]`` (default: upgrade head).
"""

import logging
import sys
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import text

from app.db import create_migration_engine
from app.logging import setup_logging
from app.settings import Settings

log = logging.getLogger("run.migrate")

MIGRATIONS_DIR = Path(__file__).parent / "migrations"
# Serializes concurrent replicas starting at the same time.
ADVISORY_LOCK_KEY = 0x72756E5F6D6967  # "run_mig"


def _config() -> Config:
    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS_DIR))
    return cfg


def migrate(settings: Settings, action: str = "upgrade", revision: str = "head") -> None:
    if action not in ("upgrade", "downgrade"):
        raise ValueError(f"unknown migration action: {action}")
    cfg = _config()
    engine = create_migration_engine(settings)
    try:
        with engine.begin() as connection:
            lock = text("SELECT pg_advisory_xact_lock(:key)")
            connection.execute(lock, {"key": ADVISORY_LOCK_KEY})
            cfg.attributes["connection"] = connection
            getattr(command, action)(cfg, revision)
    finally:
        engine.dispose()
    log.info("migrations: %s %s done", action, revision)


if __name__ == "__main__":
    setup_logging()
    args = sys.argv[1:]
    migrate(
        Settings.from_env(),
        action=args[0] if args else "upgrade",
        revision=args[1] if len(args) > 1 else "head",
    )
