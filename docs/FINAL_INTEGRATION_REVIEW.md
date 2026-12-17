# Final integration review

Date: 15 Dec 2026, America/New_York. Branch `cursor/production-readiness-e680`. This report does not replace `docs/PR2_INDEPENDENT_AUDIT.md`.

## Evidence used

- The branch contains the PR #2 foundation (`373095b`), the PR #2 audit (`000746c`), the PR #3 audit fixes (`d833c9f`), and the production-readiness commits through the scoped live test.
- `npm test` is the automated suite. The 15 Dec 2026 live test used `.env.local` and wrote one synthetic submission, `PL-2026-0001`, under `01 - Incoming Videos`.
- No new live Google write was made for this review.

## What is fully implemented

| Area | Status | Evidence |
| --- | --- | --- |
| Researcher form, consent hash check, idempotent submission id | COMPLETE | Automated tests and the live synthetic submission |
| Durable upload chunks in PostgreSQL | COMPLETE | `tests/fixes/audit-fixes.test.ts` |
| ZIP traversal rejection and duplicate names | COMPLETE | Automated ZIP tests and the live `../nope.mp4` rejection |
| Drive folder under the existing incoming folder | COMPLETE | Live test created `PL-2026-0001` only under `01 - Incoming Videos` |
| Sheets mirror of the six reporting tabs | COMPLETE | Live second sync did not increase row counts. Protected tabs were unchanged |
| Admin search, detail, manual review, job retry | PARTIAL | Page rendered the live test submission. Browser approval was not clicked |
| Dataset API and Python client | PARTIAL | Client now streams, checks SHA-256, and refuses overwrites. Live client run returned no files because nothing was approved |
| Separate worker process | PARTIAL | `npm run worker` loops until SIGTERM and loads `.env.local`. It was not started against the live sheet during this review |
| Production Docker image | NEEDS VERIFICATION | Dockerfile has `web` and `worker` targets. Docker is not installed in this workspace |

## What was tested where

- Automated tests: local Postgres, mocked Google.
- Live Google, 15 Dec 2026: OAuth as `petlens.app@gmail.com`, folder names `01` through `07`, spreadsheet title `Data - PETLENS FORM`, one synthetic upload, checksum match, two sheet syncs.
- Not tested live: multi-gigabyte video, hundreds of files through the browser, worker restart during a live sync, database disconnect, Google quota exhaustion, credential rotation.

## Incomplete and blocked

| Item | Status | What is still required |
| --- | --- | --- |
| Approved consent wording | BLOCKED | PetLens must supply the text. The placeholder blocks `PETLENS_ENV=production` |
| Usage-permission codes | BLOCKED | Do not treat `not_provided` as granted. Codes are rows in `usage_permission_types` |
| OAuth client secret rotation | BLOCKED | The secret and refresh token were pasted into chat. Rotate in Google Cloud. Do not paste the new values into chat |
| OAuth testing-mode expiry | BLOCKED | A refresh token from a Testing consent screen expires after 7 days. Publishing the OAuth app needs approval and Google verification for Drive |
| Hosting, backups, restore drill | PARTIAL | `scripts/restore-drill.sh` restored a copy of `petlens_test` into `petlens_restore_drill`. No host selected. The live database was not overwritten |
| Shared rate limit | PARTIAL | Production uses `rate_limit_hits` after migration `0012`. Other environments stay in memory |
| Captcha | BLOCKED | Interface exists. No provider is selected |
| Admin Google sign-in audience | PARTIAL | The signature, issuer, expiry, and audience are checked locally. Production still needs `GOOGLE_OAUTH_CLIENT_ID` or `GOOGLE_ADMIN_AUDIENCE`, and a live admin login has not been run |
| Scale beyond 500 reservations | NEEDS VERIFICATION | One automated test reserved 500 video rows. Thousands of files were not tested |

## Risks

- Running `npm run worker` with the live `.env.local` will sync every submission in that database into the six reporting tabs. Do not point it at a database that contains records you do not want mirrored.
- `DOG INVENTORY` rows do not include the submission id. The link is on `DOG ENTRIES`.
- The web Docker target does not contain the worker. Build `--target worker` for the worker.
- In-memory rate limits do not follow a second instance unless `PETLENS_ENV=production` and migration `0012` has been applied.

## Order to finish

1. Rotate the exposed OAuth secret and refresh token. Verify with the read-only check.
2. Supply consent text and permission codes.
3. Choose a host and run a backup restore on an empty database.
4. Build both Docker targets on a machine with Docker.
5. Decide whether to publish the Google OAuth app out of Testing.
