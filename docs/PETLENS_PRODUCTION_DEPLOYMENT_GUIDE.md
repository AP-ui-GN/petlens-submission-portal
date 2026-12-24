# PetLens production deployment guide

Prepared: 23 Dec 2026, about 10:45 PM America/New_York.

Nothing in this repository has been deployed. No hosting provider, domain, or budget has been chosen. This guide is provider-neutral. Do not purchase services or register a domain from this document. Do not put secret values in git, chat, or this file.

The simplest reliable shape is two processes and one external PostgreSQL database:

- Web: Next.js standalone, `node server.js`
- Worker: `npx tsx src/server/worker.ts`
- Database: PostgreSQL 16 outside both images

The web container disk is disposable. In-progress upload bytes live in `upload_chunks`. Finished file bytes live in Google Drive. Sheets is a mirror.

## Images

```bash
docker build --target web -t petlens-web .
docker build --target worker -t petlens-worker .
```

`.dockerignore` keeps `.env`, `.env.local`, and `node_modules` out of the build context. Both images set `NODE_ENV=production` and `PETLENS_ENV=production`. A host that needs a non-production consent path must override `PETLENS_ENV` at run time. Secrets belong in the host secret store and are passed with `--env-file`. Do not put that file in the repository.

The web image listens on `PORT` (default 3000). It contains the built app and the SQL migration files. It does not contain the TypeScript migrator.

The worker image contains the sources, `tsx`, and `ffmpeg`. Override the command once to apply migrations:

```bash
docker run --rm --env-file /path/to/secrets.env petlens-worker npx tsx src/server/db/migrate.ts
docker run --rm --env-file /path/to/secrets.env -e PORT=3000 -p 3000:3000 petlens-web
docker run --rm --env-file /path/to/secrets.env -e PETLENS_WORKER_HEALTH_PORT=3001 -p 3001:3001 petlens-worker
```

Apply migrations before the web container serves traffic. Both containers use the same external `DATABASE_URL`. Only the migration command uses `DATABASE_MIGRATE_URL`.

Stop a container with `docker stop`. The worker handles SIGTERM and finishes the current batch.

GitHub Actions job `docker` builds both images. This workspace does not have Docker installed, so the images were not rebuilt here.

## Hosting requirements

The host must run two long-lived services from the same git revision, reach one PostgreSQL 16 database, and terminate HTTPS in front of the web process. The app does not terminate TLS.

Serve one public origin. State-changing routes reject a request whose `Origin` host does not match the host the proxy presents. Set `PETLENS_TRUST_PROXY=1` only when the proxy overwrites `X-Forwarded-For`, `X-Forwarded-Host`, and `X-Forwarded-Proto`.

No domain has been registered for this release.

## Health checks

- Web liveness: `GET /api/health` returns `{ "ok": true }` without checking Google.
- Web readiness: `GET /api/health/ready` checks Postgres, production secrets, and that every Google name is set. It does not upload a file.
- Worker: set `PETLENS_WORKER_HEALTH_PORT` and request `GET /health`. The worker health check queries Postgres. A production worker refuses to start when required secrets are missing.

Point the load balancer at `/api/health/ready`, not only at `/api/health`.

## PostgreSQL

Create two roles:

- `petlens_migrator` owns the schema. Put it in `DATABASE_MIGRATE_URL`.
- `petlens_app` is the runtime role. Put it in `DATABASE_URL`. It can read and write rows. It cannot drop tables. It can delete only from `upload_chunks`.

The database volume must hold `upload_chunks` for every in-progress upload. Do not point production at a database that already holds local test submissions.

Migrations `0001` through `0020` run in filename order. Each file is applied inside a transaction and recorded with a checksum. A file that changes after it was applied is refused. There are no down migrations.

Connection pooling is the `pg` pool inside each process. A managed pooler is optional. If one is used, keep session-level advisory locks working, or keep the app on a direct connection.

## Google

The refresh token must belong to `petlens.app@gmail.com`. Required scopes are Drive and Sheets. Production uses the existing `Petlens Dataset` folders and `Data - PETLENS FORM` only after launch approval. Staging and disposable tests use different folder ids and a different spreadsheet id.

The current refresh token is expired or revoked. Recovery steps are in `docs/PETLENS_GOOGLE_OAUTH_RECOVERY.md`. A consent screen left in Testing expires refresh tokens after seven days.

Admin sign-in verifies a Google ID token locally. If the admin client differs from the Drive client, set `GOOGLE_ADMIN_AUDIENCE`.

## Startup failure

When `PETLENS_ENV=production`, the web process and the worker refuse to start if `DATABASE_URL`, `DATABASE_MIGRATE_URL`, `PETLENS_DATA_KEY`, or any Google name is missing, if `PETLENS_DATA_KEY` is not 32-byte hex, or if `PETLENS_SKIP_DRIVE=1` or `PETLENS_ADMIN_DEV_LOGIN=1` is set. The web process exits with status 1. It does not stay up to serve a half-configured site.

## Deploy and roll back

1. Build both images from the same git revision.
2. Restore or create the database and run the migrate command from the worker image.
3. Start the worker, then the web process.
4. Check `GET /api/health` and `GET /api/health/ready`.

To roll back, point both services at the previous image. Do not roll back a migration that has already been applied unless you restore the matching database dump.

Keep production intake closed until approved consent and permissions exist. A successful deploy is not that approval.

## Related documents

- `docs/PETLENS_ENVIRONMENT_CONFIGURATION.md`
- `docs/PETLENS_BACKUP_AND_RECOVERY.md`
- `docs/PETLENS_OPERATIONS_RUNBOOK.md`
- `docs/PETLENS_PRODUCTION_LAUNCH_CHECKLIST.md`
