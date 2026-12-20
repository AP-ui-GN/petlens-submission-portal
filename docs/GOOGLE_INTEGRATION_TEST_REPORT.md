# Google integration test report

Prepared: 17 Dec 2026, about 8:50 PM America/New_York. Completion pass: 17 Dec 2026, about 9:16 PM America/New_York.

The completion pass is in sections 13 through 16. It does not replace the earlier evidence. Where a later section repeats a case, the later result is the current one.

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

## 13. Drive configuration

The three missing names are still absent from `.env.local` and from the process environment that starts the app. This pass confirmed the existing folders, then set the three ids only inside the test process. They were not written to a file and they are not printed here.

Read-only check on 17 Dec 2026, about 9:16 PM America/New_York:

| Folder | Check | Result |
| --- | --- | --- |
| Configured `GOOGLE_INCOMING_FOLDER_ID` | Name is `01 - Incoming Videos`, one parent | **PASS** |
| That parent | Name is `Petlens Dataset` | **PASS** |
| `02 - Approved Videos` | One parent, and that parent is `Petlens Dataset` | **PASS** |
| `03 - Rejected Videos` | One parent, and that parent is `Petlens Dataset` | **PASS** |
| Account | `assertPetLensAccount` accepted the token | **PASS** |

No folder was created for this check.

Where each variable is read:

| Name | Where |
| --- | --- |
| All four folder ids | `readDriveFolderConfig` in `src/server/storage/drive-folders.ts`. Any blank value makes the function return null |
| Incoming | `findIncomingVideosFolder`, used before a submission folder is created |
| Approved and rejected | `reviewDestinationFolder`, used by `organizeReviewedVideo` |
| Root, again, before a move | `GoogleDriveStorage.move` |
| All eight Google names, including these three | `missingGoogleEnv` in `src/server/env.ts`, which `GET /api/health/ready` returns as names only. The worker logs the same missing names at startup |

How to configure them, without creating folders:

1. In Drive, as `petlens.app@gmail.com`, open the existing `Petlens Dataset` folder. Copy its id into `GOOGLE_DATASET_ROOT_FOLDER_ID`.
2. Open the existing `02 - Approved Videos` inside that folder. Copy its id into `GOOGLE_APPROVED_FOLDER_ID`.
3. Open the existing `03 - Rejected Videos` inside that folder. Copy its id into `GOOGLE_REJECTED_FOLDER_ID`.
4. Leave `GOOGLE_INCOMING_FOLDER_ID` as the existing `01 - Incoming Videos` id.
5. Put all four in the web process and the worker process. For this repository that is gitignored `.env.local` for local `next` and `npm run worker`, or the host secret store for a deployment. Do not prefix them with `NEXT_PUBLIC_`.
6. Restart both processes. `GET /api/health/ready` lists any name that is still empty. It does not accept a folder found by name.

The application then calls Drive `files.get` and requires each of incoming, approved, and rejected to be an untrashed folder with exactly one parent chain that reaches the configured root. A wrong id fails closed.

## 14. Sheets schema and test workbook

No test spreadsheet id exists. Every Sheets URL is built from `GOOGLE_SHEET_ID`. The configured id is the operational workbook `Data - PETLENS FORM`. This pass did not write to it. The guarded fetch counted 0 sheet writes and 0 Drive deletes.

| Tab | What the code does | Live workbook |
| --- | --- | --- |
| `SUBMISSIONS` | Created if missing. Upsert by column A. A second sync updates that row | Present. Header matches |
| `OWNER DATA` | Updated only when the tab exists and the header matches. Missing tab is skipped. Rows replaced by submission id. Foreign ids kept | Present. Header matches |
| `DOG DATA` | Same rule | Present. Header matches |
| `CONSENT` | Same rule | Present. Header matches |
| `VIDEO INVENTORY` | Created if missing. Portal rows replaced. Foreign ids kept | Present. Header matches the code |
| `DOCUMENT INVENTORY` | Same | Present. Header matches the code |
| `DOG INVENTORY` | Same | Present. Header matches the code |
| `DOG ENTRIES` | Same | Present. Header matches the code |
| `ARCHIVE INVENTORY` | Same | Present. Header matches the code |
| `BATCH SUBMISSIONS` | Created when missing, then held to its header | **Absent.** Not created |
| `RESPONSES` | Never read and never written | Present. 22 form columns. Not a portal tab |

