# PetLens production launch checklist

Prepared: 22 Dec 2026, about 11:55 PM America/New_York.

This checklist records the local state of branch `cursor/controlled-integration-readiness-e680`. Nothing was pushed, merged, or deployed. Operational Drive, `Data - PETLENS FORM`, and `PL-2026-0001` were not modified. Production intake stayed closed.

The report named in the launch request, `docs/PETLENS_GOOGLE_INTEGRATION_AND_MERGE_READINESS.md`, is not in this repository. The latest local readiness report is `docs/PETLENS_FINAL_RELEASE_CANDIDATE_REPORT.md`.

## Code readiness

| Item | Evidence |
| --- | --- |
| Branch | `cursor/controlled-integration-readiness-e680` |
| Starting commit | `17ec31c390114da1fef2361bf29762e2463f2501` |
| Ending commit | the local commit that contains this checklist |
| Working tree at start | clean, no commits after `17ec31c` |
| `npm test` | 171 passed, 0 failed |
| `npm run lint` | passed |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |
| Python download client | 7 tests passed |
| Browser submission | passed on the local skip-Drive portal after the ZIP key fix |

Security findings from this pass:

- No new authorization bypass was confirmed.
- Dataset export, download grants, ZIP path checks, Origin checks, admin session expiry, and production consent gates remain covered by the automated tests.
- The runtime database role remains restricted. Tests refuse superuser operations.

Outstanding code defects found and fixed in this pass:

1. A browser ZIP upload reused the first entry id as the archive id. Extraction then marked the archive extracted without storing `nested.mp4`. The archive now has its own id, and extraction fails if an entry reuses the archive id.
2. The form finalized a ZIP submission before the archive status became `extracted`.
3. After a successful submit, a refresh lost the receipt and a second submit tried to change a finalized submission. The receipt now remains after refresh.
4. An explicitly empty environment variable was replaced from `.env.local`.
5. A local stored file was retried as a video probe even though the bytes were not on disk.

No confirmed critical vulnerability remains open in the code reviewed here.

## Google readiness

| Item | Status |
| --- | --- |
| OAuth | Blocked. Both local env files use the same refresh token. Google returns `invalid_grant`: `Token has been expired or revoked.` |
| Device authorization | Not available. The OAuth client is not a TV or limited-input client. |
| Drive configuration | Disposable ids exist only in gitignored `.env.disposable.local`. Live Drive access was not rechecked because token refresh failed. |
| Sheets configuration | Same. No sheet cell was written in this pass. |
| Disposable integration | Not re-run. Preflight cannot authenticate. |
| Additional researchers | Covered by the mocked pipeline test. Not rechecked on the live disposable sheet. |
| Operational resources | Not opened and not modified. |

The previous disposable 1,000-video reconciliation remains the last live evidence for `PL-2026-0016`. This pass changed browser ZIP identity and receipt restore. It did not change Drive placement. A new live disposable run is still required after OAuth recovery, including the `Additional researchers` column and a browser ZIP.

Recovery steps are in `docs/PETLENS_GOOGLE_OAUTH_RECOVERY.md`. Do not paste the new token into chat.

## Infrastructure readiness

| Item | Actual state |
| --- | --- |
| Hosting | Not deployed |
| Domain | Not configured |
| HTTPS | Not terminated in this workspace |
| PostgreSQL | Local Postgres is running. Production needs an external database |
| Migrations | `0001` through `0020` are applied on `petlens` and `petlens_test`. `petlens_google_test` is still at `0011` and was not migrated |
| Google OAuth | Refresh token expired or revoked |
| Drive and Sheets | Code is present. Live access is blocked |
| Workers | Worker code exists. No production worker is running |
| Storage | Finished files belong in Drive. In-progress chunks belong in Postgres |
| File-size limits | Default 1 GiB per file and 8 GiB per submission |
| Upload timeouts | Chunk route `maxDuration` is 300 seconds |
| Backups | `docs/BACKUP.md` and `scripts/restore-drill.sh` exist. A production restore was not run |
| Monitoring | `/api/health` returns ok. `/api/health/ready` on the local form process is not ready because Drive folder ids are not loaded there |
| Logging | JSON logs redact database URLs, client secrets, bearer tokens, and refresh tokens |
| Admin access | Admin routes exist. Production sign-in needs a valid Google client |
| Error reporting | No external error service is configured |
| Docker | Not installed in this workspace. Images were not built here |

