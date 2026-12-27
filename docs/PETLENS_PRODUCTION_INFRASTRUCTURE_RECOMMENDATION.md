# PetLens production infrastructure recommendation

Prepared: 23 Dec 2026, about 11:10 PM America/New_York.

No host has been chosen. Nothing has been purchased, registered, or deployed. Prices below are published list prices read on 23 Dec 2026 and must be confirmed before any purchase.

## Recommended shape

Use one always-on Linux host for the two application processes, and one managed PostgreSQL 16 database outside that host.

| Piece | Recommendation | Why |
| --- | --- | --- |
| Web | One container or process running `node server.js` | The app is a Next.js standalone server |
| Worker | One separate container or process running `npx tsx src/server/worker.ts` | ZIP extraction, probes, and sheet sync must not share the web request loop |
| Database | Managed PostgreSQL 16 with automated backups | PostgreSQL is the system of record, including in-progress upload bytes |
| HTTPS | Terminate TLS at the host proxy or platform edge | The app does not terminate TLS |
| Secrets | Host secret store | Refresh token, client secret, and `PETLENS_DATA_KEY` must not live in git |
| Domain | A domain chosen by PetLens | None has been registered |

This is simpler than splitting the app across several orchestrated services. The web process and the worker must stay up together. Finished files live in Google Drive, so the application disk can stay small.

A Fly.io deployment is one workable option: two always-on Machines plus Fly Managed Postgres. A single VM running the two Docker images, with managed Postgres beside it, is equally valid. Choose after the budget and operator are known.

## Published cost estimate

These figures are not a quote.

Fly.io public pricing read on 23 Dec 2026:

| Item | Published monthly price |
| --- | --- |
| `shared-cpu-1x` Machine with 1 GB RAM, always on, Ashburn | $6.70 |
| `shared-cpu-2x` Machine with 2 GB RAM, always on, Ashburn | $13.39 |
| Managed Postgres Basic, Shared-2x, 1 GB | $38.00 |
| Managed Postgres storage | $0.28 per GB |

A starting production estimate is one 1 GB web Machine, one 2 GB worker Machine, and Managed Postgres Basic. That is about $58 per month before disk growth, outbound traffic, and a domain. ZIP extraction can need more worker memory than 2 GB. Raise the worker size if extraction fails under institutional archives.

The Managed Postgres Developer plan at $4 is too small for production upload chunks and pauses when idle. Do not use it for production.

Google Drive and Sheets costs depend on the existing Google account and are not estimated here.

## Environment checklist

Production requires the names in `docs/PETLENS_ENVIRONMENT_CONFIGURATION.md`. The images already set `PETLENS_ENV=production`.

Required:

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

Set `PETLENS_TRUST_PROXY=1` only when the proxy overwrites forwarded headers. Set `PETLENS_WORKER_HEALTH_PORT` if the host probes the worker.

Do not set `PETLENS_SKIP_DRIVE` or `PETLENS_ADMIN_DEV_LOGIN` in production.

## Deployment and rollback

1. Build the web and worker images from the same git revision.
2. Create the production database and roles.
3. Apply migrations `0001` through `0020` with the worker image.
4. Start the worker, then the web process.
5. Check `GET /api/health`, `GET /api/health/ready`, and the worker `/health` port.
6. Keep intake closed until consent and permissions are approved.

Roll back by pointing both processes at the previous image. Do not roll back an applied migration unless the matching database dump is restored.

## Limits

- 1 GiB per file, 8 GiB per submission, 2,000 archive entries, archive depth 3.
- The earlier 1,000-file live test used small synthetic files. It is not a measurement of real camera-video throughput.
- Google quotas, a production host, and real institutional videos have not been measured.
- No external log host or error monitor is configured in this repository.

## What still needs approval

- Hosting provider and budget
- Domain
- Production database
- Staging host, if staging will be a separate environment
- Google OAuth recovery
- Consent and permission decisions
