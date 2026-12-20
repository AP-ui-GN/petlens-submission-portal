# PetLens critical security and readiness audit

Prepared: 19 Dec 2026, about 10:15 PM America/New_York.

This report covers local work on `cursor/sheets-sync-integrity-e680`. It is not a production-readiness verdict. No live Google call was made. `Data - PETLENS FORM` was not read or written. Nothing was pushed, merged, or deployed.

## 1. Repository and branch state

| Item | Value |
| --- | --- |
| Branch | `cursor/sheets-sync-integrity-e680` |
| Starting commit for this pass | `c9f949a09603bf3b63a7ddee3fe019626f53723e` |
| Commit after this pass | `b268bc4c732c5f66fc415522a09cd9e796d9a71e` |
| `origin/main` | `c0cdba8a2aacaebe27e18c562876fa5461e00638` |
| Tracking | Local branch is ahead of `origin/cursor/research-requirements-e680`. This branch is not on GitHub |
| Open pull requests | #11 open, #13 open, #8 open |
| Working tree at the start of this pass | Clean at `c9f949a` |

## 2. Original audit findings and whether each was verified

The previous independent review of `c9f949a` was checked against the code before any change.

| Finding | Verified on `c9f949a` | Status after this pass |
| --- | --- | --- |
| Dataset CSV export ignored `access_grants` | Yes. `videos.csv/route.ts` called `listVideos` without `datasetOnly` or `accessUserId` | Fixed and tested |
| Dataset user could open `/admin` and see submission details | Yes. The admin page loaded search and detail for any signed-in role | Fixed on the server. Dataset users are refused before submission queries |
| Admin CSV export allowed `dataset_user` | Yes. `roleAllows(dataset_user, "export")` was true and the query was unscoped | Fixed. Admin export now requires an administrative role |
| Upload token could change a finalized submission and reset status to `uploading` | Yes. `reserveUpload` updated `intake_status` without checking finalized | Fixed and tested |
| `recoverStuckJobs` reclaimed a running job after 15 minutes | Yes. Recovery used `locked_at` only | Fixed with lease owner and lease expiry |
| `finishJob` did not require ownership | Yes | Fixed |
| Full-tab Sheets rewrite | Yes | Measured with mocks. Architecture not replaced |
| Research fields supported by schema but not collected in the UI | Yes | UI now collects the existing dog, recording, and document fields |
| Five permission answers seeded `not_provided` and not collected | Yes | Unchanged on purpose. PetLens has not supplied wording or codes |
| `applyDogPlan` ran before the finalize transaction | Yes | Moved into the finalize transaction |
| Dog-link and archive changes did not bump sync status | Yes | `enqueueSheetSyncIfFinalized` now marks the submission pending |
| `SUBMISSIONS.status` always `Received` | Yes | Partial submissions now write `Partial` |
| `DOG DATA` showed only the first video | Yes | The existing Video ID cell now lists every non-deleted video id |
| Technical metadata absent from CSV | Yes | CSV and JSON export now include duration, size, resolution, FPS, and Drive file id |
| ZIP extraction on the web request path | Yes | Not moved. Documented as remaining work |
| Video probe downloads the whole Drive object | Yes | Not changed. Documented as remaining work |
| Admin GET export lacked CSRF/origin protection | Yes | Cross-site `Sec-Fetch-Site` is refused |
| Finalize not written to `audit_events` | Yes | Finalize now writes `submission.finalize` |
| Backup restore not tested | Yes | Local restore drill completed against `petlens_test` |
| Soft delete lacked an admin workflow | Yes | Admin review role can soft-delete a video or document and queue sync |

## 3. Files changed

