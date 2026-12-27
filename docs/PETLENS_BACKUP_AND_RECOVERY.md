# PetLens backup and recovery

Prepared: 23 Dec 2026, about 10:45 PM America/New_York.

PostgreSQL is the system of record, including in-progress upload bytes in `upload_chunks`. Google Drive holds finished file bytes. Google Sheets is a mirror. Back up the database before treating a Drive folder as a recovery source.

A production restore has not been run on a chosen host. An earlier drill restored a different dump into `petlens_restore_drill`. A restore of a database that holds `PL-2026-0001` was not run.

## What to back up

- The external Postgres database named in `DATABASE_URL`.
- The host secret store that holds `PETLENS_DATA_KEY`, the Google refresh token, and the OAuth client secret. Store those secrets outside the database dump.
- The git revision, so a restore uses the same migrations.

Do not back up container-local disk as if it held the uploads. The web container disk does not.

Drive files are not in the database dump. Restoring PostgreSQL does not move Drive files back. After a restore, compare stored Drive ids with the database before opening intake.

## Backup

Run this on the database host, not inside the web container. Use the migration role.

```bash
pg_dump --format=custom --file=petlens.dump "$DATABASE_MIGRATE_URL"
```

`petlens_app` cannot dump every object.

Keep dumps encrypted and off the application host. Verify a dump by restoring it into a different database name.

## Restore drill

`scripts/restore-drill.sh` dumps one database and restores it into a new empty database. It refuses to restore over the source.

```bash
scripts/restore-drill.sh "$DATABASE_MIGRATE_URL" petlens_restore_drill
```

The drill database name must not be the source database, and must not be `petlens`, `petlens_live_disposable`, or a production database.

## Restore

```bash
pg_restore --clean --if-exists --dbname="$DATABASE_MIGRATE_URL" petlens.dump
```

Then:

1. Confirm `schema_migrations` matches the git revision.
2. Start the worker, then the web process.
3. Check `GET /api/health/ready`.
4. Leave intake closed until the restored submissions, Drive ids, and sheet rows have been compared.

A job left `running` returns to the queue when its lease expires, usually within two minutes, or after 15 minutes if an older row has no lease. Do not blindly drain queues. Do not retry jobs that belong to `PL-2026-0001`.

## What a restore does not recover

- A refresh token that Google has revoked. Recover OAuth separately.
- Drive files deleted outside the application.
- Sheet tabs edited by hand.
- Consent wording that was never approved.
