# External setup runbook

Prepared: 17 Dec 2026, 12:00 AM America/New_York.

Repository state when this was written: `main` at `e60c34c988ecfcba3f624530e6811d11fea44da5`. No Google call was made. No consent or permission row was inserted. The eight-row backfill was read and not applied.

This runbook does not authorize institutional submissions.

`docs/GOOGLE_SETUP.md` is stale where it says the app must not write `OWNER DATA`, `DOG DATA`, `CONSENT`, or `BATCH SUBMISSIONS`. The code in `src/server/google/workbook-tabs.ts` updates the first three when the header matches exactly, and it creates `BATCH SUBMISSIONS` if that tab is missing. `RESPONSES` is still never written. Follow this runbook and that file, not the older sentence in `GOOGLE_SETUP.md`.

## 1. Owner-supplied requirements

| Item | Status | What the owner supplies | How it is verified | Needed before |
| --- | --- | --- | --- | --- |
| OAuth client for `petlens.app@gmail.com` | OWNER INPUT REQUIRED | Client id, rotated secret, refresh token | `npx tsx scripts/live-google-check.ts` prints the account email and no secret | Production startup |
| Scopes on that token | OWNER INPUT REQUIRED | `https://www.googleapis.com/auth/drive` and `https://www.googleapis.com/auth/spreadsheets` | Existing `Petlens Dataset` is visible. `drive.file` cannot see it | Production startup |
| Drive folder ids | OWNER INPUT REQUIRED | Ids of the dataset root and its existing `01`, `02`, and `03` folders | Read-only check confirms each child folder's parent is that root. A disposable test uses a different set of four ids | Production startup for `/api/health/ready`. A missing id fails closed. The app does not search by folder name |
| Spreadsheet id | OWNER INPUT REQUIRED | Id of the workbook used for the test, then the operational workbook only after that test | Read-only check prints the spreadsheet title and tab names | Production startup |
| Approved consent text | OWNER INPUT REQUIRED | `consent/approved-consent.txt`, not committed | Insert script prints id, label, and SHA-256 | Institutional intake. Startup can run while the placeholder still blocks production create |
| Permission catalog | OWNER INPUT REQUIRED | One JSON file per official code | Insert script prints code and disposition. A second run changes nothing | Institutional intake |
| Host, domain, TLS, Postgres | OWNER INPUT REQUIRED | Web process, worker, Postgres 16 outside the container | `/api/health` and `/api/health/ready` | Production startup |
| Disposable Drive folder and spreadsheet | OWNER INPUT REQUIRED | Not `Petlens Dataset` and not the live workbook | Section 6 | Before any live write |
| Eight-row backfill | REQUIRES EXPLICIT AUTHORIZATION | Written approval naming `PL-2026-0001` | Section 10. Dry-run `updated` is 0 | After authorization only |

## 2. Google OAuth

Code: `src/server/google/auth.ts` exchanges the refresh token at `https://oauth2.googleapis.com/token`. `invalid_grant` becomes "Google access has expired. Nothing was saved." Any other failure becomes "Google did not grant access. Nothing was saved." The server never invents a token.

`assertPetLensAccount` reads Drive `about` and refuses any email other than `petlens.app@gmail.com`.

Setup, from `docs/GOOGLE_SETUP.md`, which matches the APIs the code calls:

1. In Google Cloud, signed in as `petlens.app@gmail.com`, enable the Drive API and the Sheets API.
2. OAuth consent screen. If it stays in Testing, add `petlens.app@gmail.com` as a test user. Testing refresh tokens expire after seven days.
3. Web client. Redirect `http://127.0.0.1:8765/` is only for the one-time token on the operator's computer.
4. Scopes: `https://www.googleapis.com/auth/drive` and `https://www.googleapis.com/auth/spreadsheets`.
5. Rotate the client secret that was pasted into chat. Store the new secret and the new refresh token in the host secret store or gitignored `.env.local`. Do not paste them into chat or the repository.
6. Put the spreadsheet id for this environment in `GOOGLE_SHEET_ID`. A disposable test uses a different spreadsheet from production.
7. Put the four Drive folder ids for this environment in `GOOGLE_DATASET_ROOT_FOLDER_ID`, `GOOGLE_INCOMING_FOLDER_ID`, `GOOGLE_APPROVED_FOLDER_ID`, and `GOOGLE_REJECTED_FOLDER_ID`. The incoming, approved, and rejected folders must already be children of that root. The app does not look them up by name and does not create them.

