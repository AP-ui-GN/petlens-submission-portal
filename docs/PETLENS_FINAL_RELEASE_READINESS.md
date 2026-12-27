# PetLens final release readiness

Prepared: 23 Dec 2026, about 9:55 PM America/New_York.

Nothing was pushed, merged, or deployed. Operational Drive, `Data - PETLENS FORM`, and `PL-2026-0001` were not modified. No background job was retried. Production intake stayed closed.

## Branch and commit

| Item | Value |
| --- | --- |
| Branch | `cursor/controlled-integration-readiness-e680` |
| Starting commit | `b70a88f4565c4b0c948504bbe0b866cbc72301bd` |
| Ending commit | the local commit that contains this report |
| Working tree at start | clean |
| Upstream | none |

The branch and commit matched the expected `b70a88f` before this pass.

## OAuth status

The disposable refresh token was checked once. Google returned `invalid_grant`: `Token has been expired or revoked.` `TOKEN_OK` was not printed.

`.env.disposable.local` was last modified on 21 Dec 2026 at 9:47 PM America/New_York. `.env.local` was last modified on 15 Dec 2026 at 10:01 PM America/New_York. Neither file has been updated since the previous blocked check. `/tmp/petlens-oauth-url.txt` does not exist, so a new authorization URL was not generated in this pass.

The expired token was not retried again.

Fresh authorization is still required:

1. Open the Google Cloud OAuth client used by PetLens.
2. If the consent screen is still in Testing, refresh tokens expire after seven days.
3. Register `http://127.0.0.1:53682/callback` if it is missing.
4. Run:

```bash
PETLENS_OAUTH_ENV_FILE=.env.disposable.local npx tsx scripts/recover-google-oauth.ts authorize
```

5. Open the URL written to `/tmp/petlens-oauth-url.txt`, sign in as `petlens.app@gmail.com`, and approve Drive and Sheets.
6. Continue only after the script prints `TOKEN_OK`. That status requires both Drive and Sheets to accept the refreshed token.

Do not paste the token, client secret, or authorization code into chat.

## Drive test results

No live Drive test was run. Drive access was not verified in this pass.

## Sheets test results

No live Sheets test was run. Sheets access was not verified in this pass.

The mocked metadata pipeline test remains the latest check that additional researchers and gait fields reach the sheet writer. That test does not call Google.

## Data reconciliation

No new PostgreSQL, Drive, and Sheets reconciliation was run.

Historical evidence remains the earlier disposable check of `PL-2026-0016`: 1,000 PostgreSQL videos, 1,000 Drive ids, 1,000 hashes, and 1,000 sheet rows. That check predates the `Additional researchers` column.

The local browser submission `PL-2026-0002` in `petlens_test` stored three videos: two `walk.mp4` files and `nested.mp4`. Drive and Sheets were not part of that local run.

## Background job status

Jobs were inspected and left unchanged.

Local `petlens` database, which is not disposable:

| Job | Submission | File | Attempts | Status | Processing decision |
| --- | --- | --- | --- | --- | --- |
| `video.probe` 1 | `PL-2026-0003` | `petlens-good.mp4`, stored | 0 | queued | Not processed. Probe needs Drive, and OAuth is invalid |
| `sheets.sync` 2 | `PL-2026-0003` | submission mirror | 0 | queued | Not processed. Last sync error was `column v.movement_direction_code does not exist`. The column now exists, but OAuth is invalid |
| `video.probe` 3 | `PL-2026-0004` | `petlens-good.mp4`, stored | 0 | queued | Not processed. Same Drive dependency |
| `sheets.sync` 4 | `PL-2026-0004` | submission mirror | 0 | queued | Not processed. Same stale sync error and invalid OAuth |
| `video.probe` 5 | `PL-2026-0005` | `petlens-good.mp4`, stored | 0 | queued | Not processed. Same Drive dependency |
| `sheets.sync` 6 | `PL-2026-0005` | submission mirror | 0 | queued | Not processed. Same stale sync error and invalid OAuth |

Each of those submissions also has a pending `petlens-bad.mp4` that was not stored. Those pending files are not the queued probe targets.

The nine failed probes on the disposable database still belong to `PL-2026-0001`. They were not retried.

Disposable queue counts were unchanged: 1 `sheets.sync` queued for `PL-2026-0019`, 9 failed probes, 1996 successful probes, 14 successful sheet syncs, and 5 successful archive extractions.

## Quality gate results

| Check | Result |
| --- | --- |
| `npm test` | 174 passed, 0 failed |
| `npm run lint` | passed |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |
| Python download client | 7 passed |
| Browser submission | passed |

The browser test stored two `walk.mp4` files and `nested.mp4`, and the receipt remained after refresh.

## GitHub readiness

Tracked files do not contain a live client secret. `.env.local` and `.env.disposable.local` are gitignored. Migrations through `0020_gait_research_fields.sql` are present. The working tree was clean before this report.

The branch is safe to push for remote CI after the owner approves a push. Remote CI has not run because the branch has no upstream and has not been pushed.

```bash
git status -sb
git push -u origin cursor/controlled-integration-readiness-e680
```

Required CI checks in `.github/workflows/ci.yml`:

- `verify`: lint, typecheck, `npm test`, Python client tests, production build
- `browser`: Playwright submission test, with the worker started by Playwright
- `docker`: web and worker image builds

Do not merge until those checks pass.

## Remaining blockers

- Google refresh token is expired or revoked. Live Drive and Sheets verification cannot proceed.
- Disposable integration and current-schema reconciliation have not been re-run.
- The six queued jobs on `petlens` and the queued disposable sheet sync for `PL-2026-0019` remain unprocessed.
- Consent is still `placeholder-not-for-production`. Permission answers remain uncollected. Institutional intake stays closed.
- No staging host, domain, or production database has been provisioned.

## Push and merge recommendation

Push for remote CI only after the owner approves that push. Do not merge yet. Live Google verification, remote CI, and the production authorization decisions are still open.
