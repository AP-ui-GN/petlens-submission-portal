# PetLens controlled integration readiness

Date: 21 Dec 2026, America/New_York.

This work continued from the local audit commits `3ac2909` and `3883bff`. It does not claim that PetLens is ready for institutional research submissions.

## 1. Repository and branch state

| Item | Value |
| --- | --- |
| Starting branch | `cursor/sheets-sync-integrity-e680` at `3883bff` |
| Work branch | `cursor/controlled-integration-readiness-e680` |
| `origin/main` | `c0cdba8` |
| Open pull requests | #8, #11, #13. None were merged |
| Push, merge, deploy | Not done |
| Operational Drive and `Data - PETLENS FORM` | Not written |

## 2. Problems discovered

- Portal inventory tabs omitted recording metadata, dog links, document category and description, and field status.
- `DOG DATA` left `Video Link` blank even when a Drive file id existed.
- Each Sheets sync rewrote every mirrored tab in one request. Mocked payload size grew with row count.
- CSV exports stopped at 500 rows because `listVideos` caps one page at 500 and the export routes requested one page.
- ZIP extraction ran inside the upload request. `archive.extract` only checked whether extraction had already finished.
- Production consent is still the placeholder text. The five permission answers are stored as `not_provided` and are not collected by the form.
- Disposable Google credentials and folder ids required for a live test are incomplete. The controlled check made no Google call.

Observed form headers on `OWNER DATA`, `DOG DATA`, and `CONSENT` were left unchanged. Health and injury cells stay blank because those facts are not stored. `RESPONSES` is still not written.

## 3. Changes implemented

- `VIDEO INVENTORY`, `DOCUMENT INVENTORY`, and `DOG ENTRIES` now carry the stored research fields and statuses. A previous portal header is upgraded. Any other header still stops the sync.
- `DOG DATA` keeps its observed header and now writes Drive links for the linked videos.
- Sheet writes skip a tab whose current values already match PostgreSQL, and otherwise write in chunks of 500 rows. A failed chunk leaves PostgreSQL unchanged. The next sync rewrites from PostgreSQL.
- CSV exports page through every matching video and stream the file. Admin JSON export accepts a cursor.
- ZIP upload stores the archive and queues `archive.extract`. The worker extracts with the existing safety checks, keeps duplicate names as separate files, and marks the archive extracted only after the entry records are stored. Finalization is refused while any archive is not extracted.
- `scripts/controlled-google-integration.ts` refuses to run without disposable folder ids, refuses the operational workbook title, and does not upload or write cells.

## 4. Files modified

- `src/server/google/sheets-mirror.ts`
- `src/server/google/workbook-tabs.ts`
- `src/server/services/exports.ts`
- `src/app/api/v1/exports/videos.csv/route.ts`
- `src/app/api/admin/exports/route.ts`
- `src/server/submissions.ts`
- `src/server/jobs/handlers.ts`
- `src/server/services/submissions.ts`
- `src/server/uploads/sessions.ts`
- `src/components/submission-form.tsx`
- `scripts/controlled-google-integration.ts`
- `tests/sheets/research-map.test.ts`
- `tests/sheets/sync-measure.test.ts`
- `tests/api/export-scale.test.ts`
- `tests/uploads/archive-retry.test.ts`
- `tests/uploads/archive-finalize.test.ts`
- `tests/fixes/audit-fixes.test.ts`
- `docs/PETLENS_CONTROLLED_INTEGRATION_READINESS.md`

## 5. Tests added

- `tests/sheets/research-map.test.ts` checks recording date, unknown gait, dog id, document description, dog status, and upgrade of the previous video header.
- `tests/api/export-scale.test.ts` exports 501 videos through the API CSV route and the admin CSV route.
- `tests/uploads/archive-finalize.test.ts` checks that a stored archive cannot be finalized before extraction.
- Existing ZIP tests now run the extraction job after the upload request returns.

## 6. Test results

| Check | Result |
| --- | --- |
| ESLint | Passed |
| `tsc --noEmit` | Passed |
| Full suite | 143 passed, 0 failed, 57 suites |
| Fresh migration | 19 migrations on an empty database |
| Restore drill | Source and restored counts matched: 1 submission, 1 video, 5 permission answers, 1 audit event, 19 migrations |
| Live Google integration | Not run |
| Browser end-to-end | Not run |

All Google calls in the automated suite were mocked.

## 7. Google Drive integration results

