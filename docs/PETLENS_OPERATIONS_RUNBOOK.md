# PetLens operations runbook

No secret values belong in this file. Names only.

## Processes

| Process | Command | Needs |
| --- | --- | --- |
| Web | `node server.js` in the web image | `DATABASE_URL` as `petlens_app`, R2 names |
| Worker | `npx tsx src/server/worker.ts` | Same database and R2 names. `ffmpeg` for `video.probe` |
| Migrations | `npx tsx src/server/db/migrate.ts` | `DATABASE_MIGRATE_URL` before traffic |
| Storage probe | `npm run storage:probe` | Same R2 names as the process being tested |

Production must set `PETLENS_ENV=production` and the names in `docs/PETLENS_ENVIRONMENT_CONFIGURATION.md`. The web process and the worker refuse to start when that configuration is incomplete.

## Health

- `GET /api/health` is liveness only.
- `GET /api/health/ready` checks Postgres, production configuration, and a live R2 bucket check.
- Worker `GET /health` checks Postgres and R2 when `PETLENS_WORKER_HEALTH_PORT` is set.
- `/admin/storage` runs the write, read, verify, and delete connection test.

## Queue

The worker claims jobs with `FOR UPDATE SKIP LOCKED`. A lease lasts two minutes and is renewed while the job runs. An expired lease returns to the queue. A job with no lease returns after 15 minutes.

Inspect before acting:

```bash
psql "$DATABASE_URL" -c "SELECT id, kind, status, attempts, payload, last_error FROM jobs WHERE status IN ('queued', 'running', 'failed') ORDER BY id;"
```

Do not retry, move, or delete jobs for `PL-2026-0001`. Do not drain a queue blindly. The admin submission page lists queued, running, and failed jobs for that submission. Retry is available only for a failed job that belongs to that submission.

## Stuck submission

1. Confirm the submission id and intake status.
2. Check upload sessions that are `failed`, `uploading`, `reserved`, or `expired`.
3. Check archive status. Finalize waits until every archive is `extracted` or `rejected`.
4. Run the storage connection test if uploads fail before bytes reach R2.

## Storage

R2 setup, CORS, and the connection test are in `docs/PETLENS_R2_SETUP.md`. Production never falls back to local disk.

## Logs

Logs are JSON lines from `src/server/log.ts`. `worker.batch` reports how many jobs ran. `worker.crash` is the failure line. `worker.storage` reports the worker bucket check. There is no separate metrics service and no external error tracker in this repository.

## Backup

Follow `docs/PETLENS_BACKUP_AND_RECOVERY.md`. After a restore, start the worker and compare database object keys with the R2 inventory.

## Intake

Consent forms are not a production launch gate at this stage. Production uploads still require configured R2 storage. Dataset access still requires authorization.
