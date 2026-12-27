# PetLens production launch checklist

Prepared: 23 Dec 2026, about 10:50 PM America/New_York.

This checklist records branch `cursor/controlled-integration-readiness-e680`. Nothing was merged or deployed. Operational Drive, `Data - PETLENS FORM`, and `PL-2026-0001` were not modified. Production intake stayed closed.

Older launch notes remain in earlier reports. This file is the current checklist.

## Code readiness

| Item | Evidence |
| --- | --- |
| Branch | `cursor/controlled-integration-readiness-e680` |
| Starting commit for this pass | `6139e26cdf13aa16d6f2139a34f263c03ffafe88` |
| Ending commit | the commit that contains this checklist |
| `main` | `c0cdba8a2aacaebe27e18c562876fa5461e00638` |
| Branch vs `main` |  ahead, 0 behind at the start of this pass |
| `npm test` | 180 passed, 0 failed |
| `npm run lint` | passed |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |
| Python download client | 7 tests passed |
| Browser submission | passed on the local skip-Drive portal |
| GitHub Actions `51498232478` | `verify`, `browser`, and `docker` succeeded on `6139e26` |
| GitHub Actions `51503871853` and `51503890731` | `verify`, `browser`, and `docker` succeeded on `a38e671` |
| GitHub Actions `51505486886` and `51505493747` | `verify`, `browser`, and `docker` succeeded on `a626ddc` |
| Pull request | #14, mergeable, no conflicts at the last check |
| Docker in this workspace | Not installed. Images were not rebuilt here |

Fixes in this pass:

1. A ZIP the browser cannot preview, including ZIP64, now waits for server extraction and keeps the extracted member ids.
2. Finalize now saves notes, research details, field of research, and organization corrected after the first upload. The email must still match the consent record.
3. A blank additional-researcher row no longer blocks finalize. The form can remove that row.
4. Reload restores unfinished uploads and asks the researcher to select the file again.
5. A provided dog age or weight that is not a number is rejected before finalize.
6. Admin review, removal, and dog-link actions must name the submission that owns the record.
7. Production images set `PETLENS_ENV=production`. The web process and the worker refuse to start when production secrets are missing or a development bypass is set.
8. Unknown API token scopes are rejected. `videos:read` remains a recognized scope.

## Google readiness

| Item | Status |
| --- | --- |
| OAuth | Blocked. Google returns `invalid_grant`: `Token has been expired or revoked.` |
| Drive | Not rechecked. Token refresh failed. |
| Sheets | Not rechecked. No sheet cell was written. |
| Disposable integration | Not re-run. |
| Operational resources | Not opened and not modified. |

Recovery steps are in `docs/PETLENS_GOOGLE_OAUTH_RECOVERY.md`. Do not paste the new token into chat.

## Infrastructure readiness

| Item | Actual state |
| --- | --- |
| Hosting | Not deployed |
| Domain | Not configured |
| HTTPS | Not terminated in this workspace |
| PostgreSQL | Local Postgres is running. Production needs an external database |
| Migrations | `0001` through `0020` |
| Google OAuth | Refresh token expired or revoked |
| Workers | Code exists. No production worker is running |
| Backups | Procedures are documented. A production restore was not run |
| Monitoring | Health routes exist. No external error service is configured |

## Research readiness

The form, database, admin detail, and mocked export/sheet path keep researcher details, additional researchers, dog facts, and gait fields. Unknown, not provided, and recorded values stay distinct.

Permission requirements before institutional intake:

1. Approved consent wording must replace `placeholder-not-for-production`.
2. The five permission answers must be decided and collected. A blank answer is not approval.
3. An approved usage-permission catalog must be installed.
4. Surface choices are still the example catalog until PetLens approves the list.

## Launch instructions

Do not merge or deploy until the owner explicitly approves that step.

### Push

```bash
git push -u origin cursor/controlled-integration-readiness-e680
```

### Required remote CI checks

`.github/workflows/ci.yml` must pass:

- `verify`
- `browser`
- `docker`

### Merge

Merge only after remote CI passes on the new commit and a reviewer accepts the branch. Do not merge while OAuth is expired or production intake blockers remain, unless the merge is only to preserve the code for later deployment.

### Deployment

1. Replace the Google refresh token and confirm `TOKEN_OK`.
2. Provision the host, HTTPS proxy, Postgres 16, and secret store.
3. Apply migrations through `0020` with the worker image.
4. Start the worker, then the web process.
5. Confirm `GET /api/health` and `GET /api/health/ready`.
6. Keep production intake closed until consent and permissions are approved.

### Conditions for opening institutional intake

1. OAuth works for `petlens.app@gmail.com`.
2. A disposable upload, including a browser ZIP, agrees across PostgreSQL, Drive, and Sheets.
3. Approved consent is installed and the placeholder is retired.
4. The five permission decisions are collected.
5. The usage-permission catalog is installed.
6. Production backup and restore have been tested on the chosen database.
7. The owner explicitly opens intake.

## Verdicts

SAFE FOR INDEPENDENT REVIEW. Yes. Remote CI passed on `a38e671`.

SAFE TO MERGE. No. Live Google verification and institutional authorization remain open.

SAFE FOR STAGING DEPLOYMENT. No. No host is provisioned, and OAuth is expired.

SAFE FOR CONTROLLED EXTERNAL TESTING. No. The refresh token is expired or revoked.

SAFE FOR INSTITUTIONAL RESEARCH SUBMISSIONS. No.

READY FOR PRODUCTION DEPLOYMENT. No.
