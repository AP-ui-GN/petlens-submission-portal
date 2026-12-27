# PetLens operations runbook

Prepared: 23 Dec 2026, about 10:45 PM America/New_York.

No secret values belong in this file. Names only.

## Processes

| Process | Command | Needs |
| --- | --- | --- |
| Web | `node server.js` in the web image | `DATABASE_URL` as `petlens_app` |
| Worker | `npx tsx src/server/worker.ts` | Same database. `ffmpeg` for `video.probe` |
| Migrations | `npx tsx src/server/db/migrate.ts` | `DATABASE_MIGRATE_URL` before traffic |

Production must set `PETLENS_ENV=production` and the names in `docs/PETLENS_ENVIRONMENT_CONFIGURATION.md`. The web process and the worker refuse to start when that configuration is incomplete.

## Health

- `GET /api/health` is liveness only.
- `GET /api/health/ready` checks Postgres and production configuration.
- Worker `GET /health` checks Postgres when `PETLENS_WORKER_HEALTH_PORT` is set.

## Queue

The worker claims jobs with `FOR UPDATE SKIP LOCKED`. `archive.extract` and `sheets.sync` are claimed before `video.probe`. A lease lasts two minutes and is renewed while the job runs. An expired lease returns to the queue. A job with no lease returns after 15 minutes.

Inspect before acting:

```bash
psql "$DATABASE_URL" -c "SELECT id, kind, status, attempts, payload, last_error FROM jobs WHERE status IN ('queued', 'running', 'failed') ORDER BY id;"
```

Do not retry, move, or delete jobs for `PL-2026-0001`. Do not drain a queue blindly. The admin submission page lists queued, running, and failed jobs for that submission. Retry is available only for a failed job that belongs to that submission.

## Stuck submission

1. Confirm the submission id and intake status.
2. Check upload sessions that are `failed`, `uploading`, `reserved`, or `expired`.
3. Check archive status. Finalize waits until every archive is `extracted` or `rejected`.
4. Check `sheet_sync_state`. A finalized submission can be stored while the sheet row is still pending.
5. If Google returns `invalid_grant`, stop. Recover OAuth with `docs/PETLENS_GOOGLE_OAUTH_RECOVERY.md`. Do not retry the expired token in a loop.

## Google

Live Drive and Sheets work requires a refresh token that prints `TOKEN_OK` from:

```bash
PETLENS_OAUTH_ENV_FILE=.env.disposable.local npx tsx scripts/recover-google-oauth.ts check
```

Disposable tests must pass preflight as `petlens.app@gmail.com` against `PetLens Disposable Test Dataset` and `PetLens Disposable Test Sheet`. Never use `Petlens Dataset` or `Data - PETLENS FORM` for a test.

## Logs

Logs are JSON lines from `src/server/log.ts`. `worker.batch` reports how many jobs ran. `worker.crash` is the failure line. There is no separate metrics service and no external error tracker in this repository.

## Backup

Follow `docs/PETLENS_BACKUP_AND_RECOVERY.md`. After a restore, start the worker and leave intake closed until records are compared.

## Intake

Production create stays closed while consent is a placeholder or permissions are unconfigured. Do not open institutional intake from this runbook.
