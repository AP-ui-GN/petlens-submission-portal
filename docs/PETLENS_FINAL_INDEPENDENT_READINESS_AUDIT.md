# PetLens final independent security, regression, and integration readiness audit

Audit date: 19 Dec 2026, America/New_York.

This audit inspected the repository directly. Previous reports were treated as claims to reproduce, not as evidence.

## 1. Repository state and commit

| Item | Observed value |
| --- | --- |
| Branch | `cursor/sheets-sync-integrity-e680` |
| Commit at the start of this audit | `d21e9cd38b25eefedcae1b53fe6de913193ea4a4` |
| Local commit with the audit fixes | `3ac2909870cc871bb2f34c369d7788c684bc20cf` |
| Working tree at the start | Clean |
| Tracking | Ahead of `origin/cursor/research-requirements-e680` by 10 commits |
| `origin/main` | `c0cdba8a2aacaebe27e18c562876fa5461e00638` |
| Push, merge, deploy, pull request | Not done |
| Operational Google Drive | Not accessed |
| `Data - PETLENS FORM` | Not accessed |

`d21e9cd` was the current commit when the audit began. The defects below were reproduced on that commit, then fixed locally in `3ac2909870cc871bb2f34c369d7788c684bc20cf`. That commit was not pushed.

## 2. Previous fixes independently verified

These earlier fixes held up under code inspection and the tests named here.

### Dataset-user access control

`GET /api/v1/videos`, `GET /api/v1/videos/[id]/download`, `POST /api/v1/downloads/manifest`, and `GET /api/v1/exports/videos.csv` pass `datasetOnly` and `accessUserId` for `dataset_user`. `listVideos` requires an active grant and `allows_dataset_access`. Revoked and expired grants are excluded in SQL. `/files/[token]` rechecks the token, the user status, and the grant at download time. `/admin` and `GET /api/admin/exports` reject `dataset_user` through `isAdministrativeRole`.

`tests/api/dataset-grants.test.ts` confirmed that a dataset user can export and request a download only for a granted submission, cannot see another submission by id, receives no researcher email in the CSV, is denied the admin export, and loses CSV access after revoke and after expiry.

No document or archive download route exists for dataset users. A Drive file id is not accepted as a download key. The signed file route looks up the video public id, then streams the stored Drive id.

### Finalized-submission immutability

Researcher mutation routes call `authorizeMutableSubmission`. `reserveUpload` locks the submission row and rejects `finalized`. `recordChunk` rejects a finalized owner. The race test in `tests/uploads/finalize-freeze.test.ts` left `intake_status = finalized` when reservation and finalization ran together. A rejected later upload left the submission on the mocked research mirror.

Administrative review, dog linking, and soft delete remain available after finalization. Those are staff actions, not researcher-token actions.

### Worker leases

`claimJobs` uses `FOR UPDATE SKIP LOCKED`. `finishJob` requires the matching `lease_owner`. `renewJobLease` extends a live lease. `recoverStuckJobs` reclaims only an expired lease, or a legacy row with no lease that has been locked for 15 minutes. `tests/jobs/lease.test.ts` confirmed exclusive claim, renewal, and owner-only completion.

### Sheets safeguards already present

Mirror queries require `intake_status = 'finalized'`. `replaceTab` preserves a row whose key is not portal-owned. Soft-deleted portal keys are in `portalOwnedKeys`, so a deleted portal row at the sheet tail can be cleared. Sync runs under advisory lock `814202`. Consent rows write each of the five permission answers separately, and a missing answer is `not_provided`.

### Research fields in the form and database

The intake form collects dog breed, age, and weight with field status; recording date, surface, camera angle, gait, and slow motion; and document category and description. Duration, resolution, and FPS are probe outputs, not form inputs. Health and injury columns on `DOG DATA` are written as empty strings. This audit did not invent values for those columns.

## 3. Security findings

Verified controls:

- Dataset users are limited to granted, approved videos whose permission allows dataset access.
- Admin pages and admin CSV export reject dataset users.
- Download tokens are checked again when the file is streamed.
- Administrative review, linking, export, and job retry check role, origin, and CSRF.
- Token listing is limited to `owner`.

