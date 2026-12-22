# PetLens Google integration verification

Date: 21 Dec 2026, America/New_York.

This verification did not use real researcher data. Mocked and offline results are labeled as such.

## Update: disposable environment preparation

Starting commit for this update: `d315aed` on `cursor/controlled-integration-readiness-e680`.

The earlier live test was blocked because disposable folder ids were missing. Those resources now exist:

- Drive root named `PetLens Disposable Test Dataset`
- Child folders `01 - Incoming Videos`, `02 - Approved Videos`, `03 - Rejected Videos`, and `04 - Test Dataset Information`
- Spreadsheet named `PetLens Disposable Test Sheet`

The ids were written only to gitignored `.env.disposable.local`. They are not recorded here. `.env.local` was not used as the test target.

Read-only preflight result: `PREFLIGHT_PASSED` as `petlens.app@gmail.com`. The spreadsheet currently contains only `Sheet1`. These tabs are still missing and were not created by the preflight:

- `SUBMISSIONS`
- `OWNER DATA`
- `DOG DATA`
- `CONSENT`
- `BATCH SUBMISSIONS`
- `VIDEO INVENTORY`
- `DOCUMENT INVENTORY`
- `DOG INVENTORY`
- `DOG ENTRIES`
- `ARCHIVE INVENTORY`

Setup instructions are in `docs/PETLENS_DISPOSABLE_GOOGLE_SETUP.md`.

## Update: first live Google integration test

Starting commit: `127f70a`. Live work used only `.env.disposable.local`. Preflight passed before the write phases as `petlens.app@gmail.com`, root `PetLens Disposable Test Dataset`, spreadsheet `PetLens Disposable Test Sheet`.

### Live Google results

Spreadsheet tabs created with the application headers: `SUBMISSIONS`, `OWNER DATA`, `DOG DATA`, `DOG INVENTORY`, `VIDEO INVENTORY`, `DOCUMENT INVENTORY`, `DOG ENTRIES`, `CONSENT`, `BATCH SUBMISSIONS`, `ARCHIVE INVENTORY`. `Sheet1` was left in place. `RESPONSES` was not created, because the portal never writes that tab.

Drive uploads used synthetic files only:

- One MP4, three MP4s, and two files both named `same.mp4` received different Drive file ids.
- A resumable upload returned `more` after the first chunk and completed after resume.
- An invalid ZIP was rejected.
- A valid ZIP was stored, extracted by the worker, and marked `extracted`.
- 11 stored files for the synthetic submission were found under the disposable submission folder, and each Drive file id matched PostgreSQL.

Sheets sync wrote the finalized synthetic submission. After worker sync jobs finished:

- 5 submission rows, all unique.
- 48 video rows, matching 48 finalized PostgreSQL videos.
- Every finalized video Drive file id matched the sheet.
- `PL-2026-0004` has two dogs, unknown breed status on the first dog, and consent version `placeholder-not-for-production` with all five permissions `not_provided`.

The data model stores one researcher per submission. A second owner record was not created. The camera-angle catalog contains `side` and `front` only, so `rear` was not invented.

### Failures found and fixed during the live test

- An invalid ZIP on the Drive upload path left the archive `uploaded`, which blocked finalization. The archive is now marked `rejected`.
- Sheets returned HTTP 429 for read quota. The client retried too quickly. A 429 now waits 15 seconds and retries.
- The first live attempt used synthetic bytes that were not real MP4 files. Those 9 probes failed. Later uploads used ffmpeg-generated MP4 files, and 54 probes succeeded.

A forced Google outage was not induced. Recovery was tested by interrupting a resumable upload, retrying sync, and reclaiming an expired sync lease. Repeated sync did not duplicate the submission row.

### Live measurements

| Videos | Upload time | Sheets sync time |
| --- | --- | --- |
| 1 | 3,133 ms | 3,183 ms |
| 3 | 6,769 ms | 3,220 ms |
| 10 | 19,546 ms | 3,389 ms |
| 25 | 46,857 ms | 3,431 ms |

The successful live run recorded 1,105 HTTP calls, including preflight, uploads, probes, and syncs. Heap use was about 20 MB. 5,000 live uploads were not attempted. Earlier 100 to 5,000 figures remain mocked only.

### Local automated tests

`npm test`: 153 passed, 0 failed. Those tests are not live Google results.

### Remaining limits