`readGoogleConfig` in `src/server/google/config.ts` returns null unless client id, secret, refresh token, and sheet id are all non-empty. A null config blocks a normal create with "Google Drive and Sheets are not connected for petlens.app@gmail.com. Nothing was saved." `PETLENS_SKIP_DRIVE=1` is ignored when `PETLENS_ENV=production`.

`/api/health/ready` (`src/app/api/health/ready/route.ts`) requires every name in `GOOGLE_ENV_NAMES`, including the four Drive folder ids. An empty folder id fails closed. It does not fall back to a folder found by name.

Verification: `npx tsx scripts/live-google-check.ts`. It prints missing names, or a read-only JSON object with the account email, spreadsheet title, and whether the three child folders sit under the configured root. It does not search for `Petlens Dataset` by name. It does not upload, move, or edit cells. Do not run it until the owner says the token may be used, and only with the folder ids and spreadsheet id intended for that run.

## 3. Consent and permissions

No official codes exist in the repository. Do not invent them.

Consent file: `consent/approved-consent.txt` (gitignored). Plain text, at least 40 characters, must not start with the example header in `consent/CONSENT.example.txt` (`PETLENS CONSENT EXAMPLE — NOT APPROVED`) and must not start with "Placeholder".

```bash
CONSENT_FILE=./consent/approved-consent.txt \
CONSENT_LABEL=YYYY-MM-DD-approved \
DATABASE_MIGRATE_URL='postgres://petlens_migrator:<password>@HOST:5432/petlens' \
npx tsx scripts/insert-consent.ts
```

`scripts/insert-consent.ts` calls `insertConsentVersion` in `src/server/services/consent-install.ts`. The label must not start with `placeholder` or `example`. The script prints `{ inserted, id, label, sha256 }`. It does not print the wording. The same label or the same body hash is refused and nothing is changed. Older `consent_records` stay on the version they accepted. The body cannot be edited later (`migrations/0002_people_consent_submissions.sql`).

Check without reading the text:

```sql
SELECT id, version_label, encode(body_sha256, 'hex') AS sha256, retired_at
FROM consent_versions
ORDER BY id;
```

Permission file: `permissions/approved-permission.json` (gitignored). One object:

```json
{
  "code": "code-from-petlens",
  "label": "Label from PetLens",
  "description": "Meaning supplied by PetLens.",
  "disposition": "limited"
}
```

`code` matches `^[a-z0-9_-]{2,40}$` and must not start with `placeholder` or `example`. `description` is at least 8 characters. `disposition` is `granted`, `denied`, or `limited`. Only `granted` sets `allows_dataset_access`. `permissions/PERMISSION.example.json` sets `"example": true` and is rejected.

```bash
PERMISSION_FILE=./permissions/approved-permission.json \
DATABASE_MIGRATE_URL='postgres://petlens_migrator:<password>@HOST:5432/petlens' \
npx tsx scripts/insert-permission.ts
```

The script prints code, disposition, and `allowsDatasetAccess`. A second run reports that the code already exists.

Production create (`productionIntakeBlock` in `src/server/services/consent.ts`) runs only when `PETLENS_ENV` is exactly `production`. It refuses a missing or placeholder current consent version, then refuses an empty permission catalog. A video with no code stays `not_provided` and is not granted. These inserts are required before institutional intake, not before the process can boot.

## 4. Hosting

Do not pick a vendor here.

| Process | How it runs | Needs |
| --- | --- | --- |
| Web | `Dockerfile` target `web`, `node server.js`, port 3000 | `DATABASE_URL` as `petlens_app`. Does not migrate |
| Worker | `Dockerfile` target `worker`, `npx tsx src/server/worker.ts` | Same database. Image includes `ffmpeg` because `video.probe` runs here |
| Migrations | Worker image: `npx tsx src/server/db/migrate.ts` | `DATABASE_MIGRATE_URL` before traffic |
| Postgres | 16, outside the container | Holds `upload_chunks` until an archive finishes extracting |

`next start` warns that `output: standalone` should be `node .next/standalone/server.js`. The web image already uses `node server.js`.

HTTPS is required in production so the admin cookie is marked Secure (`src/server/auth/admin.ts` when `PETLENS_ENV=production`). Set `PETLENS_TRUST_PROXY=1` only behind a proxy that sets `X-Forwarded-Host` and `X-Forwarded-Proto`.

