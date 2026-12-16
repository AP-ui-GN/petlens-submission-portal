# Operations

PostgreSQL is the record. Drive holds the bytes. Sheets mirrors six tabs. Researchers do not get Drive credentials.

## Submit

A researcher opens the public form, accepts the current consent text, and uploads files. The response shows `PL-YYYY-NNNN`. The same browser idempotency key returns that id again. Notes are required. Unknown dog fields stay null. Dogs are not linked to an existing dog until an administrator confirms a claimed id.

## Store

Each file is staged in `upload_chunks`, then sent to `PL-…/Videos`, `Dataset`, or `Documents` under `01 - Incoming Videos`. The stored name is unique. The original name and SHA-256 stay on `storage_objects`. A ZIP that contains `../` does not store that entry.

## Review

`/admin` lists submissions and shows consent, dogs, files, unfinished uploads, and sheet sync rows. Approve and reject require a reason and write `review_decisions` plus `audit_events`. Nothing is approved by a job, and files are not moved to `02` or `03`.

## Dataset download

`clients/python/petlens_dl.py` uses `PETLENS_API_TOKEN`. The default access mode asks only for approved videos. `--access owner` omits that filter. The server still hides unapproved videos from a dataset user. Downloads use `/files/…` on the portal. The client hashes the stream and will not replace a file that is already in the output directory.

## Worker

`npm run worker` claims `sheets.sync` and other jobs. A failed job is queued again until `max_attempts`, with backoff. A job locked longer than 15 minutes returns to the queue. Do not start it against the live spreadsheet until you know the queue contains only work you want written.

## Consent and permissions

Put the approved wording in a local file and run `CONSENT_FILE=./consent.txt CONSENT_LABEL=YYYY-MM-DD-approved DATABASE_MIGRATE_URL=... npx tsx scripts/insert-consent.ts`. The label must not start with `placeholder`. The script prints the new id and SHA-256, not the wording. The previous version stays. The form records that version id, the body hash, and the acceptance time. Production create refuses a label that starts with `placeholder`.

Permission codes are rows in `usage_permission_types`. Put one JSON object in a local file and run `PERMISSION_FILE=./permission.json DATABASE_MIGRATE_URL=... npx tsx scripts/insert-permission.ts`. The object needs `code`, `label`, and `disposition` of `granted`, `denied`, or `limited`. Granted sets `allows_dataset_access` true. Denied and limited set it false. A submission status of `not_provided` stores no code and does not grant access. `unknown` means clarification is required. The script does not invent codes.

## Troubleshooting

- Ready endpoint lists missing environment names and not their values.
- Sheet sync stops when a reporting tab has a header this app did not write.
- `Google access has expired` means the refresh token was revoked or the Testing-mode token aged out. Rotate it with `docs/GOOGLE_CREDENTIAL_ROTATION.md`.
