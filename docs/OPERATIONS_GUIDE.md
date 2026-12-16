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

Add approved consent by inserting a new `consent_versions` row. The previous row stays. The form records the version id, the body hash, and the acceptance time on `consent_records`. Production create refuses the placeholder label.

Permission codes are rows in `usage_permission_types`. `allows_dataset_access` must be false until PetLens says that code grants access. Status `not_provided` stores no code and does not grant access. `unknown` means the value was not supplied. This schema does not have separate denied or limited statuses. A supplied code with `allows_dataset_access = false` is the way to record a restriction.

## Troubleshooting

- Ready endpoint lists missing environment names and not their values.
- Sheet sync stops when a reporting tab has a header this app did not write.
- `Google access has expired` means the refresh token was revoked or the Testing-mode token aged out. Rotate it with `docs/GOOGLE_CREDENTIAL_ROTATION.md`.