Upload defaults (`src/lib/limits.ts`): 1 GiB per file, 8 GiB per submission, archive entry and expansion caps, batch size 1 in the browser and never more than 4. Chunk route allows 300 seconds (`maxDuration` on the upload routes). The reverse proxy must allow request bodies at least as large as one chunk, which the app caps at 2 MiB (`MAX_CHUNK` in `src/app/api/uploads/[id]/route.ts`).

Health: `GET /api/health` is liveness. `GET /api/health/ready` checks the database and lists missing environment names, not values. The worker listens only if `PETLENS_WORKER_HEALTH_PORT` is set.

Backup: `docs/BACKUP.md`. `pg_dump --format=custom` using `DATABASE_MIGRATE_URL`. Keep the env file out of that dump. `scripts/restore-drill.sh` restores into a different database name and refuses to overwrite the source. Run that drill on the host before launch. It was not run in this preparation.

## 5. Environment variables

Names only. Values stay in the host secret store or gitignored `.env.local`.

Required for `/api/health/ready` in production: `DATABASE_URL`, `DATABASE_MIGRATE_URL`, `PETLENS_DATA_KEY`, `PETLENS_ENV=production`, and every name in `GOOGLE_ENV_NAMES` in `src/server/env.ts`. That list is the OAuth client id, secret, and refresh token, `GOOGLE_SHEET_ID`, and the four Drive folder ids.

Optional limits and the consent and permission file paths are commented in `.env.example`. `PETLENS_SKIP_DRIVE` and `PETLENS_ADMIN_DEV_LOGIN` must not be set in production. The code ignores or rejects them when `PETLENS_ENV=production`.

No startup path fills in a fake Google token. A missing config stops the save.

## 6. Disposable Drive and Sheets test

Status: NOT TESTED. Do not use `Petlens Dataset`, `01 - Incoming Videos`, `02 - Approved Videos`, `03 - Rejected Videos`, `04 - Dataset Information`, the live workbook `Data - PETLENS FORM`, or submission `PL-2026-0001`.

Owner supplies, in a gitignored env file that is not the production host environment:

- A new Drive folder that is not inside `Petlens Dataset`, used as `GOOGLE_DATASET_ROOT_FOLDER_ID`.
- Three new child folders of that root, used as `GOOGLE_INCOMING_FOLDER_ID`, `GOOGLE_APPROVED_FOLDER_ID`, and `GOOGLE_REJECTED_FOLDER_ID`.
- A new spreadsheet id for `GOOGLE_SHEET_ID`. Do not use the live workbook.
- The same OAuth client, aimed at `petlens.app@gmail.com`, with the two scopes above.
- Permission to create `SUBMISSIONS` and the inventory tabs in that disposable spreadsheet, and to add `BATCH SUBMISSIONS` if it is absent.
- Permission to create one submission folder under the disposable incoming folder. The app does not create the disposable root or its three children.

The production host keeps its own four folder ids and its own spreadsheet id. Put the disposable ids only in the test process. A test process with any of the four folder ids missing fails closed. It does not substitute a folder found by name, and it does not keep a second spreadsheet id.

Procedure, after those ids are in that gitignored env file and `PETLENS_ENV` is not `production` until consent is installed, or after disposable consent is installed only in a disposable database:

1. Run `npx tsx scripts/live-google-check.ts`. Confirm the account email and `folders.incomingInsideRoot`, `folders.approvedInsideRoot`, and `folders.rejectedInsideRoot` are true. The script reads only the configured ids. If a child is outside the configured root, it fails and moves nothing.
2. Create one submission with one small synthetic video, one text or PDF document, and one ZIP that contains one video and one document. Do not use real researcher files.
3. In PostgreSQL, confirm one `PL-…` id, distinct `VID-`, `DOC-`, and `ARC-` ids, `provider_object_id` values that are not `local-…`, and `source_archive_id` on the extracted files.
4. In the disposable sheet, confirm one `SUBMISSIONS` row whose `ID` is that public id. Sync again. The row count for that id stays one.
5. Put a header that does not match on a copy of `OWNER DATA` if you include that tab. The sync must stop and leave it. Do not point this test at the live `OWNER DATA` tab.
6. If `RESPONSES` exists in the disposable file, its cells must be unchanged. The live `RESPONSES` tab must not be in this spreadsheet.
7. Retry the same client file key. PostgreSQL must not gain a second video row, and Drive must not gain a second file for that key.
8. Approve one video in admin. The file moves into `GOOGLE_APPROVED_FOLDER_ID` only after that folder is verified as a child of `GOOGLE_DATASET_ROOT_FOLDER_ID`. `organization_status` stays `failed` and the file stays where it is when that check fails. Do not create `02 - Approved Videos` under the live `Petlens Dataset` for this test. The mocked coverage is `tests/review/organize.test.ts` and `tests/drive/isolation.test.ts`.
9. Stop the worker or revoke the sheet for one sync. The submission stays finalized and `sheet_sync_state` shows the error. Restore the sheet and retry the `sheets.sync` job. One row, not two.