- `migrations/0019_job_leases.sql`
- `src/server/auth/admin.ts`
- `src/server/jobs/queue.ts`
- `src/server/jobs/handlers.ts`
- `src/server/uploads/sessions.ts`
- `src/server/services/submissions.ts`
- `src/server/services/identity.ts`
- `src/server/services/exports.ts`
- `src/server/google/sync-queue.ts`
- `src/server/google/sheets-mirror.ts`
- `src/server/google/workbook-tabs.ts`
- `src/server/submissions.ts`
- `src/app/admin/page.tsx`
- `src/app/api/admin/exports/route.ts`
- `src/app/api/admin/records/route.ts`
- `src/app/api/research-catalog/route.ts`
- `src/app/api/submissions/route.ts`
- `src/app/api/uploads/route.ts`
- `src/app/api/uploads/[id]/route.ts`
- `src/app/api/v1/exports/videos.csv/route.ts`
- `src/components/dog-panel.tsx`
- `src/components/submission-form.tsx`
- `tests/api/dataset-grants.test.ts`
- `tests/uploads/finalize-freeze.test.ts`
- `tests/jobs/lease.test.ts`
- `tests/jobs/recover.test.ts`
- `tests/sheets/sync-measure.test.ts`
- `tests/helpers/db.ts`
- `docs/PETLENS_CRITICAL_SECURITY_AND_READINESS_AUDIT.md`

## 4. Database migrations

`migrations/0019_job_leases.sql` adds `jobs.lease_owner` and `jobs.lease_expires_at`, plus an index for running leases. No research tables were redesigned. Existing identifiers, consent tables, and permission-answer tables are unchanged.

## 5. Critical issues and implemented fixes

### Dataset-user access control

`GET /api/v1/exports/videos.csv` now applies the same grant filter as the video list and download manifest. Dataset users never receive researcher PII from that export. `/admin` refuses `dataset_user` before loading submissions. Admin CSV and JSON exports refuse `dataset_user` and refuse a cross-site fetch. Owner and reviewer access is unchanged. Missing, expired, and revoked grants deny the dataset export.

### Finalized submission freeze

A finalized submission is immutable to the researcher upload token. New reservations, chunk completion, multipart upload, and metadata changes are rejected with `This submission is finalized. Nothing was changed.` `reserveUpload` locks the submission row and never writes `uploading` over `finalized`. Administrative review, dog linking, and soft delete still use admin sessions.

### Worker job ownership

Each claim writes a lease owner and a two-minute lease. The worker renews the lease while the job runs. Recovery reclaims a job only when the lease has expired. `finishJob` updates a job only when it is still running and owned by that worker. An old worker cannot complete a reclaimed job.

## 6. Tests added and exact results

Automated unit and mocked integration tests, local only:

- ESLint: passed
- `tsc --noEmit`: passed
- `npm test`: 135 passed, 0 failed

New tests:

- `tests/api/dataset-grants.test.ts`: authorized export and download succeed; unauthorized export, other-institution filter, admin export, revoked grant, and expired grant fail
- `tests/uploads/finalize-freeze.test.ts`: upload before finalize succeeds; later reservation and metadata change fail; a reservation racing finalize does not leave the submission unfinalized; the mocked mirror still contains the finalized submission
- `tests/jobs/lease.test.ts`: owner completion, failed completion, lease renewal, expired reclaim, two workers claiming one job, old worker cannot finish a reclaimed job
- `tests/sheets/sync-measure.test.ts`: mocked sync measurement for 100, 500, 1,000, and 2,000 video rows

These Google tests are mocked. They are not live Google tests. No load test against Drive or Sheets was run.

## 7. Remaining security risks

- Live Google credentials and a disposable spreadsheet are still required before any external integration test.
- Download URLs still carry a short-lived HMAC token in the path.
- ZIP extraction still runs on the web request path.
- Production consent and official permission codes are still absent, so production create remains blocked.
- Dataset-user refusal on `/admin` is enforced in the page. There is no separate browser test of that page in this pass.

## 8. Remaining data-integrity risks

- A failed later Sheets tab can leave earlier tabs updated until retry. The dataset is not marked synced.
- Soft delete removes the row from the next mirror. Drive files are not deleted by that admin action.
- An upload already in flight when finalize wins the row lock is rejected at completion. The Drive object may already exist. The submission stays finalized.
- Sheets still rewrite whole tabs. A live failure mode at large row counts is unmeasured.

## 9. Google Drive and Sheets verification status

| Check | Status |
| --- | --- |
| Mocked Sheets mirror, deleted rows, foreign rows, draft exclusion | Passed locally |
| Drive folder isolation tests | Passed locally |
| Live Drive upload, move, or Sheets write | Not run |
| Operational workbook `Data - PETLENS FORM` | Not accessed |

## 10. Research metadata completeness

