# Implementation status

Production-readiness work on `cursor/production-readiness-e680` is tracked in `docs/IMPLEMENTATION_CHECKLIST.md`. Audit fixes on `cursor/pr2-audit-fixes-e680` are described in `docs/UPLOAD_STAGING.md` and the remediation section of `docs/PR2_INDEPENDENT_AUDIT.md`.

This follows the proposed design in `docs/UPDATED_SYSTEM_ARCHITECTURE.md`, `docs/UPDATED_DATABASE_SCHEMA.md`, `docs/IMPLEMENTATION_ROADMAP.md`, `docs/STORAGE_PROVIDER_DESIGN.md`, and `docs/API_AND_DATASET_ACCESS_DESIGN.md`.

Decisions use the recommendation column in the architecture document. Consent wording is still the placeholder row. Production create is rejected while that placeholder is current (`PETLENS_ENV=production`). Additional notes stay required.

## What the code does

- PostgreSQL schema migrations `0001` through `0011`, applied by `npm run db:migrate`. The running app uses `petlens_app`. Migrations use `DATABASE_MIGRATE_URL`.
- Submission create allocates `PL-YYYY-NNNN`, stores a hashed upload token, and writes `consent_records` in the same transaction. The request must include `consentAccepted: true` and the SHA-256 of the current consent text. The token is returned once.
- Each file uses a `client_file_key`. Two files with the same original name get two rows and two stored names (`VID-` / `DOC-` / `ARC-` prefix). Drive upload does not skip a file because another file already has the original name.
- Upload reservations update `reserved_bytes` and `stored_bytes` in a transaction, and a daily byte counter. Expired sessions release the reservation.
- The Drive session URL is encrypted in `upload_sessions.provider_state_enc`. It is not returned to the browser.
- State-changing requests require a matching `Origin`. `X-Forwarded-For` is ignored unless `PETLENS_TRUST_PROXY=1`.
- New submission folders are `PL-YYYY-NNNN/{Videos,Dataset,Documents}` under the existing incoming-videos folder. An accepted ZIP is also stored under `Dataset`. A rejected archive is not stored.
- Finalize is idempotent. A failed Sheets write is recorded in `sheet_sync_state` and queued. Inventory tabs are `VIDEO INVENTORY`, `DOCUMENT INVENTORY`, `DOG INVENTORY`, `DOG ENTRIES`, and `ARCHIVE INVENTORY`. A second sync updates the `SUBMISSIONS` row for the same public id. `OWNER DATA`, `DOG DATA`, `CONSENT`, `RESPONSES`, and `BATCH SUBMISSIONS` are not written.
- Dog entries are provisional. A claimed Dog ID becomes a match candidate and is not linked until an administrator confirms it.
- `/admin` reads an allowlisted session. Google ID tokens are checked when an `idToken` is sent. Development login requires `PETLENS_ADMIN_DEV_LOGIN=1` and is refused in production. Search, review, failed-job retry, and CSV/JSON export are on that page. Review and retry require the CSRF token.
- `/api/v1` lists videos, exports CSV without researcher name or email unless the token has `pii:read`, and issues HMAC download paths. `/files/:token` streams from Drive only when Google credentials are configured.
- `clients/python/petlens_dl.py` calls that API and does not read Google credentials.
- `npm run worker` loops until SIGTERM, returns jobs locked longer than 15 minutes to the queue, and retries a failed Sheets job. `Dockerfile` builds the standalone web server and installs `ffmpeg`. The worker command is not inside that image. Docker is not installed in this workspace, so the image was not built.

## What was not verified

- No live upload to the petlens.app@gmail.com Drive account or the PetLens spreadsheet. On 15 Dec 2026 the five Google names were bound in App Secrets, and the workspace process still had all five unset. The read-only check made no Google call.
- A 500-row reservation in `tests/scale/batch.test.ts` finished in 945 ms with a 10 MB heap delta. No 500-file browser session, no multi-GB upload, and no production load test.
- The single-request Drive PUT used for a whole file still does not resume an interrupted transfer. Chunked uploads resume from the last confirmed byte while the server session exists.
- ffprobe metadata records the tool version when `ffprobe` is installed. It does not rewrite the original file. A full probe of a Drive object needs the file on disk and live Drive.
- Google sign-in, OAuth production status, Drive quota, and MFA are not configured in this environment.
- Placeholder consent text is not legal wording. Do not send real researcher traffic until PetLens supplies the approved text.
