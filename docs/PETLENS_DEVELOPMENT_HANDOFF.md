# PetLens development handoff

Prepared: 22 Dec 2026, about 11:40 PM America/New_York.

This handoff describes the local application on `cursor/controlled-integration-readiness-e680`. It is not a deployment record.

## Run locally

1. Start Postgres.
2. Set `DATABASE_URL` and `DATABASE_MIGRATE_URL`.
3. Run `npm run db:migrate`.
4. Run `npm run dev` for the web app.
5. Run `npm run worker` for background jobs.

The web process and the worker are separate. Apply migrations before either one serves traffic. Production must not set `PETLENS_SKIP_DRIVE` or `PETLENS_ADMIN_DEV_LOGIN`.

## What the portal does

A researcher enters name, email, organization, optional additional researchers, dog details, and gait metadata, then uploads MP4, MOV, or AVI files or a ZIP. PostgreSQL is the source of truth. Google Drive stores finished bytes. Google Sheets is a mirror.

Unknown and not provided stay distinct. A later submission from the same email does not change the name recorded on an earlier submission.

A refresh restores the in-progress draft and completed uploads for that browser session. A finished receipt stays visible after refresh.

## Google

Live Google access is currently blocked. The refresh token is expired or revoked. Recovery steps are in `docs/PETLENS_GOOGLE_OAUTH_RECOVERY.md`.

Disposable tests use only `PetLens Disposable Test Dataset` and `PetLens Disposable Test Sheet`. Do not point a test at `Petlens Dataset` or `Data - PETLENS FORM`.

## Operations

- Health: `GET /api/health` and `GET /api/health/ready`
- Worker health: set `PETLENS_WORKER_HEALTH_PORT`
- Failed jobs: admin submission page, retry
- Backup and restore: `docs/BACKUP.md`
- Deployment: `docs/PRODUCTION_DEPLOYMENT_GUIDE.md`
- Launch checklist: `docs/PETLENS_PRODUCTION_LAUNCH_CHECKLIST.md`

## Before staging or production

1. Replace the Google refresh token and confirm `TOKEN_OK`.
2. Run a disposable upload that includes a browser ZIP and the additional-researchers column.
3. Choose the host, domain, HTTPS proxy, and production database.
4. Keep institutional intake closed until approved consent and permission decisions exist.

Do not push, merge, or deploy without explicit approval.
