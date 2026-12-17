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

Approved wording goes in `consent/approved-consent.txt`. That path is gitignored. `consent/CONSENT.example.txt` is an example and the insert script rejects it. The file is plain text. The version name must not start with `placeholder` or `example`, and the text must be at least 40 characters and must not be the placeholder or the example header.

```bash
CONSENT_FILE=./consent/approved-consent.txt CONSENT_LABEL=YYYY-MM-DD-approved DATABASE_MIGRATE_URL=postgres://petlens_migrator:<password>@127.0.0.1:5432/petlens npx tsx scripts/insert-consent.ts
```

The script prints the new id, label, and SHA-256. It does not print the wording or the database URL. A second run with the same label or the same text changes nothing. Older acceptance rows stay on the version they recorded. Confirm with `SELECT id, version_label, retired_at FROM consent_versions ORDER BY id`.

Permission codes are one JSON object per file. The expected path is `permissions/approved-permission.json`, also gitignored. `permissions/PERMISSION.example.json` is rejected because it sets `"example": true`.

```json
{ "code": "code-from-petlens", "label": "Label from PetLens", "description": "Meaning supplied by PetLens.", "disposition": "granted" }
```

`disposition` is `granted`, `denied`, or `limited`. Granted is the only value that allows dataset access. Run `PERMISSION_FILE=./permissions/approved-permission.json DATABASE_MIGRATE_URL=... npx tsx scripts/insert-permission.ts`. An existing code is left unchanged.

When `PETLENS_ENV=production`, creating a submission fails until the current consent version is not a placeholder and at least one active permission code exists. Development and the test database do not use that gate. A video with no code stays `not_provided` and is not treated as granted. The admin submission page shows the accepted consent version separately from whether the permission catalog is configured.

## Troubleshooting

- Ready endpoint lists missing environment names and not their values.
- Sheet sync stops when a reporting tab has a header this app did not write.
- `Google access has expired` means the refresh token was revoked or the Testing-mode token aged out. Rotate it with `docs/GOOGLE_CREDENTIAL_ROTATION.md`.
