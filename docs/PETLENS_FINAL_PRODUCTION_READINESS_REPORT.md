# PetLens final production readiness report

Prepared: 23 Dec 2026, about 10:50 PM America/New_York.

This report separates implemented code, local tests, remote CI, and live Google checks. A local skip-Drive result is not a live Drive or Sheets result. Nothing was merged or deployed. Operational Drive, `Data - PETLENS FORM`, and `PL-2026-0001` were not modified. No background job was retried. Production intake stayed closed.

## A. Actual repository and commit state

| Item | Value |
| --- | --- |
| Repository | `AP-ui-GN/petlens-submission-portal` |
| Branch | `cursor/controlled-integration-readiness-e680` |
| Starting commit | `6139e26cdf13aa16d6f2139a34f263c03ffafe88` |
| Ending commit | the commit that contains this report |
| Working tree at start | clean |
| Remote branch at start | `6139e26` |
| Default branch | `main` at `c0cdba8a2aacaebe27e18c562876fa5461e00638` |
| Ancestry | branch was ahead of `main` and not behind it |
| Open pull requests | #8, #11, #13, and #14 |
| This branch pull request | #14, `https://github.com/AP-ui-GN/petlens-submission-portal/pull/14` |
| Mergeable against `main` | yes, no conflicts at the last check |

Unrelated work from PRs #8, #11, and #13 was not mixed into this branch.

## B. Completed application functionality

The portal accepts a researcher name, email, organization, field of research, optional research details, optional additional researchers, notes, multiple dogs, gait and recording metadata, individual videos, bulk videos, ZIP archives, and protocol documents. Uploads are chunked. A receipt remains after refresh. Draft fields recover from `sessionStorage`. Admin search and detail show researcher, organization, consent, contributors, dogs, videos, documents, archives, unfinished uploads, and sheet sync. Dataset export and download stay behind grants and approval.

PostgreSQL is the system of record. Drive holds finished bytes. Sheets is a mirror.

## C. Confirmed defects and fixes

1. A ZIP the browser cannot preview was queued as one file. Extraction stored members under new ids, and the form waited for the archive id. The form now waits for the extracted members and keeps those ids.
2. Notes, research details, field of research, and organization could be edited after the first upload and were not saved at finalize. Finalize now writes those fields while the submission is still open. The email must match the consent record. The consent name stays the institutional name.
3. A blank additional-researcher row blocked finalize. Blank rows are ignored, and the form can remove a row.
4. Reload restored only completed uploads. Unfinished uploads now return with a request to select the file again.
5. A provided dog age or weight that was not a number could fail finalize with a generic error. The form and the server now reject that value.
6. Admin review, removal, and dog-link routes used the submission id only for the redirect. They now refuse a record that belongs to another submission.
7. Production images set `NODE_ENV=production` and did not set `PETLENS_ENV=production`. A host that omitted `PETLENS_ENV` could use development database and key fallbacks. The images now set `PETLENS_ENV=production`, and the web process and worker refuse to start when production configuration is incomplete.
8. API token issuance treated an unknown scope as allowed. Unknown scopes are now rejected. `videos:read` remains allowed for roles that can download.

## D. Security review

See `docs/PETLENS_SECURITY_REVIEW.md`. The review passed for the code and tests that could run locally. It is not a penetration test. Live Google admin sign-in was not run.

## E. Database and storage readiness

Migrations `0001` through `0020` are present. Runtime uses `petlens_app`. Migrations use `DATABASE_MIGRATE_URL`. In-progress bytes stay in `upload_chunks`. Finished bytes belong in Drive. Default limits are 1 GiB per file, 8 GiB per submission, 2,000 archive entries, and archive depth 3.

Backup and restore commands are in `docs/PETLENS_BACKUP_AND_RECOVERY.md`. A production restore was not run.

## F. Google OAuth status

The disposable refresh token was checked once. Google returned `invalid_grant`: `Token has been expired or revoked.` `TOKEN_OK` was not printed. The expired token was not retried again.

