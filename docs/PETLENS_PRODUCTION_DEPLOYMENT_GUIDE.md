# PetLens production deployment guide

Nothing in this repository has been deployed. No hosting provider, domain, or budget has been chosen. This guide is provider-neutral. Do not purchase services or register a domain from this document. Do not put secret values in git, chat, or this file.

The simplest reliable shape is two processes and one external PostgreSQL database:

- Web: Next.js standalone, `node server.js`
- Worker: `npx tsx src/server/worker.ts`
- Database: PostgreSQL 16 outside both images
- Files: Cloudflare R2

The web container disk is disposable. Finished file bytes live in R2. Compare host options in `docs/PETLENS_HOSTING.md`.

## Images

```bash
docker build --target web -t petlens-web .
docker build --target worker -t petlens-worker .
```

`.dockerignore` keeps `.env`, `.env.local`, and `node_modules` out of the build context. Both images set `NODE_ENV=production` and `PETLENS_ENV=production`. Secrets belong in the host secret store and are passed with `--env-file`. Do not put that file in the repository.

The web image listens on `PORT` (default 3000). It contains the built app and the SQL migration files. It does not contain the TypeScript migrator.

The worker image contains the sources, `tsx`, `ffmpeg`, and the Python AI runtime. Override the command once to apply migrations:

```bash
docker run --rm --env-file /path/to/secrets.env petlens-worker npx tsx src/server/db/migrate.ts
docker run --rm --env-file /path/to/secrets.env -e PORT=3000 -p 3000:3000 petlens-web
docker run --rm --env-file /path/to/secrets.env -e PETLENS_WORKER_HEALTH_PORT=3001 -p 3001:3001 petlens-worker
```

Apply migrations before the web container serves traffic. Both containers use the same external `DATABASE_URL` and the same R2 settings. Only the migration command uses `DATABASE_MIGRATE_URL`.

Stop a container with `docker stop`. Restart the web process or the worker independently. The worker handles SIGTERM and finishes the current batch.

The Compose template creates `petlens_app` on the first Postgres start. Apply migrations with `petlens_migrator` before serving traffic.

GitHub Actions job `docker` builds both images. This workspace does not have Docker installed, so the images were not rebuilt here.

## Hosting requirements

The host must run two long-lived services from the same git revision, reach one PostgreSQL 16 database, reach R2, and terminate HTTPS in front of the web process. The app does not terminate TLS.

Serve one public origin. State-changing routes reject a request whose `Origin` host does not match the host the proxy presents. Set `PETLENS_TRUST_PROXY=1` only when the proxy overwrites `X-Forwarded-For`, `X-Forwarded-Host`, and `X-Forwarded-Proto`.

No domain has been registered for this release.

## Health checks

- Web liveness: `GET /api/health` returns `{ "ok": true }`.
- Web readiness: `GET /api/health/ready` checks Postgres, production secrets, and a live R2 bucket check.
- Worker: set `PETLENS_WORKER_HEALTH_PORT` and request `GET /health`. The worker health check queries Postgres and checks R2 independently.
- Administrator connection test: `/admin/storage` writes, reads, verifies, and deletes a disposable object.

Point the load balancer at `/api/health/ready`, not only at `/api/health`.

## PostgreSQL

Create two roles:

- `petlens_migrator` owns the schema. Put it in `DATABASE_MIGRATE_URL`.
- `petlens_app` is the runtime role. Put it in `DATABASE_URL`. It can read and write rows. It cannot drop tables.

Do not point production at a database that already holds local test submissions.

Migrations run in filename order. Each file is applied inside a transaction and recorded with a checksum. A file that changes after it was applied is refused. There are no down migrations.

The operational database `petlens` currently has migrations `0001` through `0020`. Migrations `0021` through `0025` are additive. Apply them only after a dump, and only on a disposable copy until launch is authorized. See `docs/PETLENS_OPERATIONAL_MIGRATION.md`. Do not rewrite historical Google Drive object rows as R2 objects.

## R2

Set the four `PETLENS_R2_*` names on both processes. Configure bucket CORS from `docs/PETLENS_R2_SETUP.md`. Run the connection test from the web process and again from the worker process.

## Startup failure

When `PETLENS_ENV=production`, the web process and the worker refuse to start if `DATABASE_URL`, `DATABASE_MIGRATE_URL`, `PETLENS_DATA_KEY`, `PETLENS_PUBLIC_URL`, or any R2 name is missing, if `PETLENS_DATA_KEY` is not 32-byte hex, if `PETLENS_PUBLIC_URL` is not an HTTPS origin, or if `PETLENS_SKIP_DRIVE=1` or `PETLENS_ADMIN_DEV_LOGIN=1` is set. Localhost is refused as a production public URL.

Deployment templates live in `deploy/`. They are not a live deployment. Replace `YOUR_PRODUCTION_ORIGIN` only after the domain is approved.

## Deploy and roll back

1. Build both images from the same git revision.
2. Restore or create the database and run the migrate command from the worker image.
3. Start the worker, then the web process.
4. Check `GET /api/health` and `GET /api/health/ready`.
5. Run the storage connection test on both processes.

To roll back, point both services at the previous image. Do not roll back a migration that has already been applied unless you restore the matching database dump.

## Related documents

- `docs/PETLENS_ENVIRONMENT_CONFIGURATION.md`
- `docs/PETLENS_R2_SETUP.md`
- `docs/PETLENS_HOSTING.md`
- `docs/PETLENS_BACKUP_AND_RECOVERY.md`
- `docs/PETLENS_OPERATIONS_RUNBOOK.md`