- Consent is still `placeholder-not-for-production`.
- Permission answers remain `not_provided`.
- Institutional intake stays closed.
- `RESPONSES` is not a portal write target.
- One submission still has one researcher record.

## Earlier verification record

The sections below are the earlier verification record. The disposable-environment update above supersedes the earlier statement that the disposable folders did not exist.

## 1. Starting commit and branch

| Item | Value |
| --- | --- |
| Branch | `cursor/controlled-integration-readiness-e680` |
| Starting commit | `ec05c39be289ce7862df5d948a43fcb0647e969a` |
| Working tree at start | Clean |
| Previous fixes | Present. `3ac2909`, `3883bff`, and `ec05c39` are ancestors of the starting commit |
| Open pull requests | #8, #11, #13. None merged |
| CI for `ec05c39` | None. That commit is local and was not pushed |
| CI for `main` at `c0cdba8` | `verify`, `docker`, and `browser` succeeded on 17 Dec 2026, about 10:04 PM America/New_York |

No later commit existed on this branch before this verification.

## 2. Repository changes

Live Google testing was blocked. Offline verification then found two ZIP defects, and those were fixed:

- A local `.zip` upload that was not a ZIP was stored as an unfinished archive. Extraction was never queued, and finalization stayed blocked. The archive is now marked `rejected`.
- `GET /api/uploads` did not return archive status, so the form could not tell a failed extraction from one still running. The route now returns archive status, and the form stops when extraction failed or was rejected.

Finalization still refuses `uploaded`, `inspecting`, and `failed` archives. A `rejected` archive no longer blocks finalization by itself.

Files changed:

- `src/server/submissions.ts`
- `src/server/services/submissions.ts`
- `src/app/api/uploads/route.ts`
- `src/components/submission-form.tsx`
- `tests/uploads/archive-worker.test.ts`
- `tests/uploads/offline-submission.test.ts`
- `docs/PETLENS_GOOGLE_INTEGRATION_VERIFICATION.md`

## 3. Google Drive test results

Live Drive testing was not run.

`scripts/controlled-google-integration.ts` loaded the local env file and exited `BLOCKED` with `liveCalls: 0`. Missing names:

- `GOOGLE_DATASET_ROOT_FOLDER_ID`
- `GOOGLE_APPROVED_FOLDER_ID`
- `GOOGLE_REJECTED_FOLDER_ID`

The local env file has OAuth values, a spreadsheet id, and an incoming folder id. Those values were not printed. They were not used, because the disposable root, approved, and rejected folder ids are absent and `PETLENS_DISPOSABLE_GOOGLE` is not set. Production folders were not substituted.

Code inspection, not a live call:

- Folder lookup uses configured ids only. It does not search for `Petlens Dataset` by name.
- A missing folder configuration returns no folder config.
- A child folder must sit under the configured root.
- Submission folders are created under the configured incoming folder. The dataset root is not created by that path.

The required disposable tree was not available:

```text
PetLens Test Dataset/
  01 - Incoming Videos/
  02 - Approved Videos/
  03 - Rejected Videos/
```

Single upload, multi upload, large batch, duplicate filename, resumable upload, interruption, retry, file-id persistence, and folder placement were not proven against live Drive.

## 4. Google Sheets test results

Live Sheets testing was not run. No spreadsheet was read or written.

The implementation writes these tabs when present or when the portal creates them:

- `SUBMISSIONS`
- `OWNER DATA`
- `DOG DATA`
- `CONSENT`
- `BATCH SUBMISSIONS`
- `VIDEO INVENTORY`
- `DOCUMENT INVENTORY`
- `DOG INVENTORY`
- `DOG ENTRIES`
- `ARCHIVE INVENTORY`

`RESPONSES` is not written. `DOG ENTRIES` and `ARCHIVE INVENTORY` are portal tabs. They are part of the current writer even though the request list did not name them.

Mocked tests already cover header refusal, foreign-row preservation, duplicate prevention, and research-field mapping. Those tests are not live Google measurements.

## 5. Actual API measurements

No live Google API request was made. There is no live execution time, retry count, quota reading, or live row result for 100, 500, 1,000, 2,500, or 5,000 videos.

The previous mocked measurements remain mocked only. They are not repeated here as Google results.

## 6. ZIP extraction test results

These results used local storage and mocked Drive. They are not live Google results.

