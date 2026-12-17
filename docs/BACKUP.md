# Backup and restore

PostgreSQL is the system of record, including in-progress upload bytes in `upload_chunks`. Google Drive and Sheets are copies. Back up the database before relying on a Drive folder as a recovery source.

## What to back up

- The external Postgres database named in `DATABASE_URL`.
- The server environment file that holds `PETLENS_DATA_KEY`, the Google refresh token, and the admin client secret. Store that file outside the database backup so a database restore does not also spread the keys.
- This git revision, so a restore uses the same migrations.

Do not back up container-local disk as if it held the uploads. The web container's disk does not.

## Example commands

Run these on the database host, not inside the web container. Replace the connection values.

```bash
pg_dump --format=custom --file=petlens.dump "$DATABASE_MIGRATE_URL"
pg_restore --clean --if-exists --dbname="$DATABASE_MIGRATE_URL" petlens.dump
```

`DATABASE_MIGRATE_URL` is the owner role. `DATABASE_URL` is `petlens_app` and cannot dump every object.

After a restore, start the worker. It resumes queued jobs. A job left `running` by a dead worker returns to the queue after 15 minutes, or sooner if the operator uses the admin retry on a failed job.

A restore was not executed in this workspace.