The portal now collects, when the researcher provides them:

- Dog breed, age, and weight, with `unknown`, `not_provided`, and `not_applicable` kept distinct from a provided value
- Recording date, camera angle, surface, gait type, and slow-motion status
- Document category and description

PostgreSQL already stored these columns. The form previously left most of them at `not_provided`.

Still not mirrored onto `VIDEO INVENTORY`, because that tab keeps the operational header: recording date, camera angle, surface, gait, slow motion, duration, resolution, FPS, and dog id. Those values are stored in PostgreSQL and included in the dataset export. `DOG DATA` already had age and weight columns and now receives collected values. Health, injury, and activity fields were not added.

The catalog endpoint returns the codes currently stored in `surface_types`, `camera_angles`, `gait_types`, and `document_categories`. Those seed rows are the existing example catalog. PetLens still needs to replace them with the approved lists.

## 11. Consent and permission blockers

PetLens must supply all of the following before permission collection can be completed:

1. Approved consent wording and a version label that is not a placeholder.
2. Official permission codes for Research, AI Development, AI Training, Testing, and Publication.
3. A decision on whether a later permission change must append a new historical row. The current tables reject updates and allow one row per submission and permission key.
4. A decision on whether per-video overrides are required. `video_permission_answers` exists and still has no intake writer.
5. Confirmation of whether dataset access should continue to use `videos.usage_permission_code` or move to the five independent answers.

No consent language or permission code was invented. Production create stays blocked until the approved wording and catalog exist.

## 12. Institutional scalability evidence

Mocked Sheets sync, no Google network:

| Videos | Mocked sync time | Google calls | Largest request body |
| --- | --- | --- | --- |
| 100 | 37 ms | 19 | 6,499 bytes |
| 500 | 10 ms | 19 | 32,499 bytes |
| 1,000 | 12 ms | 19 | 64,999 bytes |
| 2,000 | 17 ms | 19 | 130,999 bytes |

These numbers measure local rewrite preparation against a mock fetch. They do not measure Google latency, quota, or a 30-second request timeout. Call count stayed constant because the current design rewrites whole tabs. Payload size grew with row count. This is not evidence of institutional scalability.

The architecture was not replaced. A safe next design is stable-id updates, batched writes, change detection, and periodic full reconciliation, after a disposable spreadsheet exists.

## 13. Backup and recovery status

`scripts/restore-drill.sh` dumped `petlens_test` and restored it into `petlens_restore_drill`. The restored database contained 19 migrations. This is a local drill, not a production restore. Drive files are not in the dump.

## 14. Exact remaining work before external testing

1. Provide a disposable spreadsheet id that is not `Data - PETLENS FORM`.
2. Provide disposable Drive folder ids under a disposable root.
3. Run live create, update, retry, timeout, deleted-row, and concurrent-worker checks.
4. Repeat the mocked 100 / 500 / 1,000 / 2,000 measurements against that disposable spreadsheet and record Google latency and failures.
5. Keep the operational workbook unused.

## 15. Exact remaining work before institutional production use

1. Complete every item in section 14.
2. Install approved consent wording and official permission codes, then add collection only after that decision.
3. Replace example research catalogs with the approved lists.
4. Decide Sheets columns for recording metadata and technical metadata, or keep those facts in PostgreSQL and the export only.
5. Move ZIP extraction off the request path if institutional archives will be large.
6. Measure probe time and disk use for large videos.
7. Replace full-tab rewrite before relying on Sheets for thousands of videos.
8. Complete a production backup and restore drill on the production database host.
9. Review and merge in order: PR #11, then PR #13, then this branch. Do not merge PR #8 as part of that sequence.

## Verdicts

**A. Safe for independent code review: yes.** The critical access, freeze, and lease fixes are implemented and covered by local tests. The branch is still unpublished.

**B. Safe to merge: no.** The branch is unpushed, sits on unmerged PR #11 and #13 work, and still has the production blockers below.

**C. Safe for controlled external integration testing: no.** No disposable Google environment is configured, and live Drive and Sheets behavior is unproven.

**D. Safe for institutional research submissions: no.** Consent, permission codes, live Google verification, Sheets scale evidence, and production restore remain incomplete.

A green test suite does not make PetLens production-ready.
