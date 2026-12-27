# Phase 3 implementation plan

Prepared: 17 Dec 2026, about 9:40 PM America/New_York.

No item in sections 2 through 6 is authorized by this document. Pull requests #8, #10, and #11 stay unmerged.

## 1. Safe to keep or to do now

| Item | State |
| --- | --- |
| Submission, dog-entry, video, document, and archive model | Keep. Do not recreate |
| `field_status` so unknown is not a negative answer | Keep |
| Drive folder ids, parent checks, and the rule that a submission does not adopt an existing folder it does not own | Keep |
| Sheet upsert by public id, foreign rows kept, header mismatch stops the tab | Keep |
| `RESPONSES` is not written | Keep |
| Five consent columns are blank. `Submission Authorization` is the consent version label | Done in this branch. A workbook test checks a placeholder submission |
| Health and injury sheet cells stay blank | Keep until a column exists |
| Do not widen `VIDEO INVENTORY` on the operational workbook | Keep |

## 2. Needs a research-requirements decision

| Item | Do not do until PetLens chooses |
| --- | --- |
| Health and injury fields | Where they live: recording, submission observation, or stable dog profile |
| Sex, organization type, gait direction, limb visibility, gait quality | Whether they are collected at all |
| Document linked to a dog | Whether `documents` should reference a dog entry |
| `OWNER DATA` as one row per person | The current sheet is one row per submission |
| Replacing example surface, camera, gait, and document codes | The seeds are examples |
| Immediate dog match versus pending admin confirmation | The code waits for confirmation |

## 3. Needs consent wording and permission codes

| Item | Do not do until PetLens supplies the text and codes |
| --- | --- |
| Insert a production consent version | The placeholder blocks production create |
| Insert permission codes | Example files are rejected |
| Fill the five consent permission columns | They stay blank so one status is not five grants |
| Call a synthetic submission legally consented | Version label `placeholder-not-for-production` is not approval |

## 4. Needs a dedicated spreadsheet

Create a new spreadsheet as `petlens.app@gmail.com`. Do not use `Data - PETLENS FORM`.

Then, and only then:

- Sync `SUBMISSIONS`, owner, dog, dog inventory, dog entries, video inventory, document inventory, and archive inventory.
- Create `BATCH SUBMISSIONS` only as the per-submission upload count the writer already implements, and label it that way.
- Prove an update and a second sync do not add a second row for the same id.
- Prove a header mismatch does not clear the tab.
- Prove a Sheets failure leaves the PostgreSQL submission finalized.

Do not add gait, duration, or dog id to `VIDEO INVENTORY` on that test of the current writer. Those columns are a later workbook, specified below, after PetLens accepts the wider header.

Proposed portal `VIDEO INVENTORY`, one row per `VID-…`, all sourced from PostgreSQL, blanks when status is not `provided` or the probe has not succeeded:

`Video ID`, `Submission ID`, `Dog ID`, `Original filename`, `Stored filename`, `Drive file id`, `Drive link`, `File size`, `Duration ms`, `Width`, `Height`, `Frames per second`, `Recording date`, `Breed`, `Age months`, `Weight kg`, `Gait`, `Surface`, `Camera angle`, `Slow motion`, `Review`, `File organization`.

`Gait`, `Surface`, `Camera angle`, `Slow motion`, `Recording date`, `Breed`, `Age months`, and `Weight kg` are researcher-entered or explicitly unknown. Duration, width, height, and frames per second are ffprobe output. Review and file organization are admin and worker states. There is no gait direction column because it is not collected. The application does not classify gait from the file.

`DOG DATA` stays one row per dog entry. It does not list every video. `VIDEO INVENTORY` lists every recording.

## 5. Needs permanent Google configuration

Set these on the web process and the worker, in `.env.local` locally or the host secret store. Not `NEXT_PUBLIC_`.

- `GOOGLE_DATASET_ROOT_FOLDER_ID` = existing `Petlens Dataset`
- `GOOGLE_INCOMING_FOLDER_ID` = existing `01 - Incoming Videos`
- `GOOGLE_APPROVED_FOLDER_ID` = existing `02 - Approved Videos`
- `GOOGLE_REJECTED_FOLDER_ID` = existing `03 - Rejected Videos`
- `GOOGLE_SHEET_ID` = the test spreadsheet for a test process, and `Data - PETLENS FORM` only for a production process after the test sync has passed

They are not saved in `.env.local` today. The three folder ids were verified by name and parent in the earlier read-only check and were not written down here.

## 6. Needs live tests after those exist

Not done. Do not treat the mocked sheet tests or the Drive tests as this list.

- Create, update, and repeat-sync each implemented tab on the test spreadsheet.
- Compare the cells with PostgreSQL.
- Retry after a Sheets 429 or 500.
- Restart the worker and confirm the job is still queued.
- Confirm a failed sync does not delete the submission or the Drive file.
- Do not run that worker against `Data - PETLENS FORM`.
- Do not delete `PL-2026-8800`, `PL-2026-8801`, `PL-2026-8802`, or the synthetic files in `02` and `03`.
