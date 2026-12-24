# PetLens final staging readiness report

Prepared: 23 Dec 2026, about 9:50 PM America/New_York.

Nothing was pushed, merged, or deployed. Operational Drive, `Data - PETLENS FORM`, and `PL-2026-0001` were not modified. No background job was retried. Production intake stayed closed.

## A. Current branch and commit

| Item | Value |
| --- | --- |
| Branch | `cursor/controlled-integration-readiness-e680` |
| Starting commit | `44491a23485499e140ef12d9eec2204a286c1130` |
| Ending commit | the local commit that contains this report |
| Working tree at start | clean |
| Changes since `348cf27` | ZIP receipt recovery, stored-entry verification, researcher-name preservation, draft restore, and this staging preparation |

The branch and commit matched the expected `44491a2` before this pass.

## B. Verified application readiness

Local quality gates on this pass:

| Check | Result |
| --- | --- |
| `npm test` | 174 passed, 0 failed |
| `npm run lint` | passed |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |
| Python download client | 7 passed |
| Browser submission | passed after the Playwright worker was started with the test |

The browser test stored two `walk.mp4` files and `nested.mp4` from `trials.zip` on submission `PL-2026-0002` in `petlens_test`.

## C. Remaining development defects

One release defect was confirmed and fixed: the browser CI job started the web server and did not start the worker. ZIP extraction then never finished. Playwright now starts the worker on its health port before the web server.

No other confirmed code defect was left open in the paths retested here.

## D. OAuth recovery status

The refresh token was checked once. Google returned `invalid_grant`: `Token has been expired or revoked.` Both `.env.local` and `.env.disposable.local` still hold that same token. `TOKEN_OK` was not printed.

The existing recovery script was kept. Its check now requires both a Drive account read and a Sheets spreadsheet read before it prints `TOKEN_OK`. The token was not retried after that code change.

Fresh authorization is still required. The command is:

```bash
PETLENS_OAUTH_ENV_FILE=.env.disposable.local npx tsx scripts/recover-google-oauth.ts authorize
```

The redirect URI is `http://127.0.0.1:53682/callback`. Sign in as `petlens.app@gmail.com`. Do not paste the token, client secret, or authorization code into chat.

## E. Drive integration results

No live Drive call succeeded in this pass. Drive integration was not retested.

## F. Sheets integration results

No live Sheets call succeeded in this pass. Sheets integration was not retested.

## G. Additional researchers verification

The mocked pipeline test still writes additional researchers through finalize, admin detail, export, and the sheet mirror. The live disposable sheet was not updated, because OAuth is blocked. The previous 1,000-video reconciliation predates the `Additional researchers` column.

## H. PostgreSQL/Drive/Sheets reconciliation

No new live reconciliation was run.

Historical evidence remains the earlier disposable check of `PL-2026-0016`: 1,000 PostgreSQL videos, 1,000 Drive ids, 1,000 hashes, and 1,000 sheet rows. That check predates the current additional-researchers mapping.

The local browser submission agreed within PostgreSQL: 3 stored videos, including `nested.mp4`. Drive and Sheets were not part of that local run.

## I. Background queue results

Jobs were inspected and left unchanged.

Local `petlens` database, which is not disposable:

| Job | Submission | Attempts | State | Safe to retry now |
| --- | --- | --- | --- | --- |
| `video.probe` 1, 3, 5 | `PL-2026-0003`, `PL-2026-0004`, `PL-2026-0005` | 0 | queued | No. Probe needs Drive, and OAuth is invalid |
| `sheets.sync` 2, 4, 6 | same three submissions | 0 | queued | No. Last sync error was a missing metadata column. OAuth is also invalid |

These jobs do not belong to `PL-2026-0001`. They were still left untouched because the database is not disposable and Google access is invalid.

Disposable database `petlens_live_disposable`:

| Job | Submission | State | Action |
| --- | --- | --- | --- |
| `sheets.sync` 2025 | `PL-2026-0019` | queued, sheet state pending | Not retried. OAuth is invalid |
| 9 `video.probe` jobs | `PL-2026-0001` | failed after 8 attempts, `moov atom not found` | Not retried |

Final queue counts are unchanged:

- `petlens`: 3 `sheets.sync` queued, 3 `video.probe` queued
- `petlens_live_disposable`: 1 `sheets.sync` queued, 9 `video.probe` failed, 14 `sheets.sync` succeeded, 5 `archive.extract` succeeded, 1996 `video.probe` succeeded

## J. Upload and ZIP reliability

Local tests covered nested ZIP storage, archive-id collision, corrupted archives, finalization gates, and receipt restore. The browser test stored the nested video and kept the receipt after refresh.

Live resumable Drive uploads were not retested.

## K. Security findings

No new authorization bypass was confirmed. Tracked files do not contain a live client secret. `.env.local` and `.env.disposable.local` are gitignored and mode `600`.

## L. Staging configuration

`docs/PETLENS_STAGING_DEPLOYMENT_GUIDE.md` describes the web process, worker, database, OAuth, health checks, backups, restore, and rollback. No host, domain, or HTTPS endpoint has been provisioned.

## M. Remaining external setup

1. Replace the Google refresh token and confirm `TOKEN_OK` with both Drive and Sheets.
2. Run the disposable preflight and a small current-schema submission.
3. Choose a staging host, domain, and HTTPS proxy.
4. Create the staging Postgres database and apply migrations through `0020`.

## N. GitHub push instructions

Do not push until the owner approves it.

```bash
git status -sb
git push -u origin cursor/controlled-integration-readiness-e680
```

The branch currently has no upstream.

## O. Remote CI requirements

`.github/workflows/ci.yml` must pass:

- `verify`: lint, typecheck, `npm test`, Python client tests, production build
- `browser`: Playwright submission test, now with the worker started by Playwright
- `docker`: web and worker image builds

Local tests use the workspace Postgres database `petlens_test`. Remote CI creates that database on the runner. Remote CI has not run on this branch because the branch has not been pushed.

## P. Production launch blockers

- CRITICAL: Google refresh token is expired or revoked
- REQUIRED BEFORE STAGING: disposable Drive and Sheets retest after OAuth recovery, staging host, staging database
- REQUIRED BEFORE PRODUCTION: approved consent, permission decisions, usage-permission catalog, production backup and restore
- EXTERNAL AUTHORIZATION: Google sign-in as `petlens.app@gmail.com`
- RECOMMENDED: external logging and monitoring
- FUTURE ENHANCEMENT: owner records and health history

## Verdicts

1. APPLICATION DEVELOPMENT COMPLETE. Local workflow yes. Live Google sync blocked.
2. SAFE FOR INDEPENDENT CODE REVIEW. Yes.
3. SAFE TO PUSH FOR REMOTE CI. Yes, after the owner approves a push. This pass did not push.
4. SAFE TO MERGE. No. Remote CI has not run, and launch blockers remain.
5. SAFE FOR STAGING DEPLOYMENT. No. OAuth is expired, and no staging host is configured.
6. SAFE FOR CONTROLLED EXTERNAL TESTING. No, until the refresh token is replaced.
7. SAFE FOR INSTITUTIONAL RESEARCH SUBMISSIONS. No.
8. READY FOR PRODUCTION DEPLOYMENT. No.