Remaining security limits:

- `GET /api/v1/exports/videos.csv` and the admin CSV export return at most 500 rows and do not accept a cursor. A caller with more than 500 visible videos receives a truncated file. This is an export completeness limit. The grant filter still applies to the rows that are returned.
- `GET /api/research-catalog` is unauthenticated. It returns active reference codes only.
- CSV formula cells are prefixed. That guard was not re-broken in this audit.

No cross-organization dataset leak was reproduced after the grant checks.

## 4. Data-integrity findings

Confirmed and fixed in this audit:

1. A dog plan whose `clientRef` was not a UUID was skipped. Finalization still succeeded, the dog row was not created, and the video stayed unlinked. Reproduction: `tests/audit/dog-ref.test.ts` on the pre-fix code finalized `clientRef = "dog-a"` and observed zero dog entries. The code now rejects that plan and leaves the submission unfinalized.
2. Recording metadata marked `provided` with no value reached the database check constraint. Reproduction: `updateVideoMetadata` with `gaitTypeStatus = "provided"` and no gait code. The updater now rejects that input before writing, and the stored status stays `not_provided`.

Still true after the fixes:

- Finalized submissions stay finalized when a later researcher upload is rejected.
- Two dogs in one submission keep separate breed values and separate video links. Covered by `tests/audit/dog-ref.test.ts`.
- Dog matching by a researcher token after finalization has no route. Staff linking remains a separate admin action.

## 5. Worker reliability findings

Confirmed and fixed:

The worker previously claimed up to five jobs at once and renewed only the job it was currently running. A later job in that batch could expire and be claimed by another worker while the first worker still held it in memory. Reproduction: claim two jobs as `worker-a`, expire the second lease, recover, and claim it as `worker-b`. The second job became `queued` and was stolen while the first job was still `running`.

The worker now claims one job immediately before running it. `claimJobs` defaults to one row. `tests/audit/independent-repro.test.ts` runs two `upload.expire` jobs through `workerOnce` and observes both succeeded with no remaining lease.

Still open:

- Lease renewal does not stop a job if renewal fails. A worker that loses its lease can still finish the Google side effect. Sheets writes are serialized by the advisory lock. Drive organize is written to be repeatable, but a lost response after a successful Google call was not exercised against live Google.
- `SIGTERM` stops the loop after the current `workerOnce` call. A process kill leaves the job running until the lease expires.
- A job longer than 15 minutes stays owned while renewal succeeds. That was reasoned from the lease code and the 20-second renewal interval. A real 15-minute Google job was not run.
- `claimJobs(2)` can still lease a second job that is not yet running. The production worker no longer calls it that way. The reproduction test still shows that batch claim is unsafe.

## 6. Google Sheets findings

Mocked sync, with no Google call:

| Videos | Mocked sync time | API calls | Largest request body |
| --- | --- | --- | --- |
| 100 | 37 ms | 19 | 6,499 bytes |
| 500 | 12 ms | 19 | 32,499 bytes |
| 1,000 | 13 ms | 19 | 64,999 bytes |
| 2,000 | 17 ms | 19 | 130,999 bytes |
| 5,000 | 63 ms | 19 | 328,999 bytes |

These numbers measure local row building and mocked HTTP. They do not measure Google latency, quota, or a live full-tab rewrite. Call count stayed constant because each sync rewrites whole tabs. Payload size grew with row count. A live institutional workload still depends on Google accepting one rewrite of every mirrored tab on every sync.

The full-tab rewrite is the scaling bottleneck. A later change should measure a live disposable spreadsheet at these row counts before any incremental-write redesign. This audit did not rewrite that architecture.

Other sheet findings:

- Draft and uploading submissions are excluded by the finalized filter.
- Retry rewrites the same ids. It does not append a second portal row for the same id.
- A partial multi-tab failure marks the snapshotted sync rows failed and throws. The next sync rewrites from PostgreSQL. A live partial failure was not run.
- Concurrent sync jobs wait on the advisory lock. The later writer reads PostgreSQL again.
- Permission cells use the stored status or code. They are not rewritten as approved.

