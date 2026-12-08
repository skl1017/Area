"""Alembic environment: migrations are hand-written, run through app.migrate."""

from alembic import context

connection = context.config.attributes.get("connection")
if connection is None:
    raise RuntimeError("run migrations through `python -m app.migrate`")

context.configure(connection=connection, target_metadata=None)

with context.begin_transaction():
    context.run_migrations()
