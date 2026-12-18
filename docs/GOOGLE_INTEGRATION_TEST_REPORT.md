# Google integration test report

Prepared: 17 Dec 2026, about 8:50 PM America/New_York.

## 1. Starting point

| Item | Value |
| --- | --- |
| Remote `main` | `56aab9a769f3881c27f68290c89905ba7d44aaa0` |
| Working tree before this work | Clean, and that commit was `HEAD` |
| Branch for this phase | `cursor/controlled-google-integration-e680` |
| Pull request #8 | Still open at `a4e3b76`. It was not merged |

`main` is the merge of pull request #9. This phase did not merge anything into `main`.

## 2. Google authentication

**PASS.** A read-only token exchange authenticated as the account the code requires, `petlens.app@gmail.com`. No token, client secret, or refresh token was printed.

The process environment and `.env.local` contained nonempty values for `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN`, `GOOGLE_SHEET_ID`, and `GOOGLE_INCOMING_FOLDER_ID`. They did not contain `GOOGLE_DATASET_ROOT_FOLDER_ID`, `GOOGLE_APPROVED_FOLDER_ID`, or `GOOGLE_REJECTED_FOLDER_ID`. Those three names are required before the application will upload or move a file. For this run they were supplied only inside the test process, from a read-only lookup of the configured incoming folder's parent and that parent's children. They were not written into a file and they are not in this report.

## 3. Drive integration

**PASS** for the checks below. The configured incoming folder is the existing `01 - Incoming Videos`. Its only parent is the existing `Petlens Dataset`. That dataset's direct child folders are:

- `01 - Incoming Videos`
- `02 - Approved Videos`
- `03 - Rejected Videos`
- `04 - Dataset Information`
- `05 - Consent Records`
- `06 - Research & Documentation`
- `07 - Testing Videos`

`Petlens Dataset` itself sits under `Data Operations (Abhi)`, which sits under `Petlens Main`. No replacement root and no second `01 - Incoming Videos` folder were created.

A live call that pointed the incoming folder at the parent of `Petlens Dataset` was rejected with "The Drive folder is outside the configured root. Nothing was saved." That call did not create a folder.

Two synthetic submission folders were then created inside the existing `01 - Incoming Videos`:

- `PL-2026-8800`
- `PL-2026-8801`

`PL-2026-0001` was already present as a sibling folder. It was not opened, uploaded into, moved, or deleted. Every new file's parent chain was `file → Videos or Documents or Dataset → its own PL id → 01 - Incoming Videos → Petlens Dataset`. None of the new files listed `PL-2026-0001` or the other test submission as an ancestor.

Files stored for `PL-2026-8800`:

| Original name | Stored name | Where | Drive size | PostgreSQL size |
| --- | --- | --- | --- | --- |
| `walk.mp4` | `VID-000001__walk.mp4` | `Videos` | 17 | 17 |
| `walk.mp4` | `VID-000002__walk.mp4` | `Videos` | 27 | 27 |
| `wide.mp4` | `VID-000003__wide.mp4` | `Videos` | 524352 | 524352 |
| `notes.txt` | `DOC-000001__notes.txt` | `Documents` | 49 | 49 |
| `pack.zip` | `ARC-1__pack.zip` | `Dataset` | 131 | 131 |
| `clip.mp4` (from the zip) | `VID-000004__clip.mp4` | `Videos` | 15 | 15 |

`PL-2026-8801` has one file, `VID-000005__walk.mp4`, under its own `Videos` folder. Drive reported the files as not trashed.

These two folders are synthetic and are still in the live incoming folder. This run did not delete them.

Approval and rejection moves were **NOT TESTED** live. Moving a file into the existing `02 - Approved Videos` or `03 - Rejected Videos` would place a synthetic file in the production dataset. The guarded fetch used for the upload test blocked Drive `PATCH` and `DELETE`. No parent change was sent.

## 4. Sheets integration

The only configured spreadsheet is titled `Data - PETLENS FORM`. That is the operational workbook. No separate test spreadsheet id was available, so this run did not create, clear, or edit any tab. Sheet write requests were blocked in the test fetch wrapper. The wrapper counted **0** sheet writes.

