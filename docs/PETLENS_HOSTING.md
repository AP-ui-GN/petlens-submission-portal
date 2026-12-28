# PetLens hosting options

No production host has been chosen. Nothing in this repository has been deployed. Do not purchase a plan, upgrade an account, or register a domain from this document.

PetLens needs two independently running processes from the same git revision:

- Web: Next.js standalone, `node server.js`
- Worker: `npx tsx src/server/worker.ts`

Both need the same PostgreSQL database and the same R2 settings. The web container disk is disposable. Finished files live in R2.

Prices below were checked on 28 December 2026. Confirm the provider page before any purchase.

## Comparison

| Option | Web | Worker | PostgreSQL | Secrets | Initial monthly cost | Free-tier limits | Production fit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Docker on one VM, for example Hetzner CX23 | Yes, existing web image | Yes, second container | Yes, on the same VM or an external Postgres | Host env file | About $6.50–$8 for a 2 vCPU / 4 GB VM if that plan is orderable, plus optional backups | No useful free always-on VM | Best match for the current two-process shape |
| Fly.io | Yes | Yes, second process group | Managed Postgres from $4 Developer, or external | Fly secrets | About $15–$20 for two small always-on machines plus Developer Postgres, before extras | Personal org $5 usage credit; not enough for two always-on processes and Postgres | Good if a managed platform is preferred |
| Render | Yes | Yes, background worker | Paid Postgres from $6 plus storage | Render env vars | About $7 web + $7 worker + $6–$19 Postgres | Free web services sleep; free Postgres expires after 30 days | Usable, but sleeping free web processes are a poor fit for uploads |

Vercel is not listed as a primary option because it does not run the required long-lived worker by itself.

## Recommendation

Use the existing Docker images on one VM, with PostgreSQL 16 on that VM or on a separate managed Postgres instance. Put HTTPS on a reverse proxy such as Caddy. Keep R2 as the file store.

This is the recommendation because it runs the current web and worker containers without redesign, keeps secrets on the host, and stays inexpensive at low volume. Fly.io is the second choice if a managed platform is required. Do not move the application until this strategy is approved. Do not purchase a VM, Fly, Render, or a domain from this pass.

## Required host capabilities

- HTTPS on one public origin
- Persistent PostgreSQL 16
- Two long-lived processes
- Encrypted environment variables for database, `PETLENS_DATA_KEY`, `PETLENS_PUBLIC_URL`, and R2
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

Compose and HTTPS templates: `deploy/docker-compose.yml`, `deploy/Caddyfile`, `deploy/postgres-init.sh`, and `deploy/production.env.example`. The first Postgres start creates `petlens_app` from `PETLENS_APP_PASSWORD`. Web and worker can be restarted independently with `docker compose restart web` or `docker compose restart worker`. Do not start them until hosting, domain, R2, and secrets are authorized.

Rollback: point both services at the previous image. Do not reverse a migration unless the matching database dump is restored.

Monitoring in this repository is structured logs plus the health routes. No external error tracker is configured.

## Estimated monthly cost

These figures assume Standard R2, free egress, local AI, and no paid monitoring. They are estimates, not invoices. PetLens never promises unlimited free storage. The default quota remains 10 GiB until an authorized change.

R2 Standard storage is $0.0185 per GB-month for new pay-as-you-go subscriptions on or after 1 January 2027. The free allowance is 10 GB-month, 1 million Class A operations, and 10 million Class B operations.

| Usage | Hosting and database | R2 storage after free 10 GB | Email | AI | Monitoring | Estimated total |
| --- | --- | --- | --- | --- | --- | --- |
| 10 GB | VM about $7, or Fly/Render paid always-on about $20–$33 | $0 if usage stays inside the free 10 GB-month allowance | $0 if unused, or Resend free up to 3,000 emails / 100 per day | $0, local worker | $0, logs and health checks | About $7 on a VM |
| 100 GB | Same host | About $1.67 | Same | $0 | $0 | About $9 on a VM |
| 500 GB | Same host; watch disk only if Postgres dumps are kept locally | About $9.07 | Same | $0 | $0 | About $16 on a VM |
| 1 TB | Same host, or a larger VM if the worker needs more memory | About $18.32 | Same | $0 | $0 | About $25 on a VM |

Raising `PETLENS_STORAGE_QUOTA_BYTES` above 10 GiB can create paid R2 usage. Do not raise it without authorization.
