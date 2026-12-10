"""Alembic environment, driven by the CLI (alembic.ini).

- Image start: docker-entrypoint.sh runs `alembic upgrade head`.
- Development: `make migration-run m="..."` autogenerates a revision from app.models.
"""

from alembic import context
from sqlalchemy import Connection, text

from app.db import create_migration_engine
from app.logging import setup_logging
from app.models import Base
from app.settings import database_url_from_env

target_metadata = Base.metadata
# Serializes replicas that start at the same time: one migrates, the others wait.
ADVISORY_LOCK_KEY = 0x72756E5F6D6967  # "run_mig"


def run_migrations(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata, compare_type=True)
    with context.begin_transaction():
        context.run_migrations()


if context.is_offline_mode():
    raise RuntimeError("offline mode is not supported: migrations need a database")

setup_logging()
engine = create_migration_engine(database_url_from_env())
try:
    with engine.begin() as connection:
        connection.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": ADVISORY_LOCK_KEY})
        run_migrations(connection)
finally:
    engine.dispose()