Read-only header check:

| Tab | Result |
| --- | --- |
| `SUBMISSIONS` | **PASS.** Present. Header matches the 12 portal columns |
| `OWNER DATA` | **PASS.** Present. Header matches `Owner ID`, `Full Name`, `Email`, `Submission Date` |
| `DOG DATA` | **PASS.** Present. Header matches the 10 observed columns |
| `CONSENT` | **PASS.** Present. Header matches the 11 observed columns |
| `VIDEO INVENTORY` | **PASS** as a read. Header is `Video ID`, `Submission ID`, `Original filename`, `Review`, `Drive file id`, `Drive link`, `SHA-256`, which is what the mirror would write |
| `DOCUMENT INVENTORY` | **PASS** as a read. Header is `Document ID`, `Submission ID`, `Original filename`, `Drive file id`, `Drive link`, `SHA-256` |
| `DOG INVENTORY` | Present. Cell values were not compared |
| `DOG ENTRIES` | Present. Cell values were not compared |
| `ARCHIVE INVENTORY` | Present. Cell values were not compared |
| `RESPONSES` | **PASS** that it was not written. It has 22 header columns. The portal has no writer for this tab |
| `BATCH SUBMISSIONS` | **BLOCKED.** The tab is absent. A sync would create it on this operational workbook. That was not done |

Live synchronization, idempotent upsert, rate-limit retry, and failed-sync recovery against Google Sheets were **NOT TESTED**. Doing them would write `Data - PETLENS FORM`.

## 5. Upload and retry results

| Case | Result |
| --- | --- |
| Google auth and the existing folder ids | **PASS** |
| New submission folder only under the existing incoming folder | **PASS** |
| Two different `walk.mp4` payloads in one submission | **PASS.** Two stored names, sizes 17 and 27, SHA-256 matched the bytes that were sent |
| Retry of the same client file key and the same bytes | **PASS.** The submission still has two `walk.mp4` rows, not three |
| Multi-chunk upload (`wide.mp4`, 524352 bytes, larger than the 256 KiB Drive chunk) | **PASS.** Drive size matched PostgreSQL |
| Text document | **PASS** |
| ZIP with one video | **PASS.** The archive is in `Dataset`. The extracted `clip.mp4` is in `Videos` and its SHA-256 matches `zip-video-bytes` |
| Second organization, same original filename | **PASS.** Stored only under `PL-2026-8801` |
| Repeated create with the same idempotency key | **PASS.** No third submission row |
| Upload token that does not match, and an empty token | **PASS.** Both were rejected |
| A file of hundreds of megabytes, or a 1 GiB file | **NOT TESTED.** The multi-chunk file above is the largest live upload |
| An upload interrupted on purpose and then resumed against live Drive | **NOT TESTED.** A dropped session would leave a partial file in the live incoming folder. The mocked resume test already covers the client |

## 6. Folder isolation and security

| Case | Result |
| --- | --- |
| Incoming folder outside the configured root | **PASS** live. Rejected before any create |
| New files stay in their own submission folder | **PASS** live, for both `PL-2026-8800` and `PL-2026-8801` |
| `PL-2026-0001` | **PASS** that this run did not use it. The folder is still a direct child of incoming |
| Adopting a Drive folder the local submission does not already own | **FAIL** in the code that was on `main`, fixed on this branch. `prepareDriveTree` now refuses when a folder with the public id already exists and this submission's root container is not that folder. A mocked regression test covers the refusal and a normal create. The live run chose unused ids (`8800` and `8801`) so it did not depend on the old behavior |
| Credentials in git, logs, or PostgreSQL | **PASS** for this run. No secret was committed or printed. Tokens were not stored in PostgreSQL |
| Production consent and permission catalog | **BLOCKED.** `PETLENS_ENV` was not set to `production`. The local test database still has the placeholder consent version. No consent or permission row was inserted. Institutional create stays closed until PetLens supplies approved wording and official permission codes |

## 7. PostgreSQL consistency