Required headers from the implementation:

| Tab | Columns |
| --- | --- |
| `SUBMISSIONS` | `ID`, `name`, `email`, `organization`, `field`, `details`, `date`, `video count`, `document count`, `Drive references`, `status`, `notes` |
| `OWNER DATA` | `Owner ID`, `Full Name`, `Email`, `Submission Date` |
| `DOG DATA` | `Dog ID`, `Owner ID`, `Dog Name`, `Breed`, `Age`, `Weight`, `Reported Health Concerns`, `Previous Injuries or Surgeries`, `Video ID`, `Video Link` |
| `CONSENT` | `Submission ID`, `Owner ID`, `Dog ID`, `Video ID`, `Submission Authorization`, `Research Permission`, `AI Development Permission`, `AI Training Permission`, `Testing Permission`, `Publication Permission`, `Consent Date` |
| `VIDEO INVENTORY` | `Video ID`, `Submission ID`, `Original filename`, `Review`, `Drive file id`, `Drive link`, `SHA-256` |
| `DOCUMENT INVENTORY` | `Document ID`, `Submission ID`, `Original filename`, `Drive file id`, `Drive link`, `SHA-256` |
| `DOG INVENTORY` | `Dog ID`, `Status`, `Confirmed breed`, `Entry count` |
| `DOG ENTRIES` | `Dog ID`, `Submission ID`, `Label`, `Claimed Dog ID` |
| `ARCHIVE INVENTORY` | `Archive row`, `Submission ID`, `Status`, `Original filename`, `Drive file id`, `Drive link`, `SHA-256` |
| `BATCH SUBMISSIONS` | `Submission ID`, `Organization`, `Total files`, `Successful uploads`, `Failed uploads`, `Pending uploads`, `Batch completion status` |

Mappings that are not a full copy of the form or the database:

- `RESPONSES` is not implemented. Research text is stored on the submission and would be written to `SUBMISSIONS` columns `field`, `details`, and `notes`. It is not written to `RESPONSES`.
- `DOG DATA` always writes empty `Reported Health Concerns`, `Previous Injuries or Surgeries`, and `Video Link`. `Video ID` is the first video on that dog entry.
- `CONSENT` writes `accepted` in `Submission Authorization` and copies `submissions.default_usage_permission_status` into all five permission columns. It does not store the consent wording and it does not read the form's separate permission answers.
- The worker's `SUBMISSIONS` upsert puts the folder id in `Drive references` and does not list individual file ids. Those ids are on the inventory tabs.
- `OWNER DATA` uses the submission public id in `Owner ID`. There is no separate owner id.

Sheets synchronization against a live spreadsheet remains **BLOCKED**. There is no dedicated test workbook id.

Test workbook procedure. Do not use `Data - PETLENS FORM`.

1. Signed in as `petlens.app@gmail.com`, create a new spreadsheet. Do not replace or clear the operational file.
2. Add `OWNER DATA`, `DOG DATA`, and `CONSENT` with the headers above if those tabs should be updated. A missing tab is skipped. A different header stops the sync.
3. `SUBMISSIONS`, the five inventory tabs, and `BATCH SUBMISSIONS` may be omitted. The sync creates a missing one and then writes the header above.
4. Do not add the operational `RESPONSES` tab to this file. The portal will not write it, and it must not be the live form export.
5. Put that new spreadsheet id in `GOOGLE_SHEET_ID` for the test process only. Leave the operational id on the production host.
6. Run the worker only in that test process. Confirm the sheet title is not `Data - PETLENS FORM` before the first sync.

Until step 5 is done, creating rows, updating rows, duplicate-sync checks, API-failure retry, and worker restart of `sheets.sync` stay **NOT TESTED**.

## 15. Completion Drive tests

Synthetic submission `PL-2026-8802` was created under the existing `01 - Incoming Videos` after the parent check above. `PL-2026-0001`, `PL-2026-8800`, and `PL-2026-8801` were not selected. Nothing was deleted.

