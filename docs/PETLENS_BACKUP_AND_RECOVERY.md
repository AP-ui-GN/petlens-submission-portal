# PetLens backup and recovery

PostgreSQL is the system of record for accounts, submissions, metadata, jobs, and object keys. Cloudflare R2 holds finished file bytes. A database dump does not contain the videos or documents.

A production restore on a chosen host has not been run. This document describes the procedure that can be tested against a disposable database.

## What to back up

- The external Postgres database named in `DATABASE_URL`.
- The host secret store that holds `PETLENS_DATA_KEY` and the R2 access keys. Store those secrets outside the database dump.
- The git revision, so a restore uses the same migrations.
- The R2 bucket objects, separately from PostgreSQL.

Do not back up container-local disk as if it held production uploads. Production refuses local disk.

## Database backup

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

After restore, check users or admin accounts, organizations, dogs, submissions, videos, and `schema_migrations`. Start the application against the drill database only.

## Restore

```bash
pg_restore --clean --if-exists --dbname="$DATABASE_MIGRATE_URL" petlens.dump
```

Then:

1. Confirm `schema_migrations` matches the git revision.
2. Start the worker, then the web process.
3. Check `GET /api/health/ready`.
4. Compare restored object keys with the R2 inventory before opening intake.

A job left `running` returns to the queue when its lease expires, usually within two minutes, or after 15 minutes if an older row has no lease. Do not blindly drain queues. Do not retry jobs that belong to `PL-2026-0001`.

## File storage recovery

Database restore does not restore R2 objects.

Run the inventory after a database restore and before opening intake:

```bash
npm run storage:inventory
npm run storage:inventory -- --checksums
```

The inventory:

1. Reads `storage_objects` keys, sizes, and SHA-256 values.
2. Skips historical Google Drive references. Those rows stay unavailable historical records.
3. Checks whether each current object is present and whether the stored size matches.
4. Optionally downloads objects and compares SHA-256. An S3 ETag is not always a SHA-256 checksum.
5. Lists bucket objects that have no database row, excluding `connectivity-tests/`.

A missing object cannot be rebuilt from PostgreSQL. Re-upload is required unless a separate object copy exists. This repository does not enable paid replication or a second storage provider.

A disposable recovery test can write an object, delete it, confirm the inventory reports it missing, then write it again and confirm the inventory is clean. That test does not recover a deleted production object.

## Recovery expectations

These are operational expectations for the current design, not measured production SLAs:

- Database recovery point: the time of the last successful dump.
- Database recovery time: dump restore plus migration check, typically minutes for the current database size, longer if the dump is remote.
- File recovery point: the objects still present in R2. Deleted objects are not recovered from PostgreSQL.
- File recovery time: inventory plus checksum comparison. Re-upload is required if an object is gone and no separate object backup exists.

## What a restore does not recover

- R2 objects that were deleted from the bucket.
- Secrets that were not stored outside the dump.
- Historical Google Drive objects. Those rows remain recorded as unavailable historical references.
