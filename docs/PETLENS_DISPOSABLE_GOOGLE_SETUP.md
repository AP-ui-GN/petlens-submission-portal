# PetLens disposable Google setup

Superseded. Disposable Google integration is no longer part of the runtime. Use a disposable R2 bucket or the `connectivity-tests/` prefix for storage tests.

This is the setup for a controlled Google test. It is not approval to use the operational PetLens Dataset or `Data - PETLENS FORM`.

Do not paste credentials or folder ids into chat, commits, or this document.

## Required Google resources

Create these only as new resources. Do not reuse ids from the operational dataset or workbook.

```text
PetLens Disposable Test Dataset/
  01 - Incoming Videos/
  02 - Approved Videos/
  03 - Rejected Videos/
  04 - Test Dataset Information/
```

Also create a spreadsheet titled exactly `PetLens Disposable Test Sheet`.

The portal writes submission folders under `01 - Incoming Videos`. Review moves use `02 - Approved Videos` and `03 - Rejected Videos`. `04 - Test Dataset Information` is part of the test tree and is not written by the portal.

## Required permissions

The signed-in Google account must be `petlens.app@gmail.com`.

That account must be able to:

- Read and edit the disposable root.
- Add files to the incoming, approved, and rejected folders.
- Read and edit the disposable spreadsheet.

The OAuth refresh token must allow Drive and Sheets access for that account.

## Environment variables

| Name | Purpose |
| --- | --- |
| `PETLENS_DISPOSABLE_GOOGLE` | Must be `1` for a disposable test process |
| `GOOGLE_OAUTH_CLIENT_ID` | OAuth client |
| `GOOGLE_OAUTH_CLIENT_SECRET` | OAuth client secret |
| `GOOGLE_OAUTH_REFRESH_TOKEN` | Refresh token for `petlens.app@gmail.com` |
| `GOOGLE_SHEET_ID` | Id of `PetLens Disposable Test Sheet` |
| `GOOGLE_DATASET_ROOT_FOLDER_ID` | Id of `PetLens Disposable Test Dataset` |
| `GOOGLE_INCOMING_FOLDER_ID` | Id of `01 - Incoming Videos` under that root |
| `GOOGLE_APPROVED_FOLDER_ID` | Id of `02 - Approved Videos` under that root |
| `GOOGLE_REJECTED_FOLDER_ID` | Id of `03 - Rejected Videos` under that root |

Folder ids are opaque Google ids. The spreadsheet id is the id in the spreadsheet URL. None of these values belong in git.

Use `.env.disposable.example` as the template. Put real values only in `.env.disposable.local`, which is gitignored.

Do not point the test process at `.env.local`. That file may contain operational ids.

## Configuration instructions

1. Confirm the Google account is `petlens.app@gmail.com`.
2. Create the disposable folder tree and spreadsheet, or run `PETLENS_CREATE_DISPOSABLE_GOOGLE=1 npx tsx scripts/create-disposable-google.ts`. That script uses OAuth values only. It does not reuse the spreadsheet id or incoming folder id already stored in `.env.local`.
3. Copy the new ids into `.env.disposable.local`.
4. Set `PETLENS_DISPOSABLE_GOOGLE=1` only in the test process.
5. Run the preflight before any upload or sheet write.

If the disposable root, approved folder, rejected folder, spreadsheet, or disposable flag is missing, the preflight stops and makes no Google call.

## Preflight procedure

```bash
npx tsx scripts/controlled-google-integration.ts
```

The preflight confirms:

1. Disposable mode is enabled.
2. Every required id is present.
3. Authentication succeeds as `petlens.app@gmail.com`.
4. The root exists and is named `PetLens Disposable Test Dataset`.
5. The root is not named `Petlens Dataset`.
6. The three required folders exist under that root and have the expected names.
7. The account can edit the root and add children to those folders.
8. The spreadsheet exists and is titled `PetLens Disposable Test Sheet`.
9. The spreadsheet is not titled `Data - PETLENS FORM`.
10. Any existing known tab has the header the writer expects.

The preflight does not upload a file and does not write a cell. A missing tab is reported. It is not created during preflight.

When `PETLENS_DISPOSABLE_GOOGLE=1`, Drive folder lookup and Sheets sync run the same preflight and stop if it fails.

## Spreadsheet tabs

The writer uses these tabs:

| Tab | Role |
| --- | --- |
| `SUBMISSIONS` | Submission, researcher, organization, notes, counts |
| `OWNER DATA` | Owner name, email, submission date |
| `DOG DATA` | Dog id, breed, age, weight, linked videos |
| `DOG INVENTORY` | Persistent dog id and status |
| `DOG ENTRIES` | Dog-to-submission relationship and field status |
| `VIDEO INVENTORY` | Video id, dog id, recording metadata, Drive file id |
| `DOCUMENT INVENTORY` | Document id, category, description, Drive file id |
| `CONSENT` | Consent version and the five permission answers |
| `BATCH SUBMISSIONS` | Upload counts for one submission |
| `ARCHIVE INVENTORY` | Archive status and Drive file id |
| `RESPONSES` | Operational form export. The portal does not read or write it |

A new disposable spreadsheet starts with `Sheet1`. The first successful sync can create the portal inventory tabs and `BATCH SUBMISSIONS`. `OWNER DATA`, `DOG DATA`, and `CONSENT` are updated only when those tabs already exist with the expected headers. Create those three tabs with the headers in `src/server/google/workbook-tabs.ts` before testing those mappings. Do not copy rows from `Data - PETLENS FORM`.

## Test procedure

Run these only after preflight passes, and only against `.env.disposable.local`.

Drive:

- Single video upload
- Multiple video uploads
- Duplicate filenames
- Resumable upload
- Interrupted upload and retry
- Folder placement under the disposable incoming folder
- Drive file id stored in PostgreSQL

Sheets:

- New submission sync
- Update of an existing submission
- Multiple dogs and multiple recordings per dog
- Unknown metadata
- Duplicate sync
- Recovery after a failed API request
- 100, 500, 1,000, 2,500, and 5,000 video rows

Workers:

- ZIP extraction
- Invalid ZIP rejection
- Worker interruption and restart
- Duplicate job prevention
- Finalization only after extraction succeeds
- Archive status visible on the upload list

End-to-end:

- One synthetic researcher, organization, dogs, recordings, ZIP, document, and unknown metadata
- Consent and permission answers left unapproved unless PetLens has supplied approved values
- PostgreSQL, disposable Drive, and the disposable spreadsheet agree after sync

Record live API counts, time, retries, and quota separately from mocked tests.

## Cleanup

After the test, the administrator may trash only the disposable root `PetLens Disposable Test Dataset` and the spreadsheet `PetLens Disposable Test Sheet`.

Do not trash `Petlens Dataset`, its `01`/`02`/`03`/`04` folders, or `Data - PETLENS FORM`.

Delete `.env.disposable.local` from the test machine when the ids are no longer needed. Do not commit that file.

## Security safeguards

- Missing disposable ids fail before a Google call.
- Disposable mode must be explicit.
- The operational workbook title is refused.
- The operational dataset root name is refused.
- A folder outside the configured root is refused.
- A wrong tab header stops the write.
- `RESPONSES` is never written.
- Production ids are not fallback values.
- Secrets stay out of logs and committed files.