| Case | Result |
| --- | --- |
| Upload stores the archive and queues `archive.extract` | Passed offline |
| Worker extracts and creates the video record | Passed offline |
| Duplicate entry names stay separate | Passed earlier with mocked Drive |
| Nested archive entries stay separate | Passed earlier with mocked Drive |
| Path traversal entry is rejected and the safe entry is kept | Passed earlier with mocked Drive |
| Corrupted ZIP is not marked extracted | Passed offline |
| Fake ZIP is marked `rejected` | Passed offline after the fix |
| ZIP bomb, entry limit, symlink, encryption | Covered by existing archive unit tests |
| Finalization blocked while extraction is queued | Passed offline |

## 7. Worker recovery results

| Case | Result |
| --- | --- |
| Expired lease is reclaimed and extraction finishes | Passed offline |
| Two workers claiming one job: only one wins | Passed offline |
| Second extraction of an already extracted archive does not create a second video | Passed offline |
| Failed extraction job stays retryable and the archive stays `failed` | Passed offline |
| Lease owner is required to finish a job | Passed by existing lease tests |

A live worker restart against Google Drive was not run. The offline crash case set the archive to `inspecting`, expired the lease, recovered the job, and ran the worker again.

## 8. End-to-end submission results

A live institutional simulation was not run.

An offline simulation used synthetic data only:

- One researcher and one organization
- Two dogs
- Walk and trot recordings, plus one ZIP recording
- One document
- Unknown and not-provided metadata
- Five permission answers left `not_provided`

PostgreSQL kept each dog linked to its own recordings. Consent permission answers were not invented. Google Sheets agreement was not checked, because no spreadsheet was written.

The data model stores one researcher per submission. A separate owner record for multiple owners is not implemented.

## 9. Security findings

- Upload token checks and finalized-submission freeze were not weakened.
- Dataset grant tests were not changed.
- The controlled Google script made no live call and printed no credential values.
- A fake ZIP no longer remains an unfinished archive.
- Credentials in the local env file were not copied into this report.

No unauthorized-access regression was introduced by the ZIP status change. The upload list still requires the submission upload token.

## 10. Outstanding external requirements

PetLens still needs to supply:

1. `GOOGLE_DATASET_ROOT_FOLDER_ID` for a disposable root, not the operational Petlens Dataset
2. `GOOGLE_INCOMING_FOLDER_ID` for `01 - Incoming Videos` under that disposable root
3. `GOOGLE_APPROVED_FOLDER_ID` for `02 - Approved Videos` under that disposable root
4. `GOOGLE_REJECTED_FOLDER_ID` for `03 - Rejected Videos` under that disposable root
5. A disposable spreadsheet id that is not `Data - PETLENS FORM`
6. Confirmation that the OAuth client, secret, and refresh token in the test process belong to the intended PetLens account and are authorized for that disposable tree
7. `PETLENS_DISPOSABLE_GOOGLE=1` only in the disposable test process
8. Approved consent wording
9. Approved permission categories and codes for Research, AI Development, AI Training, Testing, and Publication

The current local env is incomplete for a disposable test. It must not be pointed at production folders to fill the gap.

## 11. Remaining defects

- Live Drive and Sheets behavior is unverified.
- `DOG DATA` still cannot distinguish unknown from not-provided without changing the observed workbook header.
- A partial Sheets chunk can leave a tab half-written until the next successful sync.
- ZIP completion depends on a running worker.
- Consent remains placeholder text.

## 12. Exact next steps

1. Create the disposable Drive tree and disposable spreadsheet listed above.
2. Put only those ids in a separate test process, with `PETLENS_DISPOSABLE_GOOGLE=1`.
3. Run the read-only controlled check. Stop if the spreadsheet title is `Data - PETLENS FORM` or a folder is outside the disposable root.
4. Then run live upload, retry, review move, ZIP extraction, and Sheets sync, including 100 through 5,000 rows.
5. Keep institutional intake closed until consent and permission approval exist.

## Verdicts

**A. Safe for independent code review: YES.** The branch can be reviewed. The ZIP defects found in this verification are fixed and covered by offline tests.

**B. Safe to merge: NO.** Live Google integration is unverified, and consent is still unapproved.

**C. Safe for controlled external integration testing: NO.** The disposable folders and spreadsheet now exist and the read-only preflight passed, but no live upload or Sheets sync has been run. The disposable spreadsheet still lacks the portal tabs.

**D. Safe for institutional research submissions: NO.** Consent and permission approval are missing, and live storage and synchronization have not been proven.
