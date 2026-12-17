# Final implementation audit

This file is a historical snapshot. Current status, including what is not verified against live Google, is in `docs/IMPLEMENTATION_STATUS.md`.

# Final implementation audit (historical snapshot)

Snapshot: commit `4a38c65` on `cursor/research-details-guidance-e680`, before the follow-on work in this change. No `.env` file is present. `psql` is not installed. Google credentials for petlens.app@gmail.com are not available in this environment.

## Checks at this snapshot

| Command | Result |
| --- | --- |
| `npm test` | 23 passed, 0 failed |
| `npm run typecheck` | passed |
| `npm run lint` | passed |
| `npm run build` | passed |

These checks do not call the live Google account.

## Implemented

- Two-step form: researcher information, then one upload area split into videos and documents.
- Required additional notes. Optional research details with guidance.
- Google connection check that does not create a submission ID.
- One HTTP request per selected file. The server streams the body to a temporary directory with Busboy and removes that directory afterward.
- Drive upload is one PUT to a resumable session URI. The code comment and docs state that an interrupted PUT is not resumed.
- Retry sends only failed files, leaves them in the queue, and reuses a Drive file with the same name.
- ZIP inspection: magic bytes, path traversal, absolute paths, compression ratio, entry limit while reading, nested archives, expanded bytes against the remaining submission allowance.
- Submission folders are created inside `Petlens Dataset/01 - Incoming Videos` when those folders already exist. They are not created if missing.
- Sheet writes go to `SUBMISSIONS` only. `OWNER DATA`, `DOG DATA`, `CONSENT`, `RESPONSES`, and `VIDEO INVENTORY` are not used as the submission tab.
- OAuth values are server-side environment variables, not `NEXT_PUBLIC_` variables.

## Partial

- Per-file status is Waiting, Uploading, Uploaded, or Failed. There is no byte-based percentage. `fetch` does not report transferred bytes.
- Drive uses `uploadType=resumable` only to obtain a session URI, then sends the whole stream in one PUT. A dropped connection starts over on Retry.
- Submission byte accounting reads Drive, then uploads. Two overlapping requests can both pass the check. The form sends one file at a time, which avoids that overlap in the browser.
- Sheet rows use the original 12 columns. There is no document inventory tab and no per-video inventory rows.
- There is no database. Sheets is the only record of a submission, and a failed sheet write after a Drive upload does not queue a retry.
- Submission IDs are `SUB-` plus 12 random hex characters, not `SUB-2026-0001`.
- Consent is not collected. The existing `CONSENT` sheet tab is left untouched.

## Missing

- Browser-refresh resume, session expiry, and cleanup of abandoned Drive upload sessions.
- Idempotency keys.
- A persistent database and migrations.
- Rate limiting, CSRF origin checks, and security headers.
- Production hosting, HTTPS, domain, backups, and monitoring.
- A live test against petlens.app@gmail.com.
- A load test of 500 or more videos. That scale is not verified.

## Security and reliability notes

- Credentials are not in the repository. They are also not configured here, so the live Drive tree and spreadsheet were not read or modified.
- ZIP entry names are not used as temporary filesystem paths.
- Confirmation is withheld unless finalize returns `saved: true`. Partial saves stay on the upload step.
- `node:sqlite` exists in Node 22 but was not used. PostgreSQL is not installed.
