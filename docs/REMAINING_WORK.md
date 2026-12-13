# Remaining Work

Based on audit of commit `31d403d`. See `docs/FULL_SYSTEM_AUDIT.md`.

## P0 — Critical

### P0-1 Live end-to-end verification with synthetic data
- **Issue:** No Drive/Sheets code path has run against real Google.
- **Why:** Everything else depends on it.
- **Files:** `src/server/google/*`, `src/server/submissions.ts`.
- **Fix:** Use a staging Google account/sheet copy with the folder structure; run 1 video, many videos, a ZIP, a PDF.
- **Depends on:** OAuth credentials (never commit them).
- **Test:** Files land in `Incoming Videos/SUB-…`, the SUBMISSIONS row matches, and Approved/Rejected stay untouched.
- **Done:** A recorded run, with results appended to the audit.

### P0-2 Persist consent server-side
- **Issue:** The checkbox is client-only; `consent_accepted_at` is never written.
- **Files:** `submission-form.tsx`, `api/submissions/route.ts`, `db.ts`, `google/submit.ts`.
- **Fix:** Send consent flag plus text version with `create`; reject if absent; store the timestamp, version, and Submission ID in DB and Sheet. Legal wording is for human review — do not rewrite it.
- **Test:** API call without consent → 400; accepted → stored.
- **Done:** Each submission has a consent version and timestamp.

### P0-3 Same-name file handling
- **Issue:** `findChildFile` skips an upload for a different file with the same name (ZIP path); the chunk path creates duplicates.
- **Files:** `google/submit.ts`, `api/uploads/[id]/route.ts`, `uploads/sessions.ts`.
- **Fix:** One policy: skip only if name and size match; otherwise suffix with a counter. Key idempotency on a client file ID.
- **Test:** Two different files with the same name both land.
- **Done:** No silent data loss.

## P1 — Required before real researchers

### P1-1 VIDEO INVENTORY and DOCUMENT INVENTORY tabs
- **Issue:** Not implemented; `VIDEO INVENTORY` is wrongly in `PROTECTED_TABS`; the Drive-ID cell overflows at about 1,300 files.
- **Files:** `google/config.ts`, `google/submit.ts`.
- **Fix:** Create the tabs on demand (not existing ones), one row per file (ID, name, size, type, status, Drive ID, link, timestamp), upserted by Submission ID + File ID; use batch writes for quota.
- **Test:** 300-file mock → 300 rows, with no duplicates on retry.
- **Done:** Inventory matches Drive.

### P1-2 Retry for failed Sheets sync
- **Issue:** `sync_jobs` rows are never processed.
- **Fix:** Retry on finalize/next request or via a scheduled endpoint protected by a secret. Idempotent upserts.
- **Test:** Fail Sheets, then recover; one row.
- **Done:** `syncPending` is cleared automatically.

### P1-3 Hosting and durable state
- **Issue:** No hosting config; SQLite and the tmpdir lock are local; ZIP path needs a long-running server.
- **Fix:** Choose a persistent-disk Node host (or move state to hosted Postgres); add `engines`, health check, backups, and rollback notes.
- **Test:** Restart mid-upload and resume.
- **Done:** Documented, tested deployment.

### P1-4 Concurrency safety
- **Issue:** The size limit check reads Drive then uploads; the Sheets upsert is read-then-write; tab creation is check-then-act.
- **Fix:** Reserve bytes in the DB transactionally; serialize Sheets writes per submission.
- **Test:** Parallel submissions at the limit.
- **Done:** The limit cannot be exceeded.

### P1-5 Abuse protection
- **Issue:** Public endpoints, in-memory limiter, spoofable `X-Forwarded-For`, missing Origin allowed.
- **Fix:** Trusted-proxy IP, shared limiter, require Origin, optional CAPTCHA, cleanup of abandoned empty folders.
- **Done:** Tests for each.

### P1-6 Dependency fix
- **Issue:** zod <4.6.6 advisory.
- **Fix:** Upgrade to zod 4.x and adapt schemas.
- **Test:** `npm audit` clean; the tests pass.

## P2 — Important

- Google API backoff on 429/5xx and token-expiry handling (`google/*`).
- ZIP end-to-end fixture tests: traversal, bomb, nested, malformed, ZIP64, too many entries (`tests/`).
- Browser tests for hundreds of files, mobile layout, refresh recovery.
- Resume for ZIP uploads, or document the limit in the UI.
- Decide the subfolder layout (`Videos/Dataset/Documents`) and whether the original ZIP should be kept.
- Logging and error monitoring; CSP header; remove `X-Powered-By`.
- Update stale docs (`FINAL_IMPLEMENTATION_AUDIT.md`, `AGENTS.md` mojibake).

## P3 — Optional

- Confirmation email to the researcher.
- Magic-byte checks for video/PDF types.
- Reviewer-facing README on locating submissions.
