# Google Drive and Sheets setup

Superseded. PetLens no longer uses Google Drive, Google Sheets, or Google sign-in at runtime. Current storage setup is in `docs/PETLENS_R2_SETUP.md`.

Live calls were not made from this branch. The account and spreadsheet already exist and must not be recreated.

Folder resolution and the observed workbook tabs have changed since the steps below were written. The app does not look up `Petlens Dataset` by name. It requires `GOOGLE_DATASET_ROOT_FOLDER_ID`, `GOOGLE_INCOMING_FOLDER_ID`, `GOOGLE_APPROVED_FOLDER_ID`, and `GOOGLE_REJECTED_FOLDER_ID`, and it checks that the last three sit under the root. `OWNER DATA`, `DOG DATA`, and `CONSENT` are updated when their headers match, and `BATCH SUBMISSIONS` is created when it is missing. `RESPONSES` is still never written. Follow `docs/GOOGLE_INTEGRATION_READINESS.md` and `src/server/storage/drive-folders.ts` for the current rules.

## Existing resources

- Account: `petlens.app@gmail.com`
- Spreadsheet: `Data - PETLENS FORM`
- Tabs that the application must not write: `OWNER DATA`, `DOG DATA`, `CONSENT`, `RESPONSES`, `BATCH SUBMISSIONS`
- Tabs the mirror may create or replace: `SUBMISSIONS`, `VIDEO INVENTORY`, `DOCUMENT INVENTORY`, `DOG INVENTORY`, `DOG ENTRIES`, `ARCHIVE INVENTORY`
- Drive parents that must already exist: `Petlens Dataset` and, inside it, `01 - Incoming Videos`

The mirror updates a submission row by its public id. It replaces inventory tabs and clears the following rows so a retry does not leave stale inventory. A failed mirror leaves the PostgreSQL submission in place and queues `sheets.sync`.

## Credentials the server needs

Set these on the server only. Do not put them in the browser or in the Python client.

- `GOOGLE_OAUTH_CLIENT_ID`
- `GOOGLE_OAUTH_CLIENT_SECRET`
- `GOOGLE_OAUTH_REFRESH_TOKEN` for `petlens.app@gmail.com`, with Drive and Sheets access
- `GOOGLE_SHEET_ID` for `Data - PETLENS FORM`
- `GOOGLE_INCOMING_FOLDER_ID` optional. When it is empty, the server looks up `01 - Incoming Videos` by name and fails if that folder is missing

`PETLENS_SKIP_DRIVE=1` runs intake without Google. Readiness stays failed until the four values above are set, which is intentional.

## Local testing without publishing

App Secrets are injected into a published app. They are not injected into `next start` or `npm run worker` in this workspace.

1. Copy `.env.local.example` to `.env.local` in the project root. `.env.local` is gitignored.
2. Open [Apps > App Secrets](https://cursor.com/dashboard/apps/security/secrets).
3. Paste each saved value into the matching empty line in `.env.local`.
4. Do not paste those values into chat, and do not commit `.env.local`.

`next start` reads `.env.local` on its own. `npm run worker` reads the same file at startup and does not override variables already set in the process. `/api/health/ready` lists missing names only. `npx tsx scripts/live-google-check.ts` does the same, then makes a read-only Google call when all five names are present.

## What is still unverified

On 15 Dec 2026 a read-only call authenticated as `petlens.app@gmail.com` and found `01 - Incoming Videos` inside `Petlens Dataset`. After approval, one synthetic submission, `PL-2026-0001`, was created under that folder. Eight files were stored: two `walk.mp4` videos with different stored names, the other videos, `protocol.txt`, `readme.txt`, and `trials.zip`. An unsafe ZIP entry was not stored. Every downloaded file matched its PostgreSQL SHA-256 and size. The six reporting tabs were created because they were missing. A second sync left the row counts unchanged. Column A of `OWNER DATA`, `DOG DATA`, `CONSENT`, `RESPONSES`, and the absent `BATCH SUBMISSIONS` tab did not change. The videos stayed `incoming`. Nothing was moved or deleted.

`.env.local` is what this workspace uses for `next start` and `npm run worker`. The app has not been published.

The mirror reads a reporting tab before it writes. If that tab already has a header that does not match the portal header, the sync stops and leaves the tab unchanged. Rows whose id is not in PostgreSQL are kept. Blank trailing rows, or leftover copies of rows just rewritten, are the only cells cleared.

## How to create the OAuth client

Do this in Google Cloud Console while signed in as `petlens.app@gmail.com`. A password is not stored by this repository.

1. Open https://console.cloud.google.com/ and select or create a project used only for PetLens.
2. Enable the Google Drive API and the Google Sheets API.
3. Configure the OAuth consent screen. Add `petlens.app@gmail.com` as a test user if the app is in testing.
4. Create an OAuth client of type Web application. Add the authorized redirect URI `http://127.0.0.1:8765/` for the one-time consent on the operator's computer. Leave the AI-agent option unchecked.
5. The scopes are `https://www.googleapis.com/auth/drive` and `https://www.googleapis.com/auth/spreadsheets`. `drive.file` cannot see the existing `Petlens Dataset` folder, so it is not sufficient. The Sheets scope is what lets the server update reporting tabs. The server still refuses to write `OWNER DATA`, `DOG DATA`, `CONSENT`, `RESPONSES`, and `BATCH SUBMISSIONS`.
6. Run a one-time installed-app flow with those scopes and copy the refresh token into the server environment. Confirm the token's Drive `about` email is `petlens.app@gmail.com` before any upload.
7. Copy the spreadsheet id from the `Data - PETLENS FORM` URL into `GOOGLE_SHEET_ID`.
8. Optional: copy the id of the existing `01 - Incoming Videos` folder into `GOOGLE_INCOMING_FOLDER_ID`.

Put the values in the server environment or the secure secret form. Do not commit them and do not paste them into the repository. After they are available to this workspace, run `npx tsx scripts/live-google-check.ts`. That command is read-only: it checks the account, lists `Petlens Dataset`, and lists spreadsheet tabs.
