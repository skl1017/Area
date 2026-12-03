#!/bin/sh
# One database and one SQL user per service, on a single PostgreSQL instance.
# No user can connect to another service's database (see ADR 0008 spike).
set -eu

for svc in auth connector workflow run hook; do
  var="$(echo "$svc" | tr '[:lower:]' '[:upper:]')_DB_PASSWORD"
  eval "password=\${$var:?$var is not set}"
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres <<SQL
CREATE ROLE ${svc}_svc LOGIN PASSWORD '${password}';
CREATE DATABASE ${svc}_db OWNER ${svc}_svc;
REVOKE ALL ON DATABASE ${svc}_db FROM PUBLIC;
GRANT CONNECT ON DATABASE ${svc}_db TO ${svc}_svc;
SQL
done
