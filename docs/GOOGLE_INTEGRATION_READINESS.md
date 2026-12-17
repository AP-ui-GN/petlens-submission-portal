# Google integration readiness

Prepared: 17 Dec 2026, 12:35 AM America/New_York.

Repository baseline: `main` at `ff935cd29b10411270d4fef8522df2e4f57808ca`. This note describes the isolation implemented after that commit. No Google call was made. No Drive file was uploaded, moved, or deleted. No spreadsheet cell was written. `PL-2026-0001` was not read or changed. The eight-row `container_id` backfill was not applied. No consent or permission row was inserted. Nothing was deployed. Institutional submissions stay off.

Pull request #8 (`cursor/google-integration-readiness-e680`, commit `a4e3b76`) is a separate, unmerged note that describes the code before this isolation. Do not treat it as the current behavior. This file replaces that note. Merging #8 after this change will conflict on this path and should keep this version.

## Verdict

**READY FOR CONTROLLED GOOGLE INTEGRATION TESTING**

The folder and spreadsheet isolation below is implemented, and the automated tests passed. A later controlled test still needs the owner to put disposable resource ids in a separate process and to authorize that live run. This phase does not authorize a live Google call.

## What changed

Drive folders are resolved only from the active process environment. The code in `src/server/storage/drive-folders.ts` does not search for `Petlens Dataset` by name, and it does not accept `GOOGLE_INCOMING_FOLDER_ID` until that folder's parent chain reaches the configured root.

`GoogleDriveStorage.move` checks the destination again before it changes parents. Approval and rejection use `GOOGLE_APPROVED_FOLDER_ID` and `GOOGLE_REJECTED_FOLDER_ID`. Both must sit under the same `GOOGLE_DATASET_ROOT_FOLDER_ID`. A failed check leaves the file where it is and sets `organization_status` to `failed`. The review decision is unchanged. Those three folders are never created.

Sheets use `GOOGLE_SHEET_ID` from the same process. There is no hardcoded spreadsheet id and no second id to fall back to. A blank id means Google is not connected.

`scripts/live-google-check.ts` reads the configured spreadsheet and checks the three child folders against the configured root. It no longer queries Drive for a folder named `Petlens Dataset`. Do not run it until a later phase authorizes a live read, and run it only in the process whose ids are the ones you intend to read.

## Environment variables

Set every name in the process that will talk to Google. `/api/health/ready` lists any of these that are empty. It does not print values.

| Name | Purpose |
| --- | --- |
| `GOOGLE_OAUTH_CLIENT_ID` | OAuth client for `petlens.app@gmail.com` |
| `GOOGLE_OAUTH_CLIENT_SECRET` | Matching client secret. Not a password |
| `GOOGLE_OAUTH_REFRESH_TOKEN` | Refresh token for that account |
| `GOOGLE_SHEET_ID` | The only spreadsheet this process may sync |
| `GOOGLE_DATASET_ROOT_FOLDER_ID` | Dataset root for this process. Child folders must sit under this id |
| `GOOGLE_INCOMING_FOLDER_ID` | Incoming folder under that root. New submission folders are created here |
| `GOOGLE_APPROVED_FOLDER_ID` | Approved destination under that same root |
| `GOOGLE_REJECTED_FOLDER_ID` | Rejected destination under that same root |

Production and a disposable test use the same names with different values, in different processes. The production host keeps the existing Petlens Dataset root, its existing `01`, `02`, and `03` folders, and the operational workbook. The test process gets a new root that is not inside that dataset, three new children of that root, and a new spreadsheet. An empty test value does not borrow a production value and does not search by name.

`.env.local` on a workstation is not disposable test configuration. Do not point a test at whatever ids are already in that file.

Browser tests blank these Google names in `playwright.config.ts` so `next start` does not pick up `.env.local`.

## How a folder is verified

Before a submission folder is created, and again before a file is moved, the server calls Drive `files.get` with `fields=id,mimeType,trashed,parents`.

1. The configured root must be an untrashed folder.
2. The incoming, approved, or rejected id must be an untrashed folder, and it must not be the root itself.
3. That folder must have exactly one parent. A folder with two parents is rejected, including one that is also under another tree.
4. The walk follows that single parent for at most eight steps. It succeeds only when a parent is the configured root.
5. A missing file, a trashed file, a non-folder, a mismatched id, a cycle, or a parent outside the root fails closed. Nothing is created and nothing is moved.

The server does not create the root or the three destination folders. It creates a submission folder only after the incoming folder has passed this check, and that new folder's parent is the verified incoming id.

## Approval and rejection

`organizeReviewedVideo` in `src/server/services/organize.ts` chooses `GOOGLE_APPROVED_FOLDER_ID` or `GOOGLE_REJECTED_FOLDER_ID` from the review decision. It verifies that id under `GOOGLE_DATASET_ROOT_FOLDER_ID`, then `GoogleDriveStorage.move` verifies the destination again and patches `addParents` / `removeParents` on the existing file id. The file keeps its id.

If either check fails, the patch is not sent, `organization_status` becomes `failed`, and `review_status` stays approved or rejected.

## Spreadsheet behavior