Remove the disposable submission from the disposable database and trash only the disposable Drive files the test created. Do not delete anything in the live dataset.

## 7. Large-video test

Status: NOT TESTED. The 100, 500, and 1,000 file browser runs used tiny files and `PETLENS_SKIP_DRIVE=1`.

After section 6 passes, the owner supplies one synthetic video of a stated size, at least several hundred megabytes and not a real submission. Record size, duration of upload, whether the SHA-256 in `storage_objects` matches a local hash, and whether `video.probe` stores width, height, and codec without changing the Drive file. Do not start with 1,000 live files.

## 8. Administrator browser test

Status: NOT TESTED on a live Google session.

On the deployed host, sign in at `/admin` with a Google ID token whose audience is `GOOGLE_ADMIN_AUDIENCE` or `GOOGLE_OAUTH_CLIENT_ID`. The email must already be an active `admin_users` row. Confirm search by submission id, the consent version label, the permission catalog line, a failed sheet sync, and that approve sets `review_status` without setting `organization_status` to `organized` until Drive confirms the move. Dev login (`PETLENS_ADMIN_DEV_LOGIN`) must be unset in production.

## 9. Backup and restore

Status: NOT TESTED on the production host.

On the database host:

```bash
pg_dump --format=custom --file=petlens.dump "$DATABASE_MIGRATE_URL"
```

Restore with `scripts/restore-drill.sh` into a new name. It exits if the target name is the source name. Confirm `schema_migrations` count matches, then drop the drill database. Do not restore over the source.

## 10. Eight-row backfill

Status: REQUIRES EXPLICIT AUTHORIZATION. Not applied.

A read-only run of `scripts/backfill-container-ids.ts` on local database `petlens_google_test` at the time of this runbook returned `mode: dry-run`, `matches: 8`, `problems: []`, `protectedNonNull: 0`, `updated: 0`. All eight rows are submission `PL-2026-0001`:

| storage_objects.id | File | Kind | Proposed container id |
| --- | --- | --- | --- |
| 1 | dog-a-side.mp4 | video | 2 |
| 2 | dog-a-front.mp4 | video | 2 |
| 3 | walk.mp4 | video | 2 |
| 4 | walk.mp4 | video | 2 |
| 5 | protocol.txt | document | 4 |
| 6 | trials.zip | archive | 3 |
| 7 | gait.mp4 | video | 2 |
| 8 | readme.txt | document | 4 |

The two `walk.mp4` rows stay separate. The script sets `container_id` only when `BACKFILL_APPLY=1`, `BACKFILL_SUBMISSION` is exactly one public id, migration `0014` is present, and the preview is unambiguous. Re-run the dry-run immediately before any apply. Rollback is the SQL the script prints. Do not run it until the owner writes approval for `PL-2026-0001`.

Risk: container ids 2, 3, and 4 are database ids in that local database. They are not Drive folder ids. Applying on a different database would be wrong. The live files themselves are not moved by this script.

## 11. Launch sign-off

Do not check these off in this repository. The owner checks them on the host.

- [ ] Read-only Google check shows `petlens.app@gmail.com` and no secret in the output.
- [ ] `/api/health/ready` is 200 with `missing: []` and `PETLENS_ENV=production`.
- [ ] Production create with the placeholder returns 400.
- [ ] Approved consent version is the current row and its SHA-256 matches the insert output.
- [ ] Each official permission code exists once, with the disposition PetLens chose.
- [ ] Disposable Drive and Sheets test in section 6 passed, and the live dataset was not the target.
- [ ] Large-video test recorded a matching hash and a real probe.
- [ ] Admin sign-in uses a Google token, not the dev login.
- [ ] Restore drill database was created and then dropped.
- [ ] Backfill, if approved, was applied only to `PL-2026-0001` and the row count matched the dry-run.
- [ ] Written authorization to accept institutional submissions.
