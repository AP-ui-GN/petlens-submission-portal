# PetLens final release execution report

Prepared: 23 Dec 2026, about 11:15 PM America/New_York.

This report records the release-preparation pass. It separates local tests, remote CI, and live Google checks. Nothing was merged or deployed. Operational Drive, `Data - PETLENS FORM`, and `PL-2026-0001` were not modified. No background job was processed. Production intake stayed closed.

## 1. Exact branch and commit

| Item | Value |
| --- | --- |
| Repository | `AP-ui-GN/petlens-submission-portal` |
| Branch | `cursor/controlled-integration-readiness-e680` |
| Commit at the start of this pass | `a626ddcf239aa56fb83d7569ef484762a8420588` |
| Working tree at start | clean |
| Local and remote branch | matched `a626ddc` |
| `main` | `c0cdba8a2aacaebe27e18c562876fa5461e00638` |
| Ancestry | 29 commits ahead of `main`, 0 behind |
| Ending commit | the commit that contains this report |

PRs #8, #11, and #13 were not changed.

## 2. PR #14 status

PR #14 is open: `https://github.com/AP-ui-GN/petlens-submission-portal/pull/14`.

At the last check against `a626ddc`, GitHub reported the pull request mergeable, with no conflicts. It was not merged.

## 3. CI results for the latest commit

On `a626ddc`:

| Check | Push run `51505486886` | Pull request run `51505493747` |
| --- | --- | --- |
| `verify` | success, 23 Dec 2026, 11:11 PM America/New_York | success, 23 Dec 2026, 11:12 PM America/New_York |
| `browser` | success, 23 Dec 2026, 11:03 PM America/New_York | success, 23 Dec 2026, 11:03 PM America/New_York |
| `docker` | success, 23 Dec 2026, 11:03 PM America/New_York | success, 23 Dec 2026, 11:03 PM America/New_York |

Status for `a626ddc`: VERIFIED.

The startup fix in this pass is a later commit. Remote CI for that later commit is required after the push.

## 4. Local test results

Recorded on this working tree after the startup fix:

| Check | Result |
| --- | --- |
| `npm test` | 180 passed, 0 failed |
| `npm run lint` | passed |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |
| Python download client | 7 passed |
| Browser submission | passed |
| Production web with missing secrets | exited 1 |
| Production worker with missing secrets | exited 1 |

Status: PASSED LOCALLY ONLY for the startup-exit fix until remote CI runs on that commit.

## 5. Code review findings

The review covered PR #14 and the release branch. No new authorization bypass was confirmed in researcher upload tokens, dataset grants, or admin session checks.

One release defect was confirmed and fixed. With `PETLENS_ENV=production` and missing secrets, the standalone web server logged the instrumentation failure, returned HTTP 500, and stayed running. The worker already exited 1. The web instrumentation hook now exits 1 as well. After the rebuild, the same misconfigured standalone server exited 1 in 319 ms.

Other reviewed controls held:

- Admin review, removal, and dog-link routes require the record to belong to the posted submission.
- Unknown API token scopes are rejected.
- Finalize saves corrected notes, research details, field of research, and organization, and rejects an email that does not match the consent record.
- An unpreviewed ZIP waits for extracted members and keeps those member ids.
- Sheets `SUBMISSIONS` writes the `Additional researchers` column from `submission_contributors`.
- Migrations `0001` through `0020` have no down path. Rollback is a matching database restore.

Status: PASSED LOCALLY ONLY.

## 6. Security findings

This was a code and configuration review, not a penetration test.

- Production images set `PETLENS_ENV=production`.
- Production startup requires database URLs, a 32-byte hex data key, and every Google name.
- `PETLENS_SKIP_DRIVE` and `PETLENS_ADMIN_DEV_LOGIN` are refused in production.
- Upload size and archive limits are enforced on the server.
- Logs redact database URLs, client secrets, bearer tokens, and refresh-token prefixes.
- `/api/health` is process liveness. `/api/health/ready` checks Postgres and configuration names. It does not prove a live Google token. Worker `/health` checks Postgres only.
- Consent remains `placeholder-not-for-production`. Usable permission codes on local `petlens`: 0.

Status: PASSED LOCALLY ONLY. Live admin Google sign-in was not run.

## 7. OAuth status

The disposable refresh token was checked once. Google returned `invalid_grant`: `Token has been expired or revoked.` `TOKEN_OK` was not printed. The expired token was not retried again.

`.env.disposable.local` was last modified on 21 Dec 2026 at 9:47 PM America/New_York. `.env.local` was last modified on 15 Dec 2026 at 10:01 PM America/New_York. No authorization URL was generated in this pass.

Status: BLOCKED.

Required recovery:

1. Open the Google Cloud OAuth client used by PetLens.
2. If the consent screen is still in Testing, refresh tokens expire after seven days.
3. Register `http://127.0.0.1:53682/callback` if it is missing.
4. Run `PETLENS_OAUTH_ENV_FILE=.env.disposable.local npx tsx scripts/recover-google-oauth.ts authorize`.
5. Open the URL written to `/tmp/petlens-oauth-url.txt`, sign in as `petlens.app@gmail.com`, and approve Drive and Sheets.
6. Continue only after the script prints `TOKEN_OK`.

