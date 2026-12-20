# PetLens operations guide

Prepared: 17 Dec 2026, about 9:25 PM America/New_York.

No secret values belong in this file. Names only.

## Processes

| Process | Command | Needs |
| --- | --- | --- |
| Web | `node server.js` in the web image, or `next dev` locally | `DATABASE_URL` as `petlens_app` |
| Worker | `npx tsx src/server/worker.ts` | Same database. `ffmpeg` for `video.probe` |
| Migrations | `npx tsx src/server/db/migrate.ts` | `DATABASE_MIGRATE_URL` before traffic |

The worker loads gitignored `.env.local` and does not override variables already set. Next.js loads `.env.local` the same way. Production should set the same names in the host secret store for both processes. Do not prefix Google names with `NEXT_PUBLIC_`.

## Google names

`GET /api/health/ready` lists every empty name in `GOOGLE_ENV_NAMES`. It does not print values.

| Name | What to put |
| --- | --- |
| `GOOGLE_OAUTH_CLIENT_ID` | OAuth client for `petlens.app@gmail.com` |
| `GOOGLE_OAUTH_CLIENT_SECRET` | Matching secret |
| `GOOGLE_OAUTH_REFRESH_TOKEN` | Refresh token for that account. Scopes `https://www.googleapis.com/auth/drive` and `https://www.googleapis.com/auth/spreadsheets` |
| `GOOGLE_SHEET_ID` | Spreadsheet for this process. Production uses `Data - PETLENS FORM`. A test process uses a different spreadsheet |
| `GOOGLE_DATASET_ROOT_FOLDER_ID` | Existing `Petlens Dataset` folder id |
| `GOOGLE_INCOMING_FOLDER_ID` | Existing `01 - Incoming Videos` folder id |
| `GOOGLE_APPROVED_FOLDER_ID` | Existing `02 - Approved Videos` folder id |
| `GOOGLE_REJECTED_FOLDER_ID` | Existing `03 - Rejected Videos` folder id |

The last three names are not in the current `.env.local`. A read-only check on 17 Dec 2026 confirmed those three existing folders: incoming has one parent, that parent is `Petlens Dataset`, and `02` and `03` are direct children of that dataset. Copy the ids from those folders. Do not create replacements. The application does not look them up by name. If any of the four is blank, uploads and moves fail closed.

`PETLENS_ENV=production` also requires `DATABASE_URL`, `DATABASE_MIGRATE_URL`, and `PETLENS_DATA_KEY`. `PETLENS_SKIP_DRIVE` and `PETLENS_ADMIN_DEV_LOGIN` are refused or ignored in production.

## Test spreadsheet

Do not write to `Data - PETLENS FORM` for an experiment.

1. Create a new spreadsheet as `petlens.app@gmail.com`.
2. Add `OWNER DATA`, `DOG DATA`, and `CONSENT` with the headers in `docs/GOOGLE_SHEETS_DATA_MAPPING.md` if those tabs should be updated.
3. Leave `SUBMISSIONS`, the inventory tabs, and `BATCH SUBMISSIONS` absent if you want the sync to create them.
4. Do not copy the live `RESPONSES` tab into the test file.
5. Set `GOOGLE_SHEET_ID` on the test process only.
6. Read the spreadsheet title before the first sync and confirm it is not `Data - PETLENS FORM`.

No test spreadsheet id is configured. Sync tests against Google are blocked until it is.

## Worker

The worker claims queued jobs with `FOR UPDATE SKIP LOCKED`, then runs `upload.expire`, `sheets.sync`, `drive.organize`, `video.probe`, `archive.extract`, or `storage.reconcile`. A thrown error is stored on the job. The job is queued again with backoff until `max_attempts`, then marked `failed`. A job left `running` for 15 minutes is queued again by `recoverStuckJobs`.

`sheets.sync` writes only the spreadsheet in `GOOGLE_SHEET_ID`. Do not start the worker against the operational workbook for a test.

`drive.organize` moves the existing file id into the verified approved or rejected folder. It does not create those folders and it does not mint a new video id.

`video.probe` downloads the file and runs ffprobe. A file that is not a real video is marked `failed` and the Drive file is left as stored.

## What admins can see

The submission detail reads `sheet_sync_state` for that submission: tab, status (`pending`, `syncing`, `synced`, `failed`), last error, and last synced time. Video rows show review status, organization status, and technical probe status. An owner, admin, or reviewer also sees up to 20 failed jobs, newest first, and a Retry job button on each row. The list is every failed job, not only jobs for the submission on screen. The button posts the job id to `/api/admin/jobs`. That route calls `requeueFailedJob`, which queues the job again only when its status is `failed`, including a failed `sheets.sync` job. It clears `locked_at` and `last_error` and does not reset `attempts`. A `dataset_user` does not see the button.

Before a job is marked `failed`, the worker already retries it with backoff until `max_attempts`. A manual retry resets the attempt count and keeps the last error. The submission page lists only failed jobs for that submission. The button is the control after automatic retries are exhausted. It has not been shown to recover a live Google Sheets write. Live sheet create, update, and retry remain untested until a spreadsheet other than `Data - PETLENS FORM` is configured. A queued retry is not a completed Sheets sync.

A successful finalize enqueues `sheets.sync` and leaves the submission pending. The worker writes the related tabs. Do not treat a pending submission as synchronized.

## Retry

- The same idempotency key returns the existing submission.
- The same client file key and the same bytes do not upload a second Drive file.
- The same key with different bytes is refused.
- Sheet upserts match column A. A second sync updates the row. That behavior is implemented in the writer. It has not been run against a live test spreadsheet.
- A second organize call sees `organized` and does not move the file again.
- A failed job, including `sheets.sync`, can be queued again with the admin Retry job button. That queues the database job. It is not proof of a live Sheets recovery.

## Backup

`docs/BACKUP.md` describes `pg_dump --format=custom` with `DATABASE_MIGRATE_URL`. Keep the env file out of the dump. `scripts/restore-drill.sh` restores into a different database name and refuses to overwrite the source. Drive files are not in that dump. Restoring PostgreSQL does not move Drive files back.

## Failures

| Symptom | Meaning |
| --- | --- |
| Ready lists `GOOGLE_DATASET_ROOT_FOLDER_ID`, `GOOGLE_APPROVED_FOLDER_ID`, or `GOOGLE_REJECTED_FOLDER_ID` | That process is missing a folder id. Uploads and moves stop |
| "The Drive folder is outside the configured root" | The id is not a single-parent descendant of the configured root. Nothing was created or moved |
| "A Drive folder with this submission id already exists" | A folder with this public id is already in incoming and this submission does not own it. Nothing was uploaded into it |
| "The sheet tab … already has a different header" | That tab was not changed. Fix the test workbook header or leave the operational workbook alone |
| Sheet sync pending on a finalized submission | PostgreSQL and Drive kept the submission. The worker will retry the sheet job |
| Probe `failed` on a synthetic file | The bytes were not a video. The stored file remains |

Do not print OAuth secrets, refresh tokens, or access tokens. Logs redact PostgreSQL URLs, `GOCSPX-` secrets, bearer tokens, and `ya29.` access tokens.
