# Deployment and operations

The web app and the worker are the two Docker targets. The probe job runs in the worker, so that image installs `ffmpeg`. GitHub Actions on `ee1595c` failed the test suite because the runner had no `ffmpeg`. The verify job now installs it before the tests. This workspace does not have Docker installed. GitHub Actions built both images for commit `0772589`. The image that includes the worker `ffmpeg` package still needs that workflow after this change.

## Required settings

See `.env.example`. Production requires `DATABASE_URL` (`petlens_app`), `DATABASE_MIGRATE_URL`, `PETLENS_DATA_KEY`, and the Google OAuth values for `petlens.app@gmail.com`. `PETLENS_SKIP_DRIVE=1` and `PETLENS_ADMIN_DEV_LOGIN=1` are ignored or rejected when `PETLENS_ENV=production`.

Upload limits:

- `UPLOAD_MAX_FILE_BYTES` default 1 GiB
- `UPLOAD_MAX_SUBMISSION_BYTES` default 8 GiB
- `UPLOAD_BATCH_SIZE` default 1, capped at 4 concurrent files in the browser
- `UPLOAD_STARTS_PER_MINUTE` default 5000
- `UPLOAD_CHUNKS_PER_MINUTE` default 20000

Those request limits are the production defaults, chosen so one institution can submit a large batch. They are not a separate test-only switch.

## Health

`GET /api/health` and `GET /api/health/ready` exist. The worker listens only when `PETLENS_WORKER_HEALTH_PORT` is set. A stuck `running` job returns to the queue after 15 minutes.

## Backups

`docs/BACKUP.md` describes `pg_dump` of `DATABASE_MIGRATE_URL` and keeping the env file out of that dump. This pass did not run a restore. A local database named `petlens_restore_drill` exists from an earlier drill. That is not a test of the production host.

Drive is not a backup of PostgreSQL. PostgreSQL is not a copy of the original video bytes once chunks are deleted.
