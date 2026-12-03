#!/bin/sh
# One database and one SQL user per service, on a single PostgreSQL instance.
# No user can connect to another service's database (see ADR 0008 spike).
set -eu

for svc in auth connector workflow run hook; do
  var="$(echo "$svc" | tr '[:lower:]' '[:upper:]')_DB_PASSWORD"
  eval "password=\${$var:?$var is not set}"
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres \
    -v role="${svc}_svc" -v db="${svc}_db" -v password="$password" \
    -f /docker-entrypoint-initdb.d/sql/create-service-database.sql
done
