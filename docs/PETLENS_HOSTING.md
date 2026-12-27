# PetLens hosting options

No production host has been chosen. Nothing in this repository has been deployed. Do not purchase a plan, upgrade an account, or register a domain from this document.

PetLens needs two independently running processes from the same git revision:

- Web: Next.js standalone, `node server.js`
- Worker: `npx tsx src/server/worker.ts`

Both need the same PostgreSQL database and the same R2 settings. The web container disk is disposable. Finished files live in R2.

## Comparison

| Option | Next.js | External Postgres | Separate worker | Secret manager | Recurring cost | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Existing Docker images on one VM | Yes | Yes | Yes, second container | Host env file or secret store | Depends on the VM already chosen | Matches the current Dockerfiles. Simplest if a VM already exists |
| Fly.io | Yes | Yes, managed or external | Yes, second process group | Fly secrets | Free allowance is limited; paid usage needs approval | Two process groups from one image family |
| Render | Yes | Yes | Yes, background worker | Render env vars | Free web services sleep; a worker is usually paid | Sleeping web processes are a poor fit for uploads |
| Railway | Yes | Yes | Yes | Railway variables | Usage billed after trial credit | Needs approval before any paid usage |
| Google Cloud Run | Yes | Yes, Cloud SQL or external | Possible as a second service | Secret Manager | Request billing; worker needs a always-on or job design | More moving parts than the current two-process shape |
| Vercel | Web only in the usual setup | External | No long-lived worker | Project env vars | Hobby limits | Does not run the required background worker by itself |

Retain the current Docker images unless a chosen host cannot run them. Do not select a paid provider in this pass.

## Required host capabilities

- HTTPS on one public origin
- Persistent PostgreSQL 16
- Two long-lived processes
- Encrypted environment variables for database, `PETLENS_DATA_KEY`, and R2
- Health checks on `GET /api/health/ready` and worker `GET /health`
- Outbound HTTPS to the R2 endpoint

## Start commands

```bash
docker build --target web -t petlens-web .
docker build --target worker -t petlens-worker .
docker run --rm --env-file /path/to/secrets.env petlens-worker npx tsx src/server/db/migrate.ts
docker run --rm --env-file /path/to/secrets.env -e PORT=3000 -p 3000:3000 petlens-web
docker run --rm --env-file /path/to/secrets.env -e PETLENS_WORKER_HEALTH_PORT=3001 -p 3001:3001 petlens-worker
```

Rollback: point both services at the previous image. Do not reverse a migration unless the matching database dump is restored.

Monitoring in this repository is structured logs plus the health routes. No external error tracker is configured.
