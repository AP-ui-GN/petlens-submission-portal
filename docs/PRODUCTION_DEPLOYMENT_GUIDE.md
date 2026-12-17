# Production deployment

Nothing in this repository has been deployed. Pick the host yourself. The application expects two containers and one Postgres database that is not inside either image.

Docker is not installed in the workspace that prepared this guide. Neither image has been built here. Do not treat a document as a successful build. `.github/workflows/ci.yml` builds both targets on GitHub-hosted runners. That workflow had not been observed to pass at the time it was added.

## Images

```bash
docker build --target web -t petlens-web .
docker build --target worker -t petlens-worker .
```

`.dockerignore` keeps `.env`, `.env.local`, and `node_modules` out of the build context. Secrets belong in the host secret store and are passed at run time with `--env-file`. Do not put that file in the repository.

The web image listens on `PORT` (default 3000) and runs `node server.js`. It contains the built app and the SQL migration files. It does not contain the TypeScript migrator, so do not try to migrate from inside the web container.

The worker image contains the sources and `tsx`. Its default command is `npx tsx src/server/worker.ts`. Override that command once to apply migrations:

```bash
docker run --rm --env-file /path/to/secrets.env petlens-worker npx tsx src/server/db/migrate.ts
docker run --rm --env-file /path/to/secrets.env -e PORT=3000 -p 3000:3000 petlens-web
docker run --rm --env-file /path/to/secrets.env -e PETLENS_WORKER_HEALTH_PORT=3001 -p 3001:3001 petlens-worker
```

Apply migrations before the web container serves traffic. Both containers use the same external `DATABASE_URL`. Only the migration command uses `DATABASE_MIGRATE_URL`.

Stop a container with `docker stop`. The worker handles SIGTERM and finishes the current batch.

## PostgreSQL

Use Postgres 16 or a compatible managed instance. Create two roles:

- `petlens_migrator` owns the schema. Put it in `DATABASE_MIGRATE_URL`.
- `petlens_app` is the runtime role. Put it in `DATABASE_URL`. It can read and write rows. It cannot drop tables. It can delete only from `upload_chunks`.

The database volume must hold `upload_chunks` for every in-progress upload. Video bytes that have finished uploading live in Google Drive, not on the container disk. The web container's disk is disposable.

## Environment

Copy names from `.env.example`. Production (`PETLENS_ENV=production`) requires:

| Name | Purpose |
| --- | --- |
| `DATABASE_URL` | `petlens_app` connection |
| `DATABASE_MIGRATE_URL` | Migration role. Used only by the migrate command |
| `PETLENS_DATA_KEY` | 32-byte hex key for upload session state |
| `GOOGLE_OAUTH_CLIENT_ID` | OAuth client for `petlens.app@gmail.com` |
| `GOOGLE_OAUTH_CLIENT_SECRET` | Matching client secret. Not a password |
| `GOOGLE_OAUTH_REFRESH_TOKEN` | Refresh token for that same account |
| `GOOGLE_SHEET_ID` | Spreadsheet for this environment. Production uses `Data - PETLENS FORM`. A disposable test uses a different id |
| `GOOGLE_DATASET_ROOT_FOLDER_ID` | Existing dataset root for this environment |
| `GOOGLE_INCOMING_FOLDER_ID` | Existing incoming folder under that root |
| `GOOGLE_APPROVED_FOLDER_ID` | Existing approved folder under that root |
| `GOOGLE_REJECTED_FOLDER_ID` | Existing rejected folder under that root |
| `GOOGLE_ADMIN_AUDIENCE` | Optional. Comma-separated ID-token audiences. When unset, the audience is `GOOGLE_OAUTH_CLIENT_ID` |

Also set `PETLENS_TRUST_PROXY=1` only when a reverse proxy overwrites `X-Forwarded-For`, `X-Forwarded-Host`, and `X-Forwarded-Proto`. If the proxy forwards the caller's values, rate limits and the origin check can be spoofed.

`PETLENS_ADMIN_DEV_LOGIN` is ignored when `PETLENS_ENV=production`. Do not set it there.

Turnstile stays off until `PETLENS_CAPTCHA_PROVIDER=turnstile` and `PETLENS_CAPTCHA_SECRET` are set. Leave both unset if you have not chosen Turnstile.

Do not paste secret values into chat, Gemini, or a commit.

## Google OAuth

The refresh token must belong to `petlens.app@gmail.com`. Admin sign-in verifies a Google ID token locally against Google's published signing keys. The token is not sent to `tokeninfo`. Its issuer must be `accounts.google.com` or `https://accounts.google.com`, its signature must be RS256, its email must be verified, and its audience must be `GOOGLE_ADMIN_AUDIENCE` or, if that is unset, `GOOGLE_OAUTH_CLIENT_ID`.

If the admin sign-in client is different from the Drive client, set `GOOGLE_ADMIN_AUDIENCE` to the admin client id. The value is an audience, not a secret. The client secret still stays in the secret store.

A consent screen left in Testing makes the refresh token expire after seven days. Moving it to production is a Google verification decision, not an application change.

## HTTPS

Terminate TLS at the proxy in front of the web process. The app does not terminate TLS itself. With `PETLENS_ENV=production`, the admin session cookie is `Secure` and `HttpOnly`. The CSRF cookie is `HttpOnly` as well. The admin page reads it on the server and puts it in the form.

Serve the site on one public origin. State-changing routes reject a request whose `Origin` host does not match the host the proxy presents.

## Migrations

Migrations `0001` through `0014` run in filename order. Each file is applied inside a transaction and recorded with a checksum. A file that changes after it was applied is refused. There are no down migrations.

The database that holds `PL-2026-0001` (`petlens_google_test` in this workspace) has been migrated only through `0011`. Do not point production at that database. A new production database should get every migration, including `0014`, before the first submission.

## Backup and restore

```bash
pg_dump --format=custom --file=petlens.dump "$DATABASE_MIGRATE_URL"
pg_restore --clean --if-exists --dbname="$DATABASE_MIGRATE_URL" petlens.dump
```

`petlens_app` cannot dump every object. Use the migration role. Keep `PETLENS_DATA_KEY` and the Google secrets outside the database dump. After a restore, start the worker. Jobs left `running` return to the queue after 15 minutes.

A restore of the database that holds `PL-2026-0001` was not run. An earlier drill restored a different dump into `petlens_restore_drill`.

## Deploy and roll back

1. Build both images from the same git revision.
2. Restore or create the database and run the migrate command from the worker image.
3. Start the worker, then the web process.
4. Check `GET /api/health` and `GET /api/health/ready`. Ready stays failed until the database answers and every name in `GOOGLE_ENV_NAMES` is set.

To roll back, point both services at the previous image. Do not roll back a migration that has already been applied unless you restore the matching database dump.

## Monitoring and health

- Web liveness: `GET /api/health` returns `{ "ok": true }` without checking Google.
- Web readiness: `GET /api/health/ready` checks Postgres and that the Google names are present. It does not upload a file.
- Worker: set `PETLENS_WORKER_HEALTH_PORT` and request `GET /health`. The image has no Docker `HEALTHCHECK`, because the port is optional. Add a probe on that port in the host.
- Logs are JSON lines from `src/server/log.ts`. Database URLs, `GOCSPX-` secrets, bearer tokens, and refresh-token prefixes are redacted. There is no separate metrics service. `worker.batch` reports how many jobs ran. `worker.crash` is the failure line.

Upload chunks, Drive, and Sheets are the places to look when a submission is stuck. The worker queue is the `jobs` table.
