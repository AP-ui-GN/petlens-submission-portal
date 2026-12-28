# PetLens environment configuration

Names only. Never commit `.env`, `.env.local`, or `.env.disposable.local`. Never paste secret values into chat.

## Environments

| Environment | `PETLENS_ENV` | Database | Storage | Intake |
| --- | --- | --- | --- | --- |
| Local development | unset | Local Postgres, often `petlens` or `petlens_test` | Local disk unless R2 names are set | Synthetic data only |
| Disposable integration | unset | A disposable database | Disposable R2 bucket or isolated prefix | Synthetic data only |
| Staging | unset, or `production` | A staging database with no operational submissions | Staging R2 bucket | Closed until the host is ready |
| Production | `production` | A production database | Production R2 bucket | Requires R2, HTTPS, and host configuration |

Do not point staging, disposable, or local processes at the operational database `petlens` for writes.

The Docker images set `PETLENS_ENV=production`. Override that only when the host is intentionally not production.

## Required production names

Production refuses to start, and `/api/health/ready` stays failed, until these are set:

| Name | Purpose |
| --- | --- |
| `PETLENS_ENV` | Must be `production` |
| `DATABASE_URL` | `petlens_app` connection |
| `DATABASE_MIGRATE_URL` | Migration role. Used only by the migrate command |
| `PETLENS_DATA_KEY` | 32-byte hex key for upload session state |
| `PETLENS_R2_ACCOUNT_ID` | Cloudflare account id used to build the R2 endpoint |
| `PETLENS_R2_ACCESS_KEY_ID` | Bucket-scoped R2 access key |
| `PETLENS_R2_SECRET_ACCESS_KEY` | Matching R2 secret |
| `PETLENS_R2_BUCKET` | Production bucket name |

Also set:

| Name | Purpose |
| --- | --- |
| `PETLENS_PUBLIC_URL` | Public HTTPS origin, for example the approved production URL. Used for password-reset and verification links. Do not invent a domain |
| `PETLENS_TRUST_PROXY` | Set to `1` only when a reverse proxy overwrites forwarded headers |

Optional R2 and upload names are listed in `.env.example`.

## Development-only names

These work only when `PETLENS_ENV` is not `production`:

- `PETLENS_ADMIN_DEV_LOGIN=1`
- `PETLENS_LOCAL_STORAGE_ROOT`

A production process that sets `PETLENS_ADMIN_DEV_LOGIN=1` refuses to start. Production never uses local disk as a storage fallback.

Outside production, a missing `DATABASE_URL` falls back to the local `petlens_app` URL, and a missing `PETLENS_DATA_KEY` uses a development key. Those fallbacks do not run in production.

## Optional limits

See `.env.example` for upload size, archive, rate-limit, quota, and daily byte names.

`PETLENS_WORKER_HEALTH_PORT` is optional. Unset means the worker does not listen.

## Local files

- `.env.example` lists the names.
- `.env.local` is the local development file.

The worker and the Next.js server load `.env.local` without overriding variables already set. An explicitly empty variable stays empty.

## Separation checks

- Consent forms are not a production launch gate at this stage.
- A video with no usage permission stays `not_provided` and is not granted dataset access.
- Production uploads stay blocked until R2 is configured.
- Secrets stay in the host secret store. They are not `NEXT_PUBLIC_` variables.