Do not paste the token, client secret, or authorization code into chat.

## 8. Live Drive results

No live Drive test was run. Status: BLOCKED.

## 9. Live Sheets results

No live Sheets test was run. The code writes `Additional researchers`. That column was not verified on a live sheet in this pass. Status: BLOCKED.

## 10. Current-schema reconciliation results

No new PostgreSQL, Drive, and Sheets reconciliation was run. Status: BLOCKED.

The earlier disposable check of `PL-2026-0016` remains historical evidence only. It predates the `Additional researchers` column.

## 11. Stress-test results and limitations

The 1,000-file synthetic test was not repeated. The earlier live result stored 1,000 small synthetic files for `PL-2026-0016`. That is not proof of real camera-video throughput. Status: NOT STARTED for a current-schema repeat.

## 12. Queue status and any jobs processed

No job was processed.

Local `petlens`:

| Job | Target | Status |
| --- | --- | --- |
| `video.probe` 1 | video 2, `PL-2026-0003` | queued, 0 attempts |
| `sheets.sync` 2 | `PL-2026-0003` | queued, 0 attempts |
| `video.probe` 3 | video 4, `PL-2026-0004` | queued, 0 attempts |
| `sheets.sync` 4 | `PL-2026-0004` | queued, 0 attempts |
| `video.probe` 5 | video 6, `PL-2026-0005` | queued, 0 attempts |
| `sheets.sync` 6 | `PL-2026-0005` | queued, 0 attempts |

These submissions are finalized local records, not disposable integration records. They were left unchanged because OAuth is invalid and the database is not the disposable test database.

Disposable database:

- `sheets.sync` 2025 for `PL-2026-0019` remains queued. Left unchanged because OAuth is invalid.
- Nine failed `video.probe` jobs belong to `PL-2026-0001`. Left unchanged.
- `PL-2026-0001` remains `uploading`.

Status: BLOCKED for processing. Inspection: VERIFIED.

## 13. Production infrastructure recommendation

See `docs/PETLENS_PRODUCTION_INFRASTRUCTURE_RECOMMENDATION.md`.

Simplest reliable shape: one always-on host for the web and worker processes, plus managed PostgreSQL 16, HTTPS at the edge, and secrets in the host secret store.

A published Fly.io estimate read on 23 Dec 2026 is about $58 per month for one 1 GB web Machine, one 2 GB worker Machine, and Managed Postgres Basic, before storage growth, traffic, and a domain. Confirm prices before purchase.

Status: REQUIRES MY APPROVAL. Nothing was purchased or deployed.

## 14. Institutional permission decisions still required

See `docs/PETLENS_INSTITUTIONAL_APPROVAL_DECISIONS.md`.

Required decisions: consent wording, the five permission questions, the meaning of each answer, the permission catalog, later permission changes, and the surface catalog.

Status: REQUIRES MY APPROVAL. Intake remains closed.

## 15. Staging readiness

Staging instructions remain in `docs/PETLENS_STAGING_DEPLOYMENT_GUIDE.md`. No staging host, staging database, or staging Google resources have been provisioned. Status: REQUIRES MY APPROVAL. Staging was not deployed.

## 16. Outstanding blockers

| Item | Status |
| --- | --- |
| Google OAuth expired | BLOCKED |
| Live Drive, Sheets, and current-schema reconciliation | BLOCKED |
| Queued jobs that need Google | BLOCKED |
| Consent and permission approvals | REQUIRES MY APPROVAL |
| Host, domain, and production database | REQUIRES MY APPROVAL |
| Staging deployment | REQUIRES MY APPROVAL |
| Production backup restore on the chosen database | NOT STARTED |
| Merge of PR #14 | REQUIRES MY APPROVAL |

## 17. Exact next actions

1. Recover Google OAuth and confirm `TOKEN_OK` for both Drive and Sheets.
2. Run disposable preflight, then current-schema disposable integration, including `Additional researchers`.
3. Process only clearly identified disposable jobs after authorization works. Leave `PL-2026-0001` untouched.
4. Wait for remote CI on the startup-fix commit.
5. Review PR #14. Do not merge without approval.
6. Approve consent and permissions.
7. Choose hosting, a domain, and a production database.
8. Deploy staging or production only after explicit approval.
9. Open institutional intake only after those approvals and an explicit go-ahead.

## Verdict

- Application development complete? Yes for the implemented submission portal. Live Google integration is not verified.
- Release candidate ready for review? Yes. PR #14 is open.
- Safe to merge? No. Live Google verification and authorization blockers remain.
- Safe for staging? No. No staging host is provisioned, and OAuth is expired.
- Safe for controlled external testing? No. OAuth is expired. After recovery, testing stays on disposable resources.
- Safe for institutional intake? No. Consent and permissions are not approved.
- Ready for production? No.