| Case | Result |
| --- | --- |
| Interrupted upload of `retry.mp4` | **PASS.** The first upload PUT was forced to fail. The application stored one file, `VID-000001__retry.mp4`, 16 bytes. `review_status` is `incoming` |
| Approve `approve-me.mp4` and run the worker | **PASS.** `review_status` is `approved`, `organization_status` is `organized`. The Drive file id in PostgreSQL did not change. The file's parents are now `02 - Approved Videos` then `Petlens Dataset` |
| Reject `reject-me.mp4` and run the worker | **PASS.** `review_status` is `rejected`, `organization_status` is `organized`. The Drive file id did not change. The file's parents are now `03 - Rejected Videos` then `Petlens Dataset` |
| Worker jobs | **PASS** for this batch. Two `drive.organize` jobs succeeded. Three `video.probe` jobs failed because the bytes are not a real video, and those jobs were queued again with a delay. No `sheets.sync` job was created |
| 256 MiB synthetic `large.mp4` (268,435,456 bytes) | **PASS.** Drive size and PostgreSQL `size_bytes` are both 268435456. SHA-256 is stored. The upload took about 24 seconds. The file remains under `PL-2026-8802` |
| Sheets writes during these calls | **PASS** that none were sent |
| 1 GiB upload, an institutional batch, and a browser admin session | **NOT TESTED** |
| Killing the worker process and starting it again | **NOT TESTED.** One `workerOnce` pass was run. Stuck-job recovery was not given a crashed `running` row in this pass |
| Legal consent | **BLOCKED.** The rows use placeholder consent because `PETLENS_ENV` is not `production`. They are not approved legal consent |

`PL-2026-8800` and `PL-2026-8801` are still in incoming. `PL-2026-8802` is still in incoming and now holds `retry.mp4` and `large.mp4`. `VID-000002__approve-me.mp4` is in `02 - Approved Videos`. `VID-000003__reject-me.mp4` is in `03 - Rejected Videos`. Cleanup was not authorized and was not done.

## 16. Implementation changes in this pass

None. The ownership guard from the earlier commit on this branch is unchanged.

## 17. Research-data audit

Prepared: 17 Dec 2026, about 9:25 PM America/New_York, on `cursor/research-data-architecture-e680` at the then-current pull request #10 head `402c435`. Pull request #10 was still open. `main` was still `56aab9a`. One `verify` check on that head was still running. Browser and docker on that head had passed. Pull request #8 was open, conflicting, and was not merged.

Those sentences describe 9:25 PM. Later the same evening, pull request #10 was merged. Current `main` is `c0cdba8a2aacaebe27e18c562876fa5461e00638`. Pull request #8 is still open and conflicting. The test results below are unchanged.

No new Google call was made in this audit. No code change. The documents are `docs/PETLENS_DATA_REQUIREMENTS.md`, `docs/PETLENS_DATA_ARCHITECTURE.md`, `docs/GOOGLE_SHEETS_DATA_MAPPING.md`, and `docs/PETLENS_OPERATIONS_GUIDE.md`.

| Requirement | Result |
| --- | --- |
| Unique `PL-…` submission id, many submissions per email and per organization | **PASS** in the schema and create path. Not re-tested live |
| Persistent `DOG-…` id and per-submission entries that are not overwritten | **PASS** in the schema. A new entry still inserts a new dog. A claimed id stays pending until an administrator confirms it |
| Unique `VID-…` id, filename is not the identity, many recordings per dog | **PASS** in the schema and in the earlier live duplicate-name test |
| Gait, surface, camera angle, slow motion, and recording date with `unknown` distinct from `not_provided` | **PASS** in PostgreSQL. Not columns on `VIDEO INVENTORY` |
| Technical metadata without replacing the file | **PASS** in `video_technical_metadata`. Live probe of synthetic bytes failed closed. Section 15 |
| Documents separate from videos, archives separate from extracted files | **PASS** in the schema and in the earlier zip test |
| Health, injuries, sex, organization type | **BLOCKED** as collection. No columns. Sheet health and injury cells are written blank on purpose |
| `RESPONSES` | **PASS** as a decision not to write it. The 22 form columns are not stored as answers. Stored research text is on the submission |
| Five consent columns | **PASS** as a guard, not as five decisions. The writer leaves them blank and puts the consent version label in `Submission Authorization`. A workbook test checks the placeholder label. No approved permission codes exist |
| `BATCH SUBMISSIONS` | **PASS** as a per-submission upload count, not a multi-submission batch. There is no batch table. The operational tab is absent and was not created |
| Admin Retry job button and `requeueFailedJob` | **PASS** as code on current `main`. The submission page posts a failed job, including `sheets.sync`, to `/api/admin/jobs`. Not exercised in a browser session, and not a live Sheets recovery |
| Live sheet create, update, and retry recovery | **BLOCKED.** No test spreadsheet id. The operational workbook was not written. The retry button does not prove a Sheets write succeeded |
| Folder ids saved in the host environment | **BLOCKED.** Verified in a test process only. `.env.local` still lacks the three names |
| Drive ownership guard | **PASS.** Mocked tests on the earlier commit. Not repeated live |
| Full automated suite, typecheck, and ESLint | **PASS** on this documentation commit. `npm test` passed 104 tests. `npx tsc --noEmit` and ESLint passed. No application code changed, so this is not a new live Google result |

