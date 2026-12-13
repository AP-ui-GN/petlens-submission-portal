# Google Drive and Sheets setup

Live calls were not made from this branch. The account and spreadsheet already exist and must not be recreated.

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

## What is still unverified

Folder creation, resumable Drive sessions, checksum confirmation against a real file id, and a live sheet update. Those wait for an explicit approval to use the credentials.