`.env.disposable.local` was last modified on 21 Dec 2026 at 9:47 PM America/New_York. `.env.local` was last modified on 15 Dec 2026 at 10:01 PM America/New_York.

Recovery:

1. Open the Google Cloud OAuth client used by PetLens.
2. If the consent screen is still in Testing, refresh tokens expire after seven days.
3. Register `http://127.0.0.1:53682/callback` if it is missing.
4. Run `PETLENS_OAUTH_ENV_FILE=.env.disposable.local npx tsx scripts/recover-google-oauth.ts authorize`.
5. Open the URL written to `/tmp/petlens-oauth-url.txt`, sign in as `petlens.app@gmail.com`, and approve Drive and Sheets.
6. Continue only after the script prints `TOKEN_OK`.

Do not paste the token, client secret, or authorization code into chat.

## G. Drive integration evidence

No live Drive test was run in this pass. Drive access was not verified.

## H. Sheets integration evidence

No live Sheets test was run in this pass. The mocked metadata pipeline test remains the latest check that additional researchers and gait fields reach the sheet writer. That test does not call Google.

## I. Database/Drive/Sheets reconciliation

No new PostgreSQL, Drive, and Sheets reconciliation was run.

Historical evidence remains the earlier disposable check of `PL-2026-0016`: 1,000 PostgreSQL videos, 1,000 Drive ids, 1,000 hashes, and 1,000 sheet rows. That check predates the `Additional researchers` column.

## J. Background processing status

Jobs were inspected and left unchanged.

Local `petlens` database:

| Job | Target | Attempts | Status |
| --- | --- | --- | --- |
| `video.probe` 1 | video 2, `PL-2026-0003` | 0 | queued |
| `sheets.sync` 2 | `PL-2026-0003` | 0 | queued |
| `video.probe` 3 | video 4, `PL-2026-0004` | 0 | queued |
| `sheets.sync` 4 | `PL-2026-0004` | 0 | queued |
| `video.probe` 5 | video 6, `PL-2026-0005` | 0 | queued |
| `sheets.sync` 6 | `PL-2026-0005` | 0 | queued |

Disposable database:

- 1 `sheets.sync` queued for `PL-2026-0019`
- 9 failed `video.probe` jobs, all belonging to `PL-2026-0001`, last error `moov atom not found`
- `PL-2026-0001` remains `uploading`

Those jobs were not processed.

Claiming, leases, retry limits, and archive extraction remain covered by local tests. The admin page now lists queued, running, and failed jobs for the open submission.

## K. Performance and scalability findings

Earlier disposable evidence stored 1,000 synthetic videos. That is not a measurement of real camera files. Local skip-Drive tests cover chunk resume, duplicate filenames, and ZIP extraction. This pass did not repeat the 1,000-video run.

Known limits: 1 GiB per file, 8 GiB per submission, 2,000 archive entries, archive depth 3, upload chunk route `maxDuration` 300 seconds. Google quotas and a production host were not measured. Unlimited scalability is not claimed.

## L. Automated test results

Recorded on this working tree before the commit that contains this report:

| Check | Result |
| --- | --- |
| `npm test` | 180 passed, 0 failed |
| `npm run lint` | passed |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |
| Python download client | 7 passed |
| Browser submission | passed |
| Docker build | not run here. Docker is not installed |

The first full `npm test` run in this pass failed two tests. One was a new assertion that omitted `lighting` from the unknown list. The other was `tests/api/access.test.ts`, which then passed alone and passed in the second full run. The second full run is the result above.

## M. GitHub CI results

Run `51498232478` on `6139e26`:

| Check | Conclusion | Completed |
| --- | --- | --- |
| `verify` | success | 23 Dec 2026, 10:21 PM America/New_York |
| `browser` | success | 23 Dec 2026, 10:13 PM America/New_York |
| `docker` | success | 23 Dec 2026, 10:14 PM America/New_York |

Run `51503871853` (push) and run `51503890731` (pull request) on `a38e671`:

| Check | Push run | Pull request run |
| --- | --- | --- |
| `verify` | success, 23 Dec 2026, 11:00 PM America/New_York | success, 23 Dec 2026, 11:00 PM America/New_York |
| `browser` | success, 23 Dec 2026, 10:52 PM America/New_York | success, 23 Dec 2026, 10:52 PM America/New_York |
| `docker` | success, 23 Dec 2026, 10:52 PM America/New_York | success, 23 Dec 2026, 10:52 PM America/New_York |

Both runs completed with conclusion `success`. The `verify` job ran lint, typecheck, `npm test`, the Python client tests, and the production build. The `browser` job ran the Playwright submission test. The `docker` job built the web and worker images.

## N. Deployment readiness

The deployment shape is documented in `docs/PETLENS_PRODUCTION_DEPLOYMENT_GUIDE.md`. No host, domain, or production database has been provisioned. The application is not deployed.

## O. Backup and recovery readiness

Procedures exist. A production restore on a chosen host was not run. REQUIRED BEFORE PRODUCTION.

## P. Institutional permission blockers

See `docs/PETLENS_CONSENT_AND_PERMISSION_READINESS.md`.

- Consent is still `placeholder-not-for-production`.
- Research, AI development, AI training, testing, and publication answers are stored as `not_provided`.
- No approved permission catalog is installed.
- Production create stays blocked while those remain true.

These are genuine production blockers. No permission was invented.

## Q. Remaining external actions

| Item | Class |
| --- | --- |
| Replace the expired Google refresh token and confirm `TOKEN_OK` | EXTERNAL AUTHORIZATION |
| Re-run disposable Drive, Sheets, and reconciliation | REQUIRED BEFORE STAGING |
| Process or explicitly leave the queued local jobs after OAuth recovery | USER DECISION REQUIRED |
| Leave `PL-2026-0001` untouched | CRITICAL |
| Choose a host, domain, and production database | USER DECISION REQUIRED |
| Approve consent wording and permission catalog | REQUIRED BEFORE PRODUCTION |
| Run a production backup and restore drill | REQUIRED BEFORE PRODUCTION |
| Publish or keep reissuing the Google consent screen | USER DECISION REQUIRED |
| Open institutional intake | USER DECISION REQUIRED |

## R. Exact next steps to production launch

1. Recover Google OAuth and confirm `TOKEN_OK`.
2. Run disposable preflight, one synthetic upload, a ZIP, and a sheet reconciliation. Do not use operational resources.
3. Push this branch and wait for `verify`, `browser`, and `docker`.
4. Review the pull request. Do not merge without approval.
5. Provision staging with disposable or staging Google resources. Keep intake closed.
6. Approve consent and permissions.
7. Provision production, restore-test the database, and deploy only after approval.
8. Open institutional intake only after the owner says so.

## Final verdicts

1. Application development complete. Implemented and locally tested. Live Google integration is not verified.
2. Researcher workflow complete. Locally tested, including the browser submission. Live Drive upload is not verified.
3. Research data integrity verified. Locally tested through finalize, admin, export, and the mocked sheet writer. Live Sheets is not verified.
4. Upload infrastructure verified. Locally tested. Live Drive resumable upload is not verified.
5. Security review passed. Local code and tests. Not a penetration test. Live admin Google login was not run.
6. Background processing production-ready. Locally tested. Outstanding live jobs were left queued because OAuth is invalid.
7. Google Drive integration verified. No. OAuth is expired.
8. Google Sheets integration verified. No. OAuth is expired.
9. Safe for independent code review. Yes. Remote CI passed on `a38e671`.
10. Safe to merge. No. Live Google verification and authorization blockers remain.
11. Safe for staging deployment. No. No staging host is provisioned, and OAuth is expired.
12. Safe for controlled external testing. No. OAuth is expired. After recovery, testing stays on disposable resources.
13. Safe for institutional research submissions. No. Consent and permissions are not approved.
14. Ready for production deployment. No.