`readGoogleConfig` returns null unless the client id, secret, refresh token, and `GOOGLE_SHEET_ID` are all non-empty. Every Sheets URL is built from that one id.

| Tab | Behavior |
| --- | --- |
| `SUBMISSIONS` | Upsert by the public id in column A. A second sync updates that row. It does not append a second row for the same id |
| `VIDEO INVENTORY`, `DOCUMENT INVENTORY`, `DOG INVENTORY`, `DOG ENTRIES`, `ARCHIVE INVENTORY` | Created when missing. Portal rows are replaced. A row whose id is not in PostgreSQL is kept. A different header stops the sync and leaves the tab unchanged |
| `OWNER DATA` | Written only when the tab already exists and its header is exactly `Owner ID`, `Full Name`, `Email`, `Submission Date`. Rows are replaced by submission id. Foreign ids are kept. A missing tab is skipped. A different header stops the sync and leaves the tab unchanged |
| `DOG DATA` | Same rule, with the ten observed headers in `OBSERVED_WORKBOOK_HEADERS` (`Dog ID` through `Video Link`) |
| `CONSENT` | Same rule, with the eleven observed headers (`Submission ID` through `Consent Date`) |
| `BATCH SUBMISSIONS` | Created when missing, then held to its seven-column header. Portal rows are replaced by submission id. Foreign ids are kept |
| `RESPONSES` | Never written and never created. It is the original form export |

`OWNER DATA`, `DOG DATA`, and `CONSENT` are not in the generic writer. `assertManagedTab` refuses those names and `RESPONSES`. Only `syncObservedWorkbook` updates the three observed tabs, and only under the rules above.

## Owner steps for disposable resource ids

Do this in a gitignored env file for a test process. Do not put these ids on the production host, and do not paste them into chat or the repository.

1. In Drive, as `petlens.app@gmail.com`, create a new folder that is not inside `Petlens Dataset`. Its id is `GOOGLE_DATASET_ROOT_FOLDER_ID`.
2. Inside that folder, create three child folders. Their ids are `GOOGLE_INCOMING_FOLDER_ID`, `GOOGLE_APPROVED_FOLDER_ID`, and `GOOGLE_REJECTED_FOLDER_ID`.
3. Create a new spreadsheet. Its id is `GOOGLE_SHEET_ID` for the test process. Do not use the live workbook.
4. Keep the OAuth client, secret, and refresh token for `petlens.app@gmail.com` in that same test env. The scopes remain `https://www.googleapis.com/auth/drive` and `https://www.googleapis.com/auth/spreadsheets`.
5. Start the test process with those eight names set. Leave `PETLENS_ENV` unset or not `production` until disposable consent is installed in a disposable database.
6. When a later phase authorizes a live read, run `npx tsx scripts/live-google-check.ts` in that process. It must report the account email and `incomingInsideRoot`, `approvedInsideRoot`, and `rejectedInsideRoot` as true. A folder outside the disposable root fails the check and moves nothing.

Production uses the same eight names, pointed at the existing dataset root, its existing incoming, approved, and rejected folders, and the operational spreadsheet. Both configurations are valid only when the parent check succeeds. There is no name-based fallback if a production id is wrong.

## Tests

Run on 17 Dec 2026, about 12:35 AM America/New_York, against local `petlens_test`. No OAuth call and no request to Google.

| Check | Result |
| --- | --- |
| `npm test` (`--test-concurrency=1`) | 102 passed, 0 failed |
| `npm run lint` | Passed |
| `npx tsc --noEmit` | Passed |
| `npm run build` | Passed |

`tests/drive/isolation.test.ts` uses mocked Drive `files.get` responses for a disposable hierarchy and a separate production hierarchy. It covers:

- A disposable root and its child folders are accepted, including one nested child.
- An incoming folder outside that root is rejected.
- Approved and rejected folders outside that root are rejected, including a folder with two parents.
- A missing, trashed, or non-folder id fails closed, and the root id cannot be used as the incoming folder.
- No request searches for `Petlens Dataset` by name.
- An explicit empty test env does not use production folder ids that are present on `process.env`.
- A move into an outside folder is refused before the parent patch. A move into the disposable approved folder is allowed.
- `GOOGLE_SHEET_ID` on the active config is the only spreadsheet id used. A blank test id does not pick up a production id.
- `RESPONSES` is not read or written. A mismatched `OWNER DATA` header is refused. `BATCH SUBMISSIONS` is created only on the configured spreadsheet.

## Still blocked

These are outside this phase. The verdict above does not authorize them.

- The live read-only check, a disposable upload, a disposable sheet write, and a disposable file move. The owner must supply the ids and a later phase must authorize the calls.
- Approved consent text and official permission codes. Example files stay rejected.
- The eight-row `container_id` backfill.
- Any change to `PL-2026-0001`.
- Deploying, setting `PETLENS_ENV=production` on a host, or enabling institutional submissions.

Older notes that say the app looks up `Petlens Dataset` by name, or that `GOOGLE_INCOMING_FOLDER_ID` is optional, describe the code before this change. `docs/GOOGLE_SETUP.md` has a banner pointing here. Follow this file and `src/server/storage/drive-folders.ts`.