## Research readiness

Collected and preserved in the form, database, and mocked export/sheet path:

- Researcher name, email, organization, and optional additional researchers
- Dog label, breed, age, weight, claimed Dog ID, and notes
- Camera angles Front, Rear, Left side, Right side, and Lateral. Side remains for historical rows
- Gait Walk, Trot, Run, and Other
- Movement direction, limb visibility, whole-dog visibility, surface, recording date, camera position, video quality, lighting, recording device, and slow motion

Unknown and not provided remain separate statuses. A partial metadata update leaves omitted fields unchanged. The browser review confirmed those controls on desktop and at 375 px.

Local skip-Drive browser submission, after the ZIP fix:

- `PL-2026-0003` finalized
- two `walk.mp4` files stored
- `nested.mp4` stored from `trials.zip`
- receipt remained visible after refresh

That local run did not use Google Drive or Sheets.

Permission requirements before institutional intake:

1. Approved consent wording must replace `placeholder-not-for-production`.
2. The five permission answers must be decided and collected. A blank answer is not approval.
3. An approved usage-permission catalog must be installed. The local database currently has 0 usable permission codes.
4. Surface choices are still the example catalog: Treadmill and Grass. PetLens must approve the recording-surface list.

## Launch instructions

Do not push, merge, or deploy until the owner explicitly approves that step.

### Push

```bash
git push -u origin cursor/controlled-integration-readiness-e680
```

### Required remote CI checks

`.github/workflows/ci.yml` must pass:

- `verify`: lint, typecheck, `npm test`, Python client tests, production build
- `browser`: Playwright submission test
- `docker`: web and worker image builds

### Merge

Merge only after remote CI passes and a reviewer accepts the branch. Do not merge while OAuth is expired or production intake blockers remain, unless the merge is only to preserve the code for later deployment.

### Deployment

1. Replace the Google refresh token and confirm `TOKEN_OK`.
2. Provision the host, HTTPS proxy, Postgres 16, and secret store.
3. Apply migrations through `0020` with the worker image.
4. Start the worker, then the web process.
5. Confirm `GET /api/health` and `GET /api/health/ready`.
6. Keep `PETLENS_ENV=production` intake closed until consent and permissions are approved.

Exact external setup steps are in `docs/PRODUCTION_DEPLOYMENT_GUIDE.md` and `docs/PETLENS_GOOGLE_OAUTH_RECOVERY.md`.

### Post-deployment smoke tests

1. Disposable preflight passes as `petlens.app@gmail.com`.
2. One synthetic submission stores a video, a duplicate filename, and a ZIP entry in the disposable Drive.
3. An interrupted upload resumes.
4. The disposable sheet shows the submission, gait fields, and additional researchers.
5. A dataset user cannot download an unapproved video.
6. Production create still fails while consent is the placeholder.

### Rollback

Point the web and worker services at the previous image. Do not roll back an applied migration unless the matching database dump is restored.

### Conditions for opening institutional intake

Open intake only when all of these are true:

1. OAuth works for `petlens.app@gmail.com`.
2. A disposable upload, including a browser ZIP, agrees across PostgreSQL, Drive, and Sheets.
3. Approved consent is installed and the placeholder is retired.
4. The five permission decisions are collected, and a blank answer is not treated as approval.
5. The usage-permission catalog is installed.
6. Production backup and restore have been tested on the chosen database.
7. The owner explicitly opens intake.

## Verdicts

SAFE FOR INDEPENDENT REVIEW. Yes. The local fixes, tests, and this checklist are available for review.

SAFE TO PUSH. The code can be pushed for remote CI after the owner approves a push. This task did not push. Live Google verification is still blocked.

SAFE TO MERGE. No. Remote CI has not run on this revision, and launch blockers remain.

SAFE FOR CONTROLLED EXTERNAL TESTING. No. The refresh token is expired or revoked. After recovery, testing stays on the disposable Drive and spreadsheet.

SAFE FOR INSTITUTIONAL RESEARCH SUBMISSIONS. No. Placeholder consent, uncollected permissions, and closed intake remain.

READY FOR PRODUCTION DEPLOYMENT. No. The application is not deployed, OAuth is expired, and the authorization decisions are still open.
