#!/bin/bash
# Dump one database and restore it into a new empty database.
# Refuses to restore over the source database.
set -euo pipefail
SOURCE_URL="${1:?Pass the source DATABASE_MIGRATE_URL}"
DRILL_DB="${2:-petlens_restore_drill}"
SOURCE_DB="${SOURCE_URL##*/}"
SOURCE_DB="${SOURCE_DB%%\?*}"
if [ "$SOURCE_DB" = "$DRILL_DB" ]; then
  echo "Refusing to restore a database over itself." >&2
  exit 1
fi
DUMP="$(mktemp /tmp/petlens-drill-XXXX.dump)"
pg_dump --format=custom --file="$DUMP" "$SOURCE_URL"
PGPASSWORD="${PGPASSWORD:-postgres}" psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS ${DRILL_DB}" -c "CREATE DATABASE ${DRILL_DB} OWNER petlens_app"
pg_restore --no-owner --dbname="postgres://postgres:postgres@127.0.0.1:5432/${DRILL_DB}" "$DUMP"
COUNT="$(PGPASSWORD=postgres psql -h 127.0.0.1 -U postgres -d "$DRILL_DB" -tAc "SELECT COUNT(*) FROM schema_migrations")"
echo "restore-drill database=${DRILL_DB} migrations=${COUNT}"
rm -f "$DUMP"
