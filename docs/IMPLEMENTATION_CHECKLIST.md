# Implementation checklist

Status is for `cursor/production-readiness-e680` after the automated run recorded in this file. COMPLETE means the behavior was exercised by a test or a browser check on this branch. Code that only exists is PARTIAL.

## Researcher intake

| Requirement | Status | Evidence |
| --- | --- | --- |
| Full name, email, organization, research field, notes | COMPLETE | Two-step form; notes required in `submissionSchema` |
| Required consent, server-checked body hash | COMPLETE | `tests/fixes/audit-fixes.test.ts` rejects a version id without the hash |
| Real consent wording | BLOCKED | Placeholder text is still the current version. Production create refuses it |
| Multiple dogs and recordings | COMPLETE | Form panel and `dogs` / `videos` tables |
| Unknown metadata | COMPLETE | Optional dog and video fields stay null |
| Videos, ZIP datasets, documents | COMPLETE | Multipart and chunk routes; ZIP tests |
| Usage permission categories | BLOCKED | Codes are not supplied. The form says so and stores `not_provided` |
| Large-batch progress | PARTIAL | Each file reports its own status. A browser run of hundreds of files was not executed |
| Safe retry | COMPLETE | Durable chunk and replacement-session tests |
| Duplicate submission guard | COMPLETE | Idempotency key returns the same public id |
| Final review and public id | COMPLETE | Step 2 review; API returns `PL-YYYY-NNNN` |
| Researcher accounts | NOT STARTED | Intentionally absent |

## Uploads and files

| Requirement | Status | Evidence |
| --- | --- | --- |
| Durable staging in PostgreSQL | COMPLETE | Second process reads the chunk after the writer exits |
| Expired Drive session | PARTIAL | Mocked provider clears the session and sends the bytes again. Live Drive was not called |
| ZIP duplicate names and unsafe paths | COMPLETE | Duplicate `walk.mp4` entries and a traversal entry |
| SHA-256 stored before chunk deletion | COMPLETE | Digest is written on the storage object in the same update that deletes chunks |
| Original bytes unmodified | COMPLETE | Stored file SHA matches the submitted bytes |
| Hundreds of files | PARTIAL | 500 video reservations in the full suite: 956 ms, heap delta 5 MB. Multi-gigabyte and browser batches were not run |
| Interrupted upload / restart | PARTIAL | Staged bytes survive a second process. A container restart during a live Drive PUT was not run |
| Database connection drop mid-upload | NOT STARTED | No fault injection against a live connection pool |

## Google Drive and Sheets

| Requirement | Status | Evidence |
| --- | --- | --- |
| Drive folder layout under existing parents | PARTIAL | Code looks up `Petlens Dataset` / `01 - Incoming Videos` and does not create them. Live folders were not touched |
| Resumable upload, retry, expiry | PARTIAL | Mocked. The single-request whole-file PUT still does not resume mid-body |
| File id stored in PostgreSQL | PARTIAL | Mocked uploads write `provider_file_id` |
| Rate limit and 500 retry | PARTIAL | `googleJson` retries 429 and 5xx twice. The Sheets test failed once and then succeeded. Live quota was not hit |
| Sheets mirror is not authoritative | COMPLETE | Finalize test keeps `intake_status = finalized` and queues `sheets.sync` when Sheets returns 500 |
| Idempotent SUBMISSIONS and inventory | COMPLETE | Second mocked sync does not append another submission row; inventory uses replace plus a trailing clear |
| Protected tabs never written | COMPLETE | Batch-update bodies in the mirror test do not add OWNER DATA, DOG DATA, CONSENT, or RESPONSES |
| Live Drive and Sheets | PARTIAL | Synthetic submission `PL-2026-0001` uploaded and synced twice on 15 Dec 2026. Existing protected tabs were unchanged. Production consent, hosting, and deployment remain open |

## Administration, API, and client

| Requirement | Status | Evidence |
| --- | --- | --- |
| Admin search and detail | COMPLETE | Search test filters by organization. Headless Chrome on port 3030 showed the sign-in form, the Northbank row, dog link controls, and `VID-000001` after an approve post |
| Approve or reject with a recorded reason | COMPLETE | The review form requires a reason. The browser session posted Approve and the reloaded page showed `approved`. Nothing is approved by a job |
| Retry a failed job | COMPLETE | `requeueFailedJob` test |
| Stuck worker recovery | COMPLETE | A job locked for an hour returns to `queued` |
| CSV and JSON export, no PII by default | PARTIAL | Route checks the export role and omits PII unless `pii=1` and the role allows it. Not browser-tested |
| Dataset grant and revocation | COMPLETE | Revoked grant returns 404; revoked token returns 401 |
| Python client SHA-256 and no Google credentials | COMPLETE | `python3 clients/python/test_petlens_dl.py` downloaded a fixture and checked the digest |
| Live dataset download from Drive | BLOCKED | Requires Drive credentials and an approved file |

## Production infrastructure

| Requirement | Status | Evidence |
| --- | --- | --- |
| Dockerfile for the web process | PARTIAL | File exists. `docker` is not installed here, so the image was not built |
| Separate worker process | PARTIAL | `npm run worker` loops until SIGTERM. It is not inside the Next standalone image |
| External Postgres and least privilege | COMPLETE | Tests run as `petlens_app`. That role cannot create tables or delete consent rows |
| Health and readiness | PARTIAL | `/api/health` and `/api/health/ready` exist. Ready returns 503 when Google is not configured |
| Env validation | COMPLETE | Production mode refuses to start without `DATABASE_URL`, `DATABASE_MIGRATE_URL`, and `PETLENS_DATA_KEY` |
| Structured logs | PARTIAL | Worker writes JSON lines. Request logs are not a full telemetry pipeline |
| Backups | PARTIAL | Procedure is documented. A restore was not executed |
| Hosting provider | NOT STARTED | Not selected |

## Verdict inputs

Live Google, real consent text, a built container, and multi-gigabyte transfers are still open. The automated suite on this branch is the evidence for every COMPLETE row.