## 7. Research metadata findings

Collected and stored when the client sends them:

- Dog id, breed, age, weight, and unknown or not-provided status.
- Video id, recording date, camera angle, surface, gait, slow motion, original filename, file size, and dog link.
- Document description and submission link. Document category is stored when the code exists.
- Drive file id after a successful store.
- Duration, resolution, and FPS after a successful probe.

Export gaps:

- `VIDEO INVENTORY` contains video id, submission id, filename, review, Drive file id, Drive link, and SHA-256. It does not contain recording date, surface, camera angle, gait, slow motion, size, duration, resolution, FPS, or dog id.
- `DOCUMENT INVENTORY` contains document id, submission id, filename, Drive file id, Drive link, and SHA-256. It does not contain category or description.
- `DOG DATA` contains breed, age, and weight values. It does not contain the field status, so unknown and not-provided both appear blank. Health and injury cells stay empty.
- `DOG ENTRIES` contains dog id, submission id, label, and claimed dog id. It does not contain breed, age, or weight.
- The CSV export includes recording fields, breed, duration, resolution, FPS, and Drive file id. It omits age, weight, and every field status. The JSON video API includes age, weight, and statuses.

The database remains the complete record. The spreadsheet is not a complete research export.

## 8. Upload and ZIP findings

Covered by existing tests: same original filename stored twice, dropped-chunk resume, stored-file retry, damaged ZIP, fake ZIP extension, ZIP bomb, entry limit, nested ZIP, nested entry budget, symlink and encryption rejection, and two archive entries with the same path stored as separate files.

ZIP extraction runs on the upload request path in `uploadOneFile` and `storeArchive`. `/api/submissions` sets `maxDuration` to 300 seconds. Default limits allow a 1 GiB file, an 8 GiB submission, 2,000 archive entries, and 8 GiB expanded. A large archive can occupy the request, CPU, disk, and memory for that window. This audit did not run a hundreds-of-files or multi-gigabyte load test. Temporary extraction directories are removed by the existing archive tests' cleanup paths; a killed request was not measured.

Duplicate filenames are kept as separate client keys. They are not silently dropped.

## 9. Database backup and restore findings

- 19 migrations are present, including `0019_job_leases.sql`.
- A fresh database `petlens_fresh_audit` applied all 19 migrations.
- `scripts/restore-drill.sh` restored `petlens_test` into a separate database. The script itself checks only the migration count.
- An independent comparison after a dog-identity test found the source and restored databases both contained 2 dogs, 2 dog entries, 2 videos, and breed statuses `provided` and `unknown`.
- A separate comparison after a finalized submission with one video, one document, five permission answers, consent, and audit rows matched on both sides.
- The earlier 2,000-video measurement database also restored with 2,000 videos on both sides.

The drill used local disposable databases. It did not use production data. The restore script should eventually assert row counts itself. That check was done by hand in this audit.

## 10. Consent blockers

Production create stays closed while `PETLENS_ENV=production` and either consent is missing or placeholder, or no real permission catalog exists.

Still required from PetLens before institutional intake:

- Approved consent wording.
- Official permission codes.
- Explicit approval for Research, AI Development, AI Training, Testing, and Publication.

Current behavior:

- New submissions store all five answers as `not_provided`.
- The intake form does not collect those five answers.
- `not_provided` is not treated as consent.
- `permissionsConfigured()` opens when any one active non-placeholder permission code exists. It does not require a code for each of the five permissions.
- Placeholder and example consent cannot be installed.

No consent wording or permission code was invented in this audit.

## 11. Files changed

