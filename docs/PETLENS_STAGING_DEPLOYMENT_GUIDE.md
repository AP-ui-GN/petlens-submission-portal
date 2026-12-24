# PetLens staging deployment guide

Prepared: 23 Dec 2026, about 9:50 PM America/New_York.

No hosting provider has been chosen. This guide is provider-neutral. Nothing has been deployed. Do not put secret values in git, chat, or this document.

## Environments

| Environment | Purpose | Google resources | Intake |
| --- | --- | --- | --- |
| Local development | Code changes and automated tests | Optional. Local tests can set `PETLENS_SKIP_DRIVE=1` | Open only for synthetic data |
| Disposable integration | Live Drive and Sheets checks | `PetLens Disposable Test Dataset` and `PetLens Disposable Test Sheet` only | Synthetic data only |
| Staging | Pre-production host, still closed to institutions | A staging spreadsheet and staging Drive tree, not the operational ones | Closed |
| Production | Institutional submissions | `Petlens Dataset` and `Data - PETLENS FORM` only after launch approval | Closed until consent and permissions are approved |

Do not point staging or disposable processes at the operational Drive or workbook.

## 1. Hosting requirements

Run two services from the same git revision:

- Web: Next.js standalone server, `node server.js`, port `PORT` default 3000
- Worker: `npx tsx src/server/worker.ts`

The repository includes a `Dockerfile` with `web` and `worker` targets. Docker is not installed in the workspace that wrote this guide, so those images were not built here. GitHub Actions has a `docker` job that builds both images. That remote job has not been observed on this branch because the branch has not been pushed.

The web container disk is disposable. In-progress upload bytes live in PostgreSQL. Finished video bytes live in Google Drive.

## 2. Database setup

Use PostgreSQL 16 or a compatible managed instance, outside the web and worker processes.

Create two roles:

- `petlens_migrator` owns the schema. Use it only in `DATABASE_MIGRATE_URL`.
- `petlens_app` is the runtime role. Use it in `DATABASE_URL`. It cannot drop tables.

Do not point staging at a database that already holds unrelated local submissions.

## 3. Web application deployment

1. Build the web image, or run `npm ci` and `npm run build` on the host.
2. Apply migrations before the web process serves traffic.
3. Start the web process with the staging secret store.
4. Check `GET /api/health` and `GET /api/health/ready`.

`next start` is not the production command when the app is built with `output: "standalone"`. The container command is `node server.js`.

## 4. Background worker deployment

Start the worker after migrations and against the same `DATABASE_URL` as the web process.

The worker claims one job at a time, renews its lease, and returns an expired lease to the queue. `archive.extract` and `sheets.sync` are claimed before `video.probe`.

Set `PETLENS_WORKER_HEALTH_PORT` and probe `GET /health`.

The browser test starts this worker itself. A staging host must run it as a separate service. The web process does not extract ZIP files.

## 5. Environment variable inventory

Required names are listed in `.env.example`. Staging needs:

- `DATABASE_URL`
- `DATABASE_MIGRATE_URL`
- `PETLENS_DATA_KEY`
- `GOOGLE_OAUTH_CLIENT_ID`
- `GOOGLE_OAUTH_CLIENT_SECRET`
- `GOOGLE_OAUTH_REFRESH_TOKEN`
- `GOOGLE_SHEET_ID`
- `GOOGLE_DATASET_ROOT_FOLDER_ID`
- `GOOGLE_INCOMING_FOLDER_ID`
- `GOOGLE_APPROVED_FOLDER_ID`
- `GOOGLE_REJECTED_FOLDER_ID`

Set `PETLENS_TRUST_PROXY=1` only when the proxy overwrites forwarded headers.

Do not set `PETLENS_ENV=production` on staging unless the production consent gate should apply. Institutional intake stays closed either way until approved consent and permissions exist.

## 6. Google OAuth configuration

The account is `petlens.app@gmail.com`. A password is never used.

Required scopes:

- `https://www.googleapis.com/auth/drive`
- `https://www.googleapis.com/auth/spreadsheets`

The recovery redirect URI is `http://127.0.0.1:53682/callback`.

The current refresh token is expired or revoked. Replace it with `docs/PETLENS_GOOGLE_OAUTH_RECOVERY.md`. `TOKEN_OK` requires both Drive and Sheets to accept the refreshed token.

A consent screen left in Testing expires refresh tokens after seven days.

## 7. Drive and Sheets configuration

Staging and disposable tests must use their own folder ids and spreadsheet id. The app checks folder parents. It does not search by folder name and it does not create the four root folders.

The sheet mirror writes the current headers, including `Additional researchers`. A header that belongs to someone else stops the write.

## 8. Domain and HTTPS

Terminate HTTPS at the proxy. The app does not terminate TLS. Serve one public origin. State-changing routes reject a mismatched `Origin`.

No domain has been registered for this release.

## 9. Database migrations

Run migrations `0001` through `0020` with the worker image:

```bash
npx tsx src/server/db/migrate.ts
```

Each file runs in a transaction and is recorded with a checksum. A changed file is refused. There are no down migrations. Roll back by restoring the matching dump.

## 10. Health checks

- Web liveness: `GET /api/health`
- Web readiness: `GET /api/health/ready` checks Postgres and that the Google names are present. It does not upload a file.
- Worker: `GET /health` when `PETLENS_WORKER_HEALTH_PORT` is set

## 11. Logging and monitoring

Logs are JSON lines from `src/server/log.ts`. Database URLs, client secrets, bearer tokens, and refresh tokens are redacted.

No external log host or error monitor is configured. Add one on the chosen host before staging traffic.

## 12. Database backups

```bash
pg_dump --format=custom --file=petlens.dump "$DATABASE_MIGRATE_URL"
```

Keep `PETLENS_DATA_KEY` and the Google secrets outside the dump. Drive is not a backup of PostgreSQL.

## 13. Restore instructions

```bash
pg_restore --clean --if-exists --dbname="$DATABASE_MIGRATE_URL" petlens.dump
```

Restore into an empty staging database first. After restore, start the worker. A job left `running` returns to the queue after its lease expires.

`scripts/restore-drill.sh` restores one database into a different empty database and refuses to overwrite the source.

## 14. Rollback instructions

Point the web and worker services at the previous image. Do not roll back an applied migration unless the matching database dump is restored.

## 15. Post-deployment testing

1. `GET /api/health` returns ok.
2. `GET /api/health/ready` returns ok.
3. Worker health returns ok.
4. OAuth check prints `TOKEN_OK` for both Drive and Sheets.
5. Disposable or staging preflight passes.
6. One synthetic submission stores a video, a duplicate filename, and a ZIP entry.
7. The sheet shows the submission, gait fields, and additional researchers.
8. A dataset user cannot download an unapproved video.
9. Production create still fails while consent is the placeholder, if the production gate is enabled.

Do not open institutional intake as part of staging deployment.