## 10. Tests that could not be executed

| Test | Why |
| --- | --- |
| Any write to Google Sheets, including `BATCH SUBMISSIONS` | The only spreadsheet id on hand is `Data - PETLENS FORM`. Section 14 |
| Delete or trash the synthetic folders | Not authorized. `PL-2026-8800`, `PL-2026-8801`, and `PL-2026-8802` remain, and two synthetic files now sit in `02` and `03` |
| 1 GiB upload and an institutional batch | Not run. A 256 MiB file was uploaded. Section 15 |
| Killing the worker and starting it again | Not run. One worker pass was run. Section 15 |
| Browser admin session | Not run |

## 11. Remaining blockers

1. Put `GOOGLE_DATASET_ROOT_FOLDER_ID`, `GOOGLE_APPROVED_FOLDER_ID`, and `GOOGLE_REJECTED_FOLDER_ID` in the web process and the worker, using the existing folders named in section 13. They were verified and used in this test process only. They are not saved in `.env.local`. Until the host has them, a freshly started app refuses every upload and every move.
2. Supply a spreadsheet id that is not `Data - PETLENS FORM`, using the procedure in section 14, before any sync test.
3. Approved consent wording and official permission codes are still not installed. Placeholder consent is not production consent. The synthetic reviews in section 15 are not legal approvals.
4. Synthetic files remain: `PL-2026-8800` and `PL-2026-8801` in incoming; `PL-2026-8802` in incoming with `retry.mp4` and `large.mp4`; `VID-000002__approve-me.mp4` in `02 - Approved Videos`; `VID-000003__reject-me.mp4` in `03 - Rejected Videos`. Cleanup was not done.
5. Pull request #8 is still open, conflicting, and must not be merged. Pull request #10 is merged. Current `main` is `c0cdba8a2aacaebe27e18c562876fa5461e00638`. During the Drive test in sections 1 through 16, pull request #10 had not been merged and `main` was `56aab9a`.

## 18. Synchronization correction

This section is a code change, not a live Google result. Finalize sets the submission to `finalized` and enqueues `sheets.sync` in one transaction. A review saves the decision, bumps the desired sync version, and enqueues the same job in one transaction. The mirror writes only finalized submissions, drops a soft-deleted portal video or document even when it is the last row, and keeps a foreign row such as `FORM-VIDEO`. Five permission answers are stored separately and default to `not_provided`. No spreadsheet was written in this pass. Live create, update, retry, and recovery remain blocked until a spreadsheet other than `Data - PETLENS FORM` is configured.

## 12. Verdict

**GOOGLE SHEETS INTEGRATION INCOMPLETE**

Drive checks on the parent branch still stand. This requirements pass did not call Google. The consent writer no longer copies one status into five permission columns. Health, injury, and the legacy form's separate permission answers are not in PostgreSQL and were not invented. `RESPONSES` stays unwritten. `VIDEO INVENTORY` was not widened, because that would break the operational header. Live sheet create, update, and retry were not run. There is still no test spreadsheet. Production consent is not installed. The decision register and the implementation plan list what PetLens must choose before more sheet columns are added. This is not a production-readiness verdict.
