#!/bin/bash
# Creates the restricted runtime role on first Postgres start.
# PETLENS_APP_PASSWORD must be supplied by the host secret environment.
set -euo pipefail

if [ -z "${PETLENS_APP_PASSWORD:-}" ]; then
  echo "PETLENS_APP_PASSWORD is required to create petlens_app." >&2
  exit 1
fi

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_password="$PETLENS_APP_PASSWORD" <<'EOSQL'
SELECT format('CREATE ROLE petlens_app LOGIN PASSWORD %L', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'petlens_app')
\gexec
GRANT CONNECT ON DATABASE petlens TO petlens_app;
EOSQL