No live Drive upload, folder lookup, or review move was performed.

`scripts/controlled-google-integration.ts` exited `BLOCKED` with `liveCalls: 0` because `GOOGLE_DATASET_ROOT_FOLDER_ID`, `GOOGLE_APPROVED_FOLDER_ID`, and `GOOGLE_REJECTED_FOLDER_ID` were missing.

The application still creates a submission folder only under the configured incoming folder id. It does not create `Petlens Dataset` or replace `01 - Incoming Videos`, `02 - Approved Videos`, `03 - Rejected Videos`, or `04 - Dataset Information`. A missing or out-of-root folder id fails closed.

## 8. Google Sheets integration results

Mocked tests confirmed:

- Research fields are written on the portal inventory tabs.
- The previous portal header can be upgraded.
- A foreign header is refused.
- A foreign row is kept.
- A deleted portal row is removed.
- A retry does not add a second row for the same id.
- PostgreSQL stays finalized when Sheets is unavailable.

No live spreadsheet was read or written.

## 9. Scalability measurements

Mocked sync, no Google call. These numbers are local CPU and mocked HTTP only.

| Videos | Mocked time | API calls | Largest request body |
| --- | --- | --- | --- |
| 100 | 47 ms | 19 | 17,618 bytes |
| 500 | 15 ms | 20 | 87,044 bytes |
| 1,000 | 22 ms | 21 | 87,044 bytes |
| 2,000 | 26 ms | 23 | 87,512 bytes |
| 2,500 | 25 ms | 24 | 87,512 bytes |
| 5,000 | 50 ms | 29 | 87,512 bytes |

Chunking kept the largest mocked body near 87 KB. Call count now grows with row count. Live Google latency, quota, and retry cost were not measured. A full rewrite still reads every mirrored tab on every sync. An unchanged tab skips the write.

Google Sheets write quota is a live risk until a disposable spreadsheet is measured at these sizes.

## 10. Remaining consent and permission requirements

PetLens must approve all of the following before launch:

1. Consent wording, version label, and body hash. The installed text is still `placeholder-not-for-production`.
2. Official permission codes. Placeholder and example codes are rejected.
3. Explicit decisions for Research, AI Development, AI Training, Testing, and Publication.
4. Whether those five answers are collected per submission or per recording.
5. Whether dataset access requires a granted permission. The current dataset filter uses `allows_dataset_access`.

Current behavior:

- New submissions store all five answers as `not_provided`.
- `not_provided` is not a grant.
- The form does not collect the five answers.
- Consent records are immutable and tied to the submission and consent version. Dog ids and video ids are written on the consent sheet row from the stored relationships.
- Production create stays closed until non-placeholder consent and at least one real permission catalog row exist. One catalog row is not approval of the five permissions.

No legal wording or permission code was invented.

## 11. Outstanding risks

- Live Drive and Sheets behavior is unproven.
- ZIP extraction now depends on the worker. If the worker is stopped, the archive stays queued and finalization stays blocked.
- A partial sheet chunk can leave a tab half-written until the next successful sync.
- `DOG DATA` still cannot show unknown versus not-provided without changing the observed header.
- CSV export is complete, but the interactive video API still pages at 500 rows.
- The production permission gate does not require a separate approval record for each of the five permissions.

## 12. Exact next steps

1. Provide a disposable Drive root, incoming, approved, and rejected folder ids, plus a spreadsheet that is not `Data - PETLENS FORM`.
2. Set `PETLENS_DISPOSABLE_GOOGLE=1` only in that test process.
3. Run the read-only controlled check, then an authorized live upload, retry, review-move, and Sheets sync.
4. Measure live Sheets time and quota at 100, 500, 1,000, 2,500, and 5,000 rows.
5. Obtain approved consent wording and the five permission decisions.
6. Keep institutional intake closed until those approvals and the live test exist.

## Verdicts

**A. Safe for independent code review: YES.** The branch contains the mapping, export, sync, and ZIP changes, with mocked regression tests.

**B. Safe to merge: NO.** Live Google behavior is unproven, consent is unapproved, and ZIP completion now depends on a running worker.

**C. Safe for controlled external integration testing: NO.** The disposable folder ids are incomplete, and no live integration test was run. The code is closer to that test, but the test itself has not been authorized or performed.

**D. Safe for institutional research submissions: NO.** Consent and permission approval are missing, and live storage and synchronization have not been proven.