- `src/server/jobs/handlers.ts` — claim and run one job at a time.
- `src/server/jobs/queue.ts` — default claim limit is 1.
- `src/server/services/identity.ts` — reject a non-UUID dog reference, reject `provided` without a value, and reject an unknown recording or document code.
- `src/app/api/submissions/route.ts` — return the rejection text when the failure says nothing was changed.
- `tests/audit/independent-repro.test.ts` — lease-batch and metadata reproductions, plus the one-job worker check.
- `tests/audit/dog-ref.test.ts` — rejected non-UUID dog reference, and two dogs kept separate.
- `docs/PETLENS_FINAL_INDEPENDENT_READINESS_AUDIT.md` — this report.

## 12. Tests executed and exact results

| Check | Result |
| --- | --- |
| ESLint | Passed |
| `tsc --noEmit` | Passed |
| Full suite `npm test` | 140 passed, 0 failed, 54 suites |
| Mocked Sheets measurement | 100, 500, 1,000, and 2,000 passed inside the suite; 5,000 measured separately |
| Restore drill | Passed; row counts compared separately |
| Fresh migration | 19 migrations on an empty database |
| Live Google integration | Not run |
| Load test of uploads or ZIP | Not run |
| Browser end-to-end | Not run in this audit |

The 140 tests are local automated tests. Google Drive and Sheets calls in those tests are mocked. The 5,000-video measurement is also mocked.

An earlier measurement run failed with a database deadlock because it shared `petlens_test` with another test process. The isolated rerun passed. That failure was not a product defect.

## 13. Confirmed defects and reproductions

| Defect | Reproduction | Fix |
| --- | --- | --- |
| Batch-claimed job stolen while an earlier job is still running | Claim 2 jobs, expire the second lease, recover, claim as another worker | Worker claims one job at a time |
| `provided` recording status saved with no value | `updateVideoMetadata` with gait status `provided` and no code | Reject before the write |
| Non-UUID dog reference dropped during finalization | Finalize with `clientRef = "dog-a"` | Reject and leave the submission unfinalized |

## 14. Remaining risks

- No live Google authentication, upload, review move, or Sheets write was performed.
- Spreadsheet tabs omit research fields that PostgreSQL stores.
- Full-tab rewrite cost against live Google is unmeasured at 100 through 5,000 videos.
- CSV exports stop at 500 rows.
- ZIP extraction remains on the request path.
- A worker that loses its lease can still complete a Google side effect.
- The production permission gate does not require all five official permissions.
- Consent wording and the five permission decisions are still unapproved.
- `docs/GOOGLE_SETUP.md` still contains older setup text. The runtime rules are the environment ids in `src/server/storage/drive-folders.ts` and `src/server/env.ts`.

## 15. Exact prerequisites for controlled external testing

All of the following are missing in this environment. None of the Google variable names below were set.

1. OAuth client id, client secret, and refresh token for `petlens.app@gmail.com`.
2. A disposable Drive root that is not the operational Petlens Dataset, plus incoming, approved, and rejected folders under that root.
3. A disposable spreadsheet that is not `Data - PETLENS FORM`.
4. Process environment values for `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN`, `GOOGLE_SHEET_ID`, `GOOGLE_DATASET_ROOT_FOLDER_ID`, `GOOGLE_INCOMING_FOLDER_ID`, `GOOGLE_APPROVED_FOLDER_ID`, and `GOOGLE_REJECTED_FOLDER_ID`.
5. A database and worker process that use only those disposable ids.
6. An authorized live run that proves account identity, folder placement, duplicate filenames, upload recovery, approve and reject moves, sheet create and update, and retry without duplication.
7. Confirmation that the operational workbook and dataset were not touched.

Until that run exists, live integration is unverified.

## Verdicts

**A. Safe for independent code review.** Yes. The branch can be reviewed. The defects found in this audit are fixed locally and covered by tests.

**B. Safe to merge.** No. Spreadsheet research fields are incomplete, live Google behavior is unproven, consent is unapproved, and the remaining worker and export limits are unresolved.

**C. Safe for controlled external integration testing.** No. The disposable Google resources and credentials are not available here, and no live test was run. A later controlled test still needs the prerequisites in section 15.

**D. Safe for institutional research submissions.** No. Production consent and permission approval are missing, the research spreadsheet is incomplete, and live storage and sync have not been proven.
