# Production deployment

Nothing in this repository has been deployed. Pick the host yourself. The application expects three processes that share one external Postgres database.

## Processes

- Web: `docker build --target web -t petlens-web .` then `docker run --env-file` the secret file and `node server.js`. The image listens on `PORT` (default 3000).
- Worker: `docker build --target worker -t petlens-worker .` then the same env file. The command is `npx tsx src/server/worker.ts`. Set `PETLENS_WORKER_HEALTH_PORT` if you want `GET /health`.

These images were not built in this workspace. `docker` is not installed here, so a passing build has not been observed.

```bash
docker build --target web -t petlens-web .
docker build --target worker -t petlens-worker .
docker run --rm --env-file /path/to/secrets.env -e PORT=3000 -p 3000:3000 petlens-web
docker run --rm --env-file /path/to/secrets.env -e PETLENS_WORKER_HEALTH_PORT=3001 -p 3001:3001 petlens-worker
```

The secret file stays outside the image. Both containers use the same external `DATABASE_URL`. Run `npm run db:migrate` with `DATABASE_MIGRATE_URL` before the web container serves traffic. Upload chunks stay in Postgres, not in the container disk. Stop a container with `docker stop`. The worker handles SIGTERM and finishes the current batch.
- Postgres: not in the image. `DATABASE_URL` is the `petlens_app` role. `DATABASE_MIGRATE_URL` is the migration role. Upload chunks live in this database, so the volume must hold in-progress uploads.

Run migrations with `DATABASE_MIGRATE_URL` before starting the web process. The worker and the web process use the same `DATABASE_URL` and the same Google variables.

## Required environment

See `.env.example`. Production (`PETLENS_ENV=production`) also requires `PETLENS_DATA_KEY` and a Google sign-in audience (`GOOGLE_OAUTH_CLIENT_ID` or `GOOGLE_ADMIN_AUDIENCE`). Put secrets in the host's secret store. Do not bake them into the image. `.env.local` is for this workspace only.

## Google

The refresh token must belong to `petlens.app@gmail.com`. `GOOGLE_INCOMING_FOLDER_ID` should be the existing `01 - Incoming Videos` folder. The spreadsheet is `Data - PETLENS FORM`. The app writes only `SUBMISSIONS`, `DOG INVENTORY`, `VIDEO INVENTORY`, `DOCUMENT INVENTORY`, `DOG ENTRIES`, and `ARCHIVE INVENTORY`.

## Backups

```bash
pg_dump --format=custom --file=petlens.dump "$DATABASE_MIGRATE_URL"
pg_restore --clean --if-exists --dbname="$DATABASE_MIGRATE_URL" petlens.dump
```

A restore has not been executed here. After a restore, start the worker. Jobs left `running` return to the queue after 15 minutes.

## Rollback

Keep the previous image. Point the web and worker services back at it. Do not roll back a migration that has already been applied unless you have restored the matching database dump. The repository does not ship down migrations.

## Health

- Web: `GET /api/health` and `GET /api/health/ready`. Ready stays failed until the database and the five Google names are set.
- Worker: `GET /health` on `PETLENS_WORKER_HEALTH_PORT` when that variable is set.

Docker was not built in this workspace because the `docker` command is not installed.
