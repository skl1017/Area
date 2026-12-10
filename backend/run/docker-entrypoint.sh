#!/bin/sh
# Migration step: bring run_db to the latest Alembic revision, then start the service.
set -eu
alembic upgrade head
exec "$@"
