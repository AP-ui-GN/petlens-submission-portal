# PetLens Submission Portal — Full System Audit

Audited commit: `31d403d` (origin/main). Method: source inspection, `npm ci`, typecheck, lint, tests, production build, `npm audit`, and a `next start` smoke test with curl. No Google credentials were available, so **nothing was verified against live Google Drive or Sheets**. Every Google statement below is code inspection or mocked-test evidence only. No application code was changed.

## A. Executive summary

**Works (verified):** the site builds and serves (`/` returns 200); typecheck, lint, and 29/29 mocked tests pass. Security headers are present. API fails closed with 503 when Google is not configured. Cross-origin POST to `/api/uploads` returns 403.

**Works by code inspection / mocks only:**
- Server-side Drive folder `SUB-<12hex>` created under `Petlens Dataset / 01 - Incoming Videos` (existing folders are located, never created; missing folders throw).
- Non-ZIP files use a chunked (≤2 MB) resumable flow with a SQLite upload session and byte-accurate progress.
- ZIPs are streamed to temp via busboy, checked for magic bytes, then inspected and extracted with yauzl (path traversal, absolute paths, encrypted entries, symlinks, ratio, entry count, depth, expanded bytes). Temp is cleaned in `finally`.
- Finalize writes one SUBMISSIONS row (`Received`/`Partial`) and records a `sync_jobs` row if Sheets fails.

