# Google integration readiness

Date: 17 Dec 2026, 12:15 AM America/New_York.

Inspected commit: `ff935cd29b10411270d4fef8522df2e4f57808ca` on `main`.

Verdict: **NOT READY** for controlled integration testing.

No Google API call was made. No secret value was read into this report. A gitignored `.env.local` exists and the five Google names are nonempty. Those values were not printed and were not treated as disposable.

## Configuration the code requires

`readGoogleConfig` in `src/server/google/config.ts` returns a config only when all four of these are nonempty:

- `GOOGLE_OAUTH_CLIENT_ID`
- `GOOGLE_OAUTH_CLIENT_SECRET`
- `GOOGLE_OAUTH_REFRESH_TOKEN`
- `GOOGLE_SHEET_ID`

`src/server/google/auth.ts` posts those three OAuth values to `https://oauth2.googleapis.com/token`. `invalid_grant` becomes "Google access has expired. Nothing was saved." Any other token failure becomes "Google did not grant access. Nothing was saved." The access token is not logged by that function.

`assertPetLensAccount` then reads Drive `about` and refuses any email other than `petlens.app@gmail.com`.

`/api/health/ready` also requires `GOOGLE_INCOMING_FOLDER_ID`, `DATABASE_URL`, `DATABASE_MIGRATE_URL`, and `PETLENS_DATA_KEY` when `PETLENS_ENV=production`. It returns the missing names only. It does not check that the refresh token works.

Scopes are not stored in code. The refresh token must have been minted with:

- `https://www.googleapis.com/auth/drive`
- `https://www.googleapis.com/auth/spreadsheets`

`drive.file` cannot see the existing `Petlens Dataset` folder. The Drive API and the Sheets API must be enabled on the Cloud project. A Testing-mode consent screen expires refresh tokens after seven days.

Nothing in the repository hardcodes a client secret, refresh token, sheet id, or folder id. `.env.example` and `.env.local.example` are empty. `.env.local` is gitignored and excluded by `.dockerignore`.

`PETLENS_SKIP_DRIVE=1` is ignored when `PETLENS_ENV=production`. A missing Google config does not invent a token.

## Drive folders

`src/server/storage/adapters/google-drive.ts` looks up `Petlens Dataset` by name and then `01 - Incoming Videos` as its child. If either is missing, upload throws and does not create a replacement root.

If `GOOGLE_INCOMING_FOLDER_ID` is set, `findIncomingVideosFolder` returns that id and does not check that the folder exists, that it is a child of `Petlens Dataset`, or that it is not the live incoming folder. Submission folders are created only under that id.

`02 - Approved Videos` and `03 - Rejected Videos` are found by `findDatasetChildFolder`, which always searches under the folder named `Petlens Dataset`. The move does not create them. If they are missing, `organization_status` stays `failed` and the review decision remains.

`04 - Dataset Information` is not used by the code.

## Spreadsheet tabs

`src/server/google/workbook-tabs.ts` is the authority. `docs/GOOGLE_SETUP.md` is stale where it says `OWNER DATA`, `DOG DATA`, `CONSENT`, and `BATCH SUBMISSIONS` are never written.

| Tab | What the code does |
| --- | --- |
| `SUBMISSIONS` | Managed mirror. Header is `ID`, `name`, `email`, `organization`, `field`, `details`, `date`, `video count`, `document count`, `Drive references`, `status`, `notes` |
| `VIDEO INVENTORY`, `DOCUMENT INVENTORY`, `DOG INVENTORY`, `DOG ENTRIES`, `ARCHIVE INVENTORY` | Replaced for portal rows. Other ids are kept |
| `OWNER DATA` | Updated only when the header is exactly `Owner ID`, `Full Name`, `Email`, `Submission Date` |
| `DOG DATA` | Updated only when the header matches the 16 Dec 2026 list in `OBSERVED_WORKBOOK_HEADERS` |
| `CONSENT` | Updated only when that same observed header matches |
| `BATCH SUBMISSIONS` | Created if missing, then written |
| `RESPONSES` | Never written |

A header mismatch stops that tab and does not clear it. A failed sync leaves the PostgreSQL submission finalized.

## Why this is not ready for a controlled live test

1. The nonempty Google values in local `.env.local` have not been proven disposable. They must be treated as the live workbook and the live incoming folder until the owner says otherwise. This audit did not call Google to check them.
2. An approval or rejection move always looks for `02 - Approved Videos` or `03 - Rejected Videos` under the live folder named `Petlens Dataset`, even if uploads were sent to a different incoming folder. Approving a test video would try to move that file into the live dataset.
3. There is no switch that refuses the live spreadsheet id. Pointing `GOOGLE_SHEET_ID` at `Data - PETLENS FORM` would write that workbook.

No application change was made. A safe test mode would have to refuse moves into `Petlens Dataset` unless the owner names a disposable parent. That change needs a separate decision before it is written.

## Disposable test checklist

Do not use `Petlens Dataset`, `01 - Incoming Videos`, `02 - Approved Videos`, `03 - Rejected Videos`, `04 - Dataset Information`, `Data - PETLENS FORM`, or `PL-2026-0001`.

The owner supplies a new Drive folder id and a new spreadsheet id that they have confirmed are not those resources. Put them in a gitignored env file used only for the test. Do not reuse the current `.env.local` until that confirmation exists.

Before any upload:

1. Run `npx tsx scripts/live-google-check.ts` only after the disposable ids are the ones in the environment. Confirm the printed account is `petlens.app@gmail.com`. Confirm the printed spreadsheet title is the disposable file, not `Data - PETLENS FORM`.
2. Upload one synthetic video, one synthetic document, and one synthetic ZIP. Do not approve or reject those videos. Approval searches the live `Petlens Dataset`.
3. Confirm PostgreSQL has real Drive file ids, not `local-` ids, and that a retry of the same file key does not create a second file.
4. Confirm the disposable spreadsheet has one `SUBMISSIONS` row and that a second sync does not duplicate it.
5. If the disposable file has a `RESPONSES` tab, its cells must be unchanged. Do not add the live `RESPONSES` tab to the test file.
6. Leave Drive moves untested until the owner names a disposable parent for `02 - Approved Videos` and `03 - Rejected Videos` and the code is changed to use that parent. Until then, do not click Approve or Reject on a file that has a live Drive id.

## Next step

The owner confirms, in writing, a disposable incoming folder id and a disposable spreadsheet id that are not the live dataset and not `PL-2026-0001`. Do not paste tokens. Do not run a live upload until those ids replace the current `.env.local` values for the test process.
