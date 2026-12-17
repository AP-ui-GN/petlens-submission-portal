# Remaining external requirements

Verdict stays **NOT READY** until these are done by PetLens. Do not paste secrets into chat.

## Critical blockers

1. Approved consent wording. Put it in `consent/approved-consent.txt` and run `scripts/insert-consent.ts`. The example file is not wording and is rejected. Production create refuses the current placeholder. No approved file was present in this pass, and none was inserted outside the disposable test database.
2. Real permission codes and their granted, denied, or limited meanings, installed with `scripts/insert-permission.ts`. The app will not invent them.
3. Rotate the OAuth client secret and issue a new refresh token for `petlens.app@gmail.com`. Store both in the host secret store.
4. Choose whether the Google consent screen stays in Testing (refresh tokens expire in seven days) or is submitted for verification.

## High

5. Choose a host and set the production environment. Run migrations with `DATABASE_MIGRATE_URL` before serving traffic.
6. Authorize a disposable Drive folder and spreadsheet before any live batch. Do not use `PL-2026-0001`.
7. Approve the eight-row container backfill. Dry-run on 16 Dec 2026 against local `petlens_google_test`: 8 files, 0 problems, 0 rows updated. Objects 1, 2, 3, 4, and 7 are videos for container 2. Objects 5 and 8 are documents for container 4. Object 6 is the archive for container 3. All belong to `PL-2026-0001`. Rollback is in the script output. It was not applied. Migration `0014` must be present before an apply, and this pass did not migrate that database.

## Not a launch blocker, still unfinished

- No live ffprobe of a Drive-hosted research video.
- No multi-gigabyte upload.
- The 1,000-file browser batch was not repeated in this pass. The earlier run used tiny local files.
- Documents are not moved into a separate top-level folder. Folders `05`–`09` were not created.
- Sex is not collected. MKV is not accepted.

## Next action

Supply the approved consent text and run `scripts/insert-consent.ts` against the database you intend to use. That is the gate that currently blocks a production create. Do not send the wording in chat unless you want it stored in the repository.