**PASS** for the synthetic rows in local `petlens_test` only. That database is not the database that holds the original `PL-2026-0001` research row.

Each stored object has a Drive provider id that does not start with `local-`, a SHA-256, and a `size_bytes` equal to the size Drive reported. Container rows point at `PL-…`, `PL-…/Videos`, `PL-…/Documents`, and `PL-…/Dataset` for each test submission. The known plaintext payloads hash to the stored SHA-256 values. The archive object's size matches Drive; its zip bytes were not hashed a second time outside the application.

No sheet-sync job was inserted, because the submission was not finalized. Five `video.probe` jobs were inserted and were not run.

## 8. Worker and synchronization

| Case | Result |
| --- | --- |
| Worker execution against these live files | **NOT TESTED.** The probe jobs were left queued so this run would not download the files again |
| Sheets sync worker | **BLOCKED.** The configured spreadsheet is the operational workbook. No test copy was supplied |
| Drive organize worker | **NOT TESTED** live. No review decision was recorded, and no file was moved |
| Admin sync status for this live submission | **NOT TESTED.** The submissions were not finalized, so there is no sheet-sync error or success to show |

## 9. Bugs discovered and fixes

The live dataset already contains `PL-2026-0001`. A new database starts its yearly counter at 1 and would mint that same public id. Before this change, `prepareDriveTree` treated an existing Drive folder with that name as the submission folder and would have uploaded into it.

`prepareDriveTree` now refuses that adoption unless the submission already has a root `storage_containers` row for that same Drive folder. A later call for a folder this submission created is still accepted. Covered by `tests/drive/ownership.test.ts`. `npm test` then passed 104 tests and 0 failures. `npx tsc --noEmit` and ESLint on the changed files passed.

No other live failure was found in the upload path that was exercised.

## 10. Tests that could not be executed

| Test | Why |
| --- | --- |
| Any write to Google Sheets | The only spreadsheet id on hand is `Data - PETLENS FORM` |
| Creating `BATCH SUBMISSIONS` | That would add a tab to the operational workbook |
| Move into `02 - Approved Videos` or `03 - Rejected Videos` | That would put a synthetic file in the production dataset |
| Delete or trash the synthetic folders | This phase does not delete files in the live dataset. `PL-2026-8800` and `PL-2026-8801` are still under `01 - Incoming Videos` |
| Hundreds-of-megabyte or 1 GiB upload | Not sent into the live incoming folder |
| Interrupted live upload | Would leave a partial session in the live folder |
| Worker probe, restart, and retry on the live files | Jobs were queued only |
| Institutional batch of hundreds of files | Not run against live Drive |
| Browser admin session against this live submission | Not run |

## 11. Remaining blockers

1. Put `GOOGLE_DATASET_ROOT_FOLDER_ID`, `GOOGLE_APPROVED_FOLDER_ID`, and `GOOGLE_REJECTED_FOLDER_ID` in the host environment, using the existing `Petlens Dataset`, `02 - Approved Videos`, and `03 - Rejected Videos` folders. Do not create new ones. Until those names are set, the application refuses every upload and every move.
2. Supply a spreadsheet id that is not `Data - PETLENS FORM` before any sync test. The operational workbook's headers for the portal tabs already match the code, and `BATCH SUBMISSIONS` is missing there.
3. Approved consent wording and official permission codes are still not installed. Placeholder consent is not production consent.
4. Remove the synthetic folders `PL-2026-8800` and `PL-2026-8801` from `01 - Incoming Videos` when PetLens wants them gone. This run left them in place.
5. Pull request #8 is still open and must not be merged. It would conflict with the readiness note already on `main`.

## 12. Verdict

**GOOGLE INTEGRATION PARTIALLY VERIFIED**

Authentication, the existing Drive hierarchy, synthetic upload, duplicate filenames, a multi-chunk file, a zip extraction, and submission-folder isolation were verified against the live PetLens Drive. Sheets synchronization was not run, because the configured spreadsheet is the operational workbook and no authorized test copy was available. Production consent, approval moves, worker execution, and large institutional uploads remain untested or blocked.
