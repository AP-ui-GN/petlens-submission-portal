# PetLens environment configuration

Prepared: 23 Dec 2026, about 10:45 PM America/New_York.

Names only. Never commit `.env`, `.env.local`, or `.env.disposable.local`. Never paste secret values into chat.

## Four environments

| Environment | `PETLENS_ENV` | Database | Google resources | Intake |
| --- | --- | --- | --- | --- |
| Local development | unset | Local Postgres, often `petlens` or `petlens_test` | Optional. Tests may set `PETLENS_SKIP_DRIVE=1` | Synthetic data only |
| Disposable integration | unset | `petlens_live_disposable` | `PetLens Disposable Test Dataset` and `PetLens Disposable Test Sheet` | Synthetic data only |
| Staging | unset, or `production` if the consent gate should apply | A staging database with no operational submissions | A staging Drive tree and staging spreadsheet | Closed |
| Production | `production` | A new production database | `Petlens Dataset` and `Data - PETLENS FORM` only after launch approval | Closed until consent and permissions are approved |

Do not point staging, disposable, or local processes at the operational Drive or workbook.

The Docker images set `PETLENS_ENV=production`. Override that only when the host is intentionally not production.

## Required production names

Production refuses to start, and `/api/health/ready` stays failed, until these are set:

| Name | Purpose |
| --- | --- |
| `PETLENS_ENV` | Must be `production` |
| `DATABASE_URL` | `petlens_app` connection |
| `DATABASE_MIGRATE_URL` | Migration role. Used only by the migrate command |
| `PETLENS_DATA_KEY` | 32-byte hex key for upload session state |
| `GOOGLE_OAUTH_CLIENT_ID` | OAuth client for `petlens.app@gmail.com` |
| `GOOGLE_OAUTH_CLIENT_SECRET` | Matching client secret. Not a password |
| `GOOGLE_OAUTH_REFRESH_TOKEN` | Refresh token for that same account |
| `GOOGLE_SHEET_ID` | Spreadsheet for this environment. There is no fallback id |
| `GOOGLE_DATASET_ROOT_FOLDER_ID` | Existing dataset root for this environment |
| `GOOGLE_INCOMING_FOLDER_ID` | Existing incoming folder under that root |
| `GOOGLE_APPROVED_FOLDER_ID` | Existing approved folder under that root |
| `GOOGLE_REJECTED_FOLDER_ID` | Existing rejected folder under that root |

Also set `PETLENS_TRUST_PROXY=1` only when a reverse proxy overwrites forwarded headers.

`GOOGLE_ADMIN_AUDIENCE` is optional. When unset, admin sign-in uses `GOOGLE_OAUTH_CLIENT_ID`.

## Development-only names

These work only when `PETLENS_ENV` is not `production`:

- `PETLENS_SKIP_DRIVE=1`
- `PETLENS_ADMIN_DEV_LOGIN=1`

A production process that sets either name refuses to start.

Outside production, a missing `DATABASE_URL` falls back to the local `petlens_app` URL, and a missing `PETLENS_DATA_KEY` uses a development key. Those fallbacks do not run in production.

## Disposable Google

Set `PETLENS_DISPOSABLE_GOOGLE=1` only for disposable integration. Preflight refuses the operational root and the operational spreadsheet title. Disposable ids live in gitignored `.env.disposable.local`.

## Optional limits

See `.env.example` for upload size, archive, rate-limit, and daily byte names. Leave `PETLENS_CAPTCHA_PROVIDER` unset until a captcha provider is chosen.

`PETLENS_WORKER_HEALTH_PORT` is optional. Unset means the worker does not listen.

## Local files

- `.env.example` lists the names.
- `.env.local` is the local development file.
- `.env.disposable.local` is the disposable integration file.
- `PETLENS_OAUTH_ENV_FILE` selects which file the OAuth recovery script updates.

The worker and the Next.js server load `.env.local` without overriding variables already set. An explicitly empty variable stays empty.

## Separation checks

- Production intake stays closed while consent is `placeholder-not-for-production` or the permission catalog is empty.
- Drive folder ids must sit under the configured root. The app does not search by folder name.
- The sheet id has no production fallback.
- Secrets stay in the host secret store. They are not `NEXT_PUBLIC_` variables.