**Does not work / missing:**
- No `VIDEO INVENTORY` or `DOCUMENT INVENTORY` tabs; per-file Drive links are not recorded. A single cell holds Drive IDs (would hit Sheets' 50,000-char cell limit at roughly 1,300 files).
- Consent is a client-side checkbox only. It is not sent to the server, and its version and timestamp are not stored. The SQLite `submissions` table (with `consent_accepted_at`) is never written.
- `sync_jobs` are never retried.
- No `Videos/Dataset/Documents` subfolders (files go directly in the submission folder; ZIP entries keep their relative paths).
- Duplicate-filename handling is inconsistent (see Security/Reliability).

**Ready for real submissions?** No. **Verdict: DEVELOPMENT READY.** Core flow is credibly implemented, but live Google verification, consent persistence, inventory tabs, and a durable DB for the hosting target are all outstanding.

Top risks: (1) never run against live Google; (2) consent not recorded; (3) SQLite is a local file and is lost on serverless/ephemeral hosts; (4) same-name file collision silently loses data on the ZIP path; (5) the limit check and Sheets writes are not atomic.

## B. Architecture map

| Layer | Implementation |
|---|---|
| Frontend | Next.js 16.5.1 / React 19 single page, `src/components/submission-form.tsx`. Researcher info → file selection (dropzone, client-side ZIP listing) → consent → submit. Sends files one at a time, retries only failed files, keeps submission ID in `sessionStorage`. |
| API | `POST /api/submissions` (JSON `check`/`create`/`finalize`, multipart for ZIP); `POST/GET /api/uploads`; `PUT /api/uploads/[id]` (chunk with `Content-Range`). |
| Drive | OAuth refresh token (server env), REST via fetch. Resumable session URL stays server-side. |
| Sheets | SUBMISSIONS tab upserted by Submission ID (read column A, then PUT or append). |
| Database | `node:sqlite` file (`data/petlens.sqlite`): `submissions` (unused), `files`/upload sessions, `sync_jobs`. |
| Hosting | None configured (no `engines`, no vercel/Docker config). `docs/DEPLOYMENT.md` only. |
| Notifications | None (no email to researcher). |

**Authoritative sources (actual):** Drive = files. Sheets SUBMISSIONS row = submission record (recomputed from Drive listing at finalize). SQLite = upload-session state only, not synchronized with Sheets.

## C. Workflow verification

| Stage | Source | Status | Evidence |
|---|---|---|---|
| Website loads | `/` | PASS | curl 200, build OK. Mobile layout not visually tested. |
| Researcher info | `submission-form.tsx`, zod `record` | PARTIAL | Validation by code/tests; no browser test. |
| File selection | form + `research-files.ts` | PARTIAL | Extension-based allowlist (video mp4/mov/avi; docs pdf/doc/docx/txt/csv/xls/xlsx/ppt/pptx; zip). Not tested with hundreds of files in a browser. |
| Upload init | `POST /api/submissions intent=create` | PARTIAL | Folder creation mocked only. Creates the folder up front, so abandoned submissions leave empty folders. |
| Validation | route + `limits.ts` | PARTIAL | Size and extension only; no MIME/content check except ZIP magic. |
| File upload | `/api/uploads`, `/api/uploads/[id]` | PARTIAL | Mocked; real Drive not tested. |
| Drive storage | `google/submit.ts`, `ranges.ts` | NOT TESTED (live) | Incoming Videos placement verified by code only. |
| DB recording | `uploads/sessions.ts` | PARTIAL | Upload sessions persist; no per-submission or per-file Drive record. |
| Sheets sync | `finalizeSubmission` | PARTIAL | One row, no inventories, failure queued but never retried. |
| Finalization | `intent=finalize` | PARTIAL | Counts come from the Drive listing (good); not idempotency-keyed beyond upsert by ID. |
| Confirmation | form | PARTIAL | Shows `syncPending` if Sheets failed. |

## D. Feature audit

| Feature | Status | Evidence |
|---|---|---|
| Unique submission ID | PARTIAL | `SUB-<12 hex>` random; collisions not checked, but Drive folder name ≈ ID. |
| Byte-accurate progress | PARTIAL | Chunk offsets / XHR progress implemented; unit-tested math only. |
| Streaming (no whole-file buffering) | PARTIAL | ZIP streamed by busboy; chunk path buffers ≤2 MB per request (acceptable). |
| True resume | PARTIAL | Chunk path resumable via session offset (24 h expiry). ZIP path is a single stream, no resume (documented). |
| Retry only failed files | PASS (mocked) | `independent uploads` tests. |
| ZIP safety | PARTIAL | Code reviewed: traversal, absolute, encrypted, symlink, unsupported method, ratio, count, depth, expanded bytes vs remaining allowance, nested sharing the same budget. Unit tests cover helpers; no end-to-end malicious-fixture run. ZIP64 supported by yauzl but untested. |
| Original ZIP retained | FAIL (by design) | ZIPs are extracted and entries uploaded; the original archive is not stored. Confirm that this is intended. |
| Temp cleanup | PARTIAL | `finally` removal in code. |
| Idempotent reservations | PARTIAL | Key `${submissionId}:${name}:${size}`; two different files with same name+size collide. |
| Duplicate filenames | FAIL | ZIP path `findChildFile` skips upload when a same-named file exists → different file reported as uploaded. Chunk path creates a duplicate-named Drive file. |
| Sheets inventories | FAIL | Tabs absent. `VIDEO INVENTORY` is in `PROTECTED_TABS`, conflicting with the requirement. |
| Consent recorded | FAIL | Client checkbox only. |
| Rate limiting | PARTIAL | In-memory per process, keyed by spoofable `x-forwarded-for`. |
| Origin check | PARTIAL | Foreign origin → 403 (verified), but a missing Origin header is allowed. |
| Auth for admin | NOT APPLICABLE | No admin endpoints. |
| Email notifications | FAIL | Not implemented. |
| Auto approve/reject | PASS | None exists; all stays in Incoming. |

## E. Integration audit

- **Google Drive:** PARTIAL (code only). Correct parent lookup and fail-on-missing. No retry or backoff on 429/5xx. Drive range handling defaults to `end+1` if a 308 omits `Range`. File IDs are not persisted anywhere except the Sheet ID cell. Byte-limit check reads Drive, then uploads (race).
- **Google Sheets:** PARTIAL. Existing tabs untouched. Header/tab creation is check-then-act, and the row upsert reads column A then writes (race). Failure → `sync_jobs`, never retried.
- **Database:** PARTIAL. Local SQLite survives a process restart but not an ephemeral filesystem. No migrations, no backups, and no transactions beyond what `node:sqlite` provides.
- **Hosting:** NOT READY. No config. ZIP path needs a long-running Node server (`maxDuration=300`); SQLite and the tmpdir lock need a persistent disk.
- **Email:** not implemented.
- **Consent records:** FAIL (see above).

## F. Security audit

- **High — Consent not persisted/enforced server-side.** A direct API call bypasses the checkbox; no evidence of acceptance. Fix: send consent text version + accept flag with `create`; store in DB and Sheets.
- **High — Same-name data loss on the ZIP path** (silent integrity failure). Fix: deterministic unique naming or compare size/hash.
- **High — `npm audit`: zod <4.6.6** (GHSA-mrhx-c7xc-m3w5, memory exhaustion on oversized collections). Practical exposure low (small request schemas); upgrade to 4.x or constrain input sizes.
- **Medium — Unauthenticated public endpoints with no CAPTCHA;** anyone can create Drive folders and consume quota. Rate limiter is per-process and bypassable via spoofed `X-Forwarded-For`.
- **Medium — No server-side content validation** for non-ZIP files (extension only); missing Origin allowed.
- **Medium — Races:** total size limit and Sheets upsert are not atomic across overlapping requests (lock is a tmpdir directory, per host only).
- **Low:** `X-Powered-By` header exposed; no CSP observed (only nosniff, no-referrer, DENY frames); stale docs (`FINAL_IMPLEMENTATION_AUDIT.md` says there is no database/consent); mojibake in `AGENTS.md`.
- **Good:** secrets read only from env, `.env*` gitignored, Drive session URLs and tokens stay server-side, error responses are generic.

## G. Performance and scalability

- Chunks ≤2 MB per request suit serverless body limits; browser sends one file at a time, so browser memory is bounded.
- Default limits: 1 GiB/file, 8 GiB/submission, 2000 ZIP entries. 8 GiB through 2 MB chunks is ~4,000 requests per submission, which is feasible but unmeasured, and rate limits (600/min per IP) would throttle a ~600 MB/min ceiling.
- ZIP extraction uses temp disk up to the expanded limit (8 GiB) per concurrent ZIP; multiple simultaneous large ZIPs can exhaust disk.
- Hundreds of files: Drive listing is paginated at 1000 in finalize; the single Drive-ID cell breaks at ~1,300 files.
- Realistic supported size is unproven; no load test was run.

## H. Testing results

| Command | Result | Type |
|---|---|---|
| `npm ci` | OK | n/a |
| `npm run typecheck` | PASS | static |
| `npm run lint` | PASS | static |
| `npm test` | PASS, 29/29 | **mocked** (no live Google) |
| `npm run build` | PASS | build |
| `npm audit --omit=dev` | 1 high (zod) | |
| `next start` smoke | `/`=200; check→503 (Google not configured); foreign-origin upload→403; GET uploads→200 empty | local, real HTTP |

**Not run:** live Drive/Sheets, browser/mobile UI, hundreds-of-files test, large-video test, malicious-ZIP fixtures end-to-end, concurrency test, restart/recovery test. Those requirements remain NOT TESTED.

## I. Missing functionality

VIDEO/DOCUMENT INVENTORY tabs; server-side consent record with version and timestamp; retry worker for `sync_jobs`; Drive file IDs/links per file; Videos/Dataset/Documents subfolders (or a documented decision to skip them); researcher confirmation email (optional); duplicate-name policy; hosting config and persistent DB; cleanup of abandoned folders; backoff on Google errors; CSP; DB backups.

## J. Production readiness decision

**DEVELOPMENT READY.** The architecture matches the intended simple workflow and the earlier critical gaps (no Incoming placement, whole-file buffering, no persistence) have been addressed in code. However, nothing has been proven against live Google, consent is not recorded, inventories are absent, and the deployment target and persistent storage are undefined. It becomes STAGING READY after the P0/P1 items in `REMAINING_WORK.md` plus a live end-to-end run with synthetic data.

## K. Required environment variables

| Variable | Purpose | Required | Secret |
|---|---|---|---|
| `GOOGLE_OAUTH_CLIENT_ID` | OAuth client | Yes | No |
| `GOOGLE_OAUTH_CLIENT_SECRET` | OAuth client | Yes | **Yes** |
| `GOOGLE_OAUTH_REFRESH_TOKEN` | Token for petlens.app@gmail.com | Yes | **Yes** |
| `GOOGLE_SHEET_ID` | "Data - PETLENS FORM" | Yes | No |
| `PETLENS_DB_PATH` | SQLite path (default `data/petlens.sqlite`) | No | No |
| `UPLOAD_MAX_FILE_BYTES` / `UPLOAD_MAX_SUBMISSION_BYTES` / `UPLOAD_MAX_ARCHIVE_ENTRIES` / `UPLOAD_MAX_ARCHIVE_EXPANDED_BYTES` / `UPLOAD_MAX_COMPRESSION_RATIO` / `UPLOAD_MAX_ARCHIVE_DEPTH` / `UPLOAD_BATCH_SIZE` | Limits (defaults 1 GiB, 8 GiB, 2000, 8 GiB, 100, 3, 1) | No | No |

Set all in the hosting environment, never in the repo.

## L. Answers to the 17 questions

1. Website working? **PASS** (build + HTTP 200; mobile not tested)
2. Submission workflow working? **PARTIAL** (mocked only)
3. Hundreds of files? **NOT TESTED** (design supports it; inventory/ID cell fails ~1,300)
4. Large videos safe? **PARTIAL** (chunked resumable; not tested live)
5. ZIP validation? **PARTIAL** (thorough code, no end-to-end fixtures)
6. Drive receives files? **NOT TESTED**
7. Correct Incoming folder? **PARTIAL** (code/mocks)
8. Sheets receives records? **NOT TESTED**
9. Videos/documents inventoried individually? **FAIL**
10. Persistent DB? **PARTIAL** (local SQLite, upload sessions only)
11. Interrupted uploads recover? **PARTIAL** (chunks yes; ZIP no)
12. Retries safe? **PARTIAL** (same-name collisions)
13. Duplicate-submission protection? **PARTIAL** (upsert by ID; no idempotency on create)
14. Consent recorded? **FAIL**
15. Secure? **PARTIAL**
16. Hosting suitable? **FAIL** (none defined; SQLite/tmp assumptions)
17. Remaining: see `REMAINING_WORK.md`.

**Top five tasks, in order:** (1) live synthetic end-to-end test on a staging Google account; (2) persist consent server-side; (3) add VIDEO/DOCUMENT INVENTORY tabs with per-file Drive IDs/links and fix the same-name policy; (4) choose hosting + durable DB and implement `sync_jobs` retry; (5) abuse protection (shared rate limit/CAPTCHA) and the zod upgrade.

**Recommendation:** continue development; do not deploy yet.
