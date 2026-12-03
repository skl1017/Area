#!/bin/sh
# One database and one SQL user per service, on a single PostgreSQL instance.
# No user can connect to another service's database.
set -eu

for svc in auth connector workflow run hook; do
  psql -v ON_ERROR_STOP=1 -U postgres <<SQL
CREATE ROLE ${svc}_svc LOGIN PASSWORD '${SERVICE_PASSWORD}';
CREATE DATABASE ${svc}_db OWNER ${svc}_svc;
REVOKE ALL ON DATABASE ${svc}_db FROM PUBLIC;
GRANT CONNECT ON DATABASE ${svc}_db TO ${svc}_svc;
SQL
done
