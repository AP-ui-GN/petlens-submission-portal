# PetLens Implementation Roadmap (Proposal)

**Status: PROPOSED. No phase has started.** This is the plan produced in Phase 0 (documentation only). Companion documents: `docs/UPDATED_SYSTEM_ARCHITECTURE.md`, `docs/UPDATED_DATABASE_SCHEMA.md`, `docs/STORAGE_PROVIDER_DESIGN.md`, `docs/API_AND_DATASET_ACCESS_DESIGN.md`. Audit sources: `docs/FULL_SYSTEM_AUDIT.md` and `docs/REMAINING_WORK.md` (items P0-1 to P3 are referenced below).

Baseline: `main` at `9bebdef`; application code as audited at `31d403d`. Re-verified in Phase 0: none of the audit findings has been fixed.

## 1. Phase order and why it differs from the brief

The brief's eight phases are kept, with these dependency-driven changes (approval item D2):

| Change | Reason |
|---|---|
| The **production database, migrations and a staging host skeleton move into Phase 1** (brief: Phase 4) | Server-side consent, idempotency, concurrency safety and upload recovery (all Phase 1 items in the brief) cannot be built reliably on a per-host SQLite file. Building them twice (SQLite then Postgres) wastes effort |
| **Storage abstraction and the Drive adapter are Phase 2, before identity** (brief: Phase 3, after identity) | Drive has never been tested live (P0-1). The riskiest unknowns (OAuth scope, quota, token lifetime, resumable behaviour) are cheapest to discover early. Identity work (Phase 3) then writes to `storage_objects`, which must already exist |
| **Dog/Video identity and metadata is Phase 3** (brief: Phase 2) | Needs the Postgres schema (Phase 1) and the storage object record (Phase 2) |
| **Sheets synchronization, inventory tabs, technical metadata, ZIP worker are Phase 4** (brief: Phase 4 included DB; inventories were Phase 1) | Inventory tabs are keyed by Video ID and Document ID, which do not exist until Phase 3. The brief's "add individual document and video inventories" in Phase 1 therefore cannot be done without inventing temporary IDs. Phase 1 instead fixes the same-name data-loss defect and records every file individually in the database |
| Phases 5 to 8 unchanged | Dashboard needs Phases 1 to 4; exports and API need the dashboard's auth and roles |

**Gate:** no real researcher traffic before the end of Phase 4 plus a live staging pass (Phase 8's live tests can start earlier for Drive and Sheets; see Phase 2 and 4 definitions of done).

```mermaid
flowchart LR
  P1[1 Foundation and integrity] --> P2[2 Storage + Drive]
  P1 --> P3[3 Dog and Video identity]
  P2 --> P3
  P3 --> P4[4 Worker, Sheets, inventories]
  P2 --> P4
  P4 --> P5[5 Admin dashboard]
  P1 --> P5
  P5 --> P6[6 Exports, API, Python]
  P4 --> P7[7 Security and performance]
  P5 --> P7
  P6 --> P7
  P7 --> P8[8 Staging and production]
```

## 2. Audit finding to phase map

| Audit item | Finding | Phase |
|---|---|---|
| P0-1 | No live end-to-end verification | 2 (Drive smoke), 4 (Sheets), 8 (full) |
| P0-2 | Consent not persisted server-side | 1 |
| P0-3 | Same-name file handling / silent skip | 1 (fix), 3 (separate Video IDs) |
| P1-1 | VIDEO INVENTORY and DOCUMENT INVENTORY tabs | 4 |
| P1-2 | Failed Sheets sync never retried | 4 (the Postgres state in 1) |
| P1-3 | Hosting and durable state | 1 (Postgres, staging skeleton), 8 (production) |
| P1-4 | Concurrency safety | 1 (atomic reservation), 7 (tests) |
| P1-5 | Abuse protection | 1 (Origin, trusted IP, upload token), 7 (Turnstile, quotas, tests) |
| P1-6 | Dependency fix (zod advisory) | 1 |
| P2 | Google backoff and token expiry | 2 |
| P2 | ZIP end-to-end fixtures | 4 |
| P2 | Browser tests (hundreds of files, mobile, refresh) | 3 and 7 |
| P2 | ZIP resume or documented limit | 4 (chunked ZIP) |
| P2 | Subfolder layout and keeping original ZIP | 2 (decision D5/D6) |
| P2 | Logging, CSP, `X-Powered-By` | 1 (CSP, header), 8 (monitoring) |
| P2 | Stale docs | 1 |
| P3 | Confirmation email | 3 or 8 (decision D12) |
| P3 | Magic-byte checks | 3 |

## 3. Cross-cutting rules for every phase

- Each phase is its own branch and pull request(s); nothing merges to `main` without approval.
- Existing tests (29) must keep passing; new behaviour gets tests, including Postgres integration tests (a real Postgres in CI, not mocks) from Phase 1 on.
- Migrations are forward-only, reviewed, and tested on a copy; no destructive migration.
- Never run development or tests against production Google resources; use the test Google account and a test Drive and Sheet.
- Do not touch the existing Drive folders `01` to `07` other than writing into `01 - Incoming Videos`, and do not touch the existing sheet tabs `OWNER DATA`, `DOG DATA`, `CONSENT`, `RESPONSES`.
- Each phase ends with a short report listing what is verified live versus mocked.

---

## Phase 1: Foundation and critical integrity

**Goal:** a durable database, server-side consent, safe identity of uploads, no silent data loss, closed critical security gaps.

**Tasks**
1. Add PostgreSQL access (`pg`), a migrations runner, and roles (`petlens_migrator`, `petlens_app`, `petlens_readonly`). Migrations 0001 to 0003 (see schema doc).
2. Replace `src/server/db.ts` and the SQLite session store with Postgres. Remove `node:sqlite` use; update `PETLENS_DB_PATH` to `DATABASE_URL` in `.env.example` and `docs/DEPLOYMENT.md`.
3. Submission create: idempotency key, researcher and organization upsert, `PL-YYYY-NNNN` allocation, **upload token (hashed)** returned once; the browser stores it instead of relying on the Submission ID.
4. **Server-side consent:** `consent_versions` (text supplied by PetLens; a placeholder row only until then), `consent_records` written in the create transaction; create is rejected without a current consent version. Remove reliance on the client-only checkbox.
5. **Same-name safety:** idempotency key becomes a browser-generated `client_file_key` (UUID per selected file); replace the `submissionId:name:size` key; remove the silent skip in the ZIP path (`findChildFile`): a name collision now yields a distinct stored name, never a skip. (Full `VID-` naming comes in Phase 3; Phase 1 uses a unique per-file suffix.)
6. **Atomic size accounting** (`reserved_bytes` / `stored_bytes`) replacing the filesystem lock and Drive re-read.
7. **Upload recovery:** persistent `upload_sessions` with status and offset; session expiry job stub; resume after server restart.
8. **Idempotent finalize.**
9. Security: upgrade `zod` to a patched 4.x (migrate schemas), require `Origin` on state-changing requests, trusted-proxy client IP, add CSP, disable `X-Powered-By`, encrypt the stored Drive session URL.
10. Minimal staging host skeleton: Dockerfile, `output: standalone`, health endpoints (`/api/health`, `/api/health/ready`), managed Postgres (staging), secrets configured outside the repo.
11. Fix stale statements in `docs/FINAL_IMPLEMENTATION_AUDIT.md`, `docs/PHASE_1.md`, `AGENTS.md`.

**Dependencies:** none (first phase). Needs decisions D1, D3, D9, D11 (consent text can follow, but the table and flow cannot).

**Existing files touched:** `src/server/db.ts`, `src/server/submissions.ts`, `src/server/uploads/{sessions,lock,incoming,temp}.ts`, `src/server/rate-limit.ts`, `src/server/google/submit.ts`, `src/server/google/config.ts`, `src/app/api/submissions/route.ts`, `src/app/api/uploads/route.ts`, `src/app/api/uploads/[id]/route.ts`, `src/lib/upload-session.ts`, `src/lib/researcher.ts`, `src/components/submission-form.tsx` (consent text from server, `client_file_key`, token), `next.config.ts`, `package.json`, `.env.example`, `docs/DEPLOYMENT.md`.

**New files (expected):** `migrations/0001_*.sql` to `0003_*.sql`, `src/server/db/{pool,migrate,tx}.ts`, `src/server/services/{submissions,consent,uploads}.ts`, `src/server/security/{origin,client-ip,token}.ts`, `src/app/api/health/route.ts`, `src/app/api/health/ready/route.ts`, `Dockerfile`, `tests/integration/*`.

**Testing:** Postgres integration tests for create idempotency (double submit), consent required and recorded with server time, concurrent reservations near the byte limit (no overshoot), two same-named different files both kept, resume after restart (kill and restart), finalize twice; unit tests for Origin rules and IP extraction; existing 29 tests migrated; `npm audit` clean for high severity; header test for CSP.

**Definition of done:** all of the above pass in CI against Postgres; no SQLite code remains; consent record exists for every created submission; no code path skips a file silently; staging host runs the app with health checks; `npm run typecheck`, lint, tests and build pass; documented in the phase report.

**Risks:** zod 3 to 4 migration breaking validation schemas (mitigate: schema tests first); consent text is not yet supplied by PetLens (mitigate: placeholder flagged non-production, block go-live on D11); host choice unresolved (D9) delays the staging skeleton.

---

## Phase 2: Storage abstraction and Google Drive

**Goal:** all file handling goes through `StorageProvider`; Drive adapter verified live on a test account.

**Tasks**
1. Define `StorageProvider`, `StorageService`, naming rules; migration 0003 completion (`storage_containers`, `storage_objects`).
2. Implement adapters: `google-drive`, `local-fs`, `memory`; extract Drive code from `google/submit.ts` and reuse `google/ranges.ts`.
3. Folder model: `PL-YYYY-NNNN/{Videos,Dataset,Documents}`, parent located by configured folder ID, never created or renamed; `storage_containers` unique per `(submission, kind)`.
4. Resumable upload via the interface; integrity (size, browser MD5 against Drive `md5Checksum`); retry with backoff and jitter; token-expiry handling and health check; global daily byte budget.
5. Reconciliation (`findByTags`) for the crash window.
6. Shared **contract test suite** across adapters.
7. **Live Drive smoke test** on a dedicated test Google account and test folder tree (decisions D13: OAuth Production status, scope, quota).

**Dependencies:** Phase 1 (Postgres, `upload_sessions`). Can start the interface and the memory/local adapters during Phase 1.

**Files:** touched: `src/server/google/{submit,config,ranges}.ts`, `src/server/uploads/*`, `src/server/submissions.ts`; new: `src/server/storage/{provider,service,naming}.ts`, `src/server/storage/adapters/*.ts`, `tests/storage/contract.test.ts`, `docs/` runbook for OAuth setup.

**Testing:** contract suite passes for memory, local-fs, and (staging) Drive; chunk out-of-order and repeated chunk; interruption and resume; MD5 mismatch; expired session; simulated 429/5xx; crash between Drive done and DB commit; duplicate names; large (multi-GB) file on staging.

**Definition of done:** no application module outside `src/server/storage/adapters/google-drive.ts` imports Google Drive code or reads a Drive ID; live Drive upload, resume, verify, and download verified on the test account and recorded; Drive scope decision made; limits assumed in the docs confirmed or corrected.

**Risks:** the full `drive` scope may be required and needs OAuth verification (review lead time); refresh token expiry in Testing mode; Drive quota/account storage; the live behaviour may differ from documentation (that is why this phase is early).

---

## Phase 3: Dog and Video identity, metadata, researcher UX

**Goal:** persistent Dog/Video/Document IDs, per-recording metadata with unknown values, the extended form.

**Tasks**
1. Migrations 0004 and 0005: reference tables (values supplied by PetLens), `dogs`, `dog_entries`, `dog_match_candidates`, `videos`, `documents`, `archives`.
2. Identity service: ID allocation, provisional dog per entry, unverified claimed Dog ID creating a candidate (no information leaked), nullable video-to-dog assignment.
3. Per-video metadata with `field_status` handling; effective permission inheritance.
4. Stored names become `VID-/DOC-` prefixed; `storage_objects` linked to videos and documents.
5. Researcher UX per the architecture doc: dog panel, global dropzone, Unassigned bucket, bulk assignment, per-dog defaults with per-video overrides, supporting documents, consent and permission step, final review, confirmation with `PL-` ID. Split `submission-form.tsx`.
6. Optional CSV metadata import (D16). Magic-byte checks for videos and PDFs (P3). Confirmation email if approved (D12).
7. Duplicate hints within a researcher's own submission; cross-researcher duplicates stay admin-only.

**Dependencies:** Phases 1 and 2.

**Files:** touched: `src/components/submission-form.tsx`, `src/lib/{research-files,upload-session,upload-progress,zip-directory,archive-path,researcher,notes}.ts`, `src/app/api/submissions/route.ts`, `src/app/api/uploads/*`; new: `migrations/0004_*.sql`, `0005_*.sql`, `src/server/services/{identity,videos,documents}.ts`, `src/components/{dog-panel,file-table,consent-step,review-step}.tsx`, `src/lib/metadata-csv.ts`, `tests/identity/*`, `tests/e2e/*`.

**Testing:** a submission with two dogs and five videos yields the expected IDs and rows; one dog across two submissions (admin link in a test fixture); same filename twice; all-unknown metadata accepted; unassigned videos accepted and flagged; ID never reused after a rolled-back transaction; unit tests for `field_status` constraints; browser tests with several hundred files (virtualization, bulk assign, mobile width, refresh recovery); accessibility checks.

**Definition of done:** the examples in the schema document can be reproduced from a real submission; no field is stored twice; unknowns are submittable and distinguishable from not-provided; the form stays responsive with 500 selected files; two-step feel preserved (decision on step count reviewed with PetLens).

**Risks:** UX complexity (mitigated by bulk assignment, defaults, collapsed table, optional CSV import); PetLens must supply controlled vocabularies and usage-permission codes; browser MD5 cost on large files.

---

## Phase 4: Worker, Sheets synchronization, inventories

**Goal:** background processing and a reliable reporting mirror.

**Tasks**
1. Worker service from the same image; job queue (`pg-boss` or in-schema jobs; D2b); handlers `sheets.sync`, `video.probe`, `archive.extract`, `storage.reconcile`, `storage.verify`, `upload.expire`.
2. Migration 0006: `video_technical_metadata`, `sheet_sync_state`, version-bump triggers.
3. Sheets mirror: four new tabs; level-triggered sync; batched `batchUpdate`/append by stable ID; managed columns only; advisory lock; backoff; visible `sync_state`. Remove `VIDEO INVENTORY` from `PROTECTED_TABS`. Existing four tabs never written.
4. ffprobe extraction (read-only) with SHA-256 computation; `ffmpeg` in the image.
5. ZIP: chunked resumable upload as `archive`; worker extraction using the unchanged `extract-zip.ts`; per-entry accept/reject recorded; original ZIP kept (D5); multipart route behind a flag then removed.
6. Consistency job: database versus Drive versus Sheets report.
7. Confirm existing `DOG DATA` ID conventions (D14).

**Dependencies:** Phases 2 and 3 (Video/Document IDs, `storage_objects`).

**Files:** touched: `src/server/google/{submit,config}.ts` (Sheets code moves to `src/server/google/sheets-mirror.ts`), `src/server/uploads/extract-zip.ts` (reused unchanged), `Dockerfile`; new: `src/server/jobs/*`, `src/server/worker.ts`, `migrations/0006_*.sql`, `tests/sheets/*`, `tests/zip-fixtures/*`.

**Testing:** Sheets failure then recovery with no re-upload; duplicate-row prevention under two concurrent workers; update of an existing row; 500-row batch; human-added columns preserved; protected tabs untouched; ZIP fixtures (traversal, bomb, nested, malformed, ZIP64, too many entries, same-named entries, encrypted); ffprobe failure does not fail the submission; crash during extraction resumes; live Sheets test on the test spreadsheet.

**Definition of done:** killing Sheets access and restoring it leaves the mirror consistent without manual edits; the admin can see unsynced rows; technical metadata appears for a test video without modifying the original (hash equal before and after); live Sheets verified on the test sheet.

**Risks:** Sheets API quotas and cell limits (10 million cells per spreadsheet); worker memory/disk with large ZIPs; ffmpeg image size; Sheets contains PII (restrict sharing).

---

## Phase 5: Admin dashboard

**Goal:** authorized staff can review and find everything.

**Tasks**
1. Migration 0007: `admin_users`, sessions, `review_decisions`, views.
2. Google sign-in with allowlist, roles, MFA policy (D10); audit log write path for logins and actions.
3. `/admin` route group: overview, submissions, dogs (including duplicate-identity queue and link/undo), videos (all required filters and search), detail pages with technical metadata and permissions, audited single download and small-batch streaming, review workflow, storage-folder links.
4. Optional explicit "move file to 02/03/07" action (never automatic), with audit entry and reconciliation.
5. Keyset pagination and indexes verified with 100k-row synthetic data.

**Dependencies:** Phases 1 to 4.

**Files:** new: `src/app/admin/**`, `src/server/auth/*`, `src/server/services/{review,admin-queries}.ts`, `migrations/0007_*.sql`, `tests/admin/*`.

**Testing:** role matrix (each role versus each page and action); unauthenticated and disabled-user denial; review decision and audit atomicity; link/undo dog; no automatic file moves (assert no storage `move` call without explicit action); filter correctness; download authorization.

**Definition of done:** a reviewer can take a synthetic submission from `incoming` to `approved` or `rejected`; every action appears in `audit_events`; all brief-listed filters and counts work; no endpoint is reachable without a valid session and role.

**Risks:** Google sign-in setup (OAuth client, allowed domains, MFA enforcement is a Google account policy, not app code); scope creep in the UI.

---

## Phase 6: Dataset exports and access

**Goal:** CSV, JSON, manifests, authenticated API, Python client.

**Tasks:** migration 0008; token management; `/api/v1` endpoints; CSV and JSON exports (PII excluded by default, D17); signed file URLs with Range; manifest endpoint; concurrency and bandwidth limits; `petlens-dl` Python client; `access_grants` if needed.

**Dependencies:** Phase 5 (auth, roles, audit) and Phase 4 (SHA-256 for manifests).

**Files:** new: `src/app/api/v1/**`, `src/app/files/[token]/route.ts`, `src/server/services/exports.ts`, `src/server/auth/api-tokens.ts`, `migrations/0008_*.sql`, `clients/python/petlens_dl.py`, `tests/api/*`.

**Testing:** see API document section 12 (authorization matrix, token expiry and revoke, signed URL tamper/expiry, Range resume, CSV formula injection, cursor stability, PII exclusion, a Python client end-to-end test against staging).

**Definition of done:** a training machine with only `PETLENS_API_TOKEN` downloads and verifies a filtered set; revoking the token stops it within the token cache window (target: immediate); every download audited; no Google credential appears anywhere in the client.

**Risks:** server egress cost and bandwidth because Drive has no signed URLs (mitigation: per-token limits; a future object-storage adapter); long streams on a small host.

---

## Phase 7: Security and performance

**Tasks:** independent security review of auth, upload and download paths; Turnstile and per-email/per-IP quotas; global daily budget tested against Drive's cap behaviour; large-scale tests (several hundred files per submission, multi-GB files, concurrent researchers); recovery tests (kill web and worker mid-upload and mid-sync, restore Postgres from backup, advance sequences); backup and restore drill; dependency and secret scanning in CI; load test of dashboard queries; browser tests on mobile and slow networks.

**Dependencies:** Phases 4 to 6 (needs the real surface). Some tests (concurrency, recovery) should already be running from Phase 1 and are extended here.

**Definition of done:** documented results with numbers; no high or critical findings open; restore drill succeeded with the sequence-advance procedure; target concurrency met (target set with PetLens in advance, for example 20 simultaneous researchers).

**Risks:** Drive quotas surfacing only under load; test data volume and cost.

---

## Phase 8: Staging and production

**Tasks:** staging mirrors production (separate Google account, folders, sheet, Postgres, secrets); live Drive, live Sheets, synthetic end-to-end submissions including ZIPs and a large video; production configuration, domain, HTTPS, security headers; monitoring and alerts (failed uploads, sync backlog, token health, disk, error rate); backup verification; Google OAuth app to Production status with the minimum scope; storage quota upgrade for `petlens.app@gmail.com` or Workspace; nightly metadata export into `04 - Dataset Information` (optional); final production-readiness review and go/no-go with PetLens.

**Dependencies:** all prior phases.

**Definition of done:** a full synthetic submission passes in production configuration and appears in Drive (correct folder), database, dashboard, and Sheets; alerts verified by deliberately causing a failure; restore proven; the audit verdict re-issued as ready for real researchers.

**Risks:** production Google verification delays; DNS and domain ownership; first real-traffic surprises (mitigated by a limited pilot with one researcher).

---

## 4. Recommended implementation order

1. Get answers to the approval decisions (section 5), particularly D1, D3, D9, D11, D13, D14.
2. Phase 1, with the Drive/OAuth account preparation (storage upgrade, Production status) in parallel because it has lead time.
3. Phase 2 (first live Drive contact).
4. Phase 3, then Phase 4 (these two can overlap once Video IDs exist).
5. Phase 5, Phase 6.
6. Phase 7, Phase 8, pilot with one friendly researcher, then open to others.

## 5. Decisions needed from PetLens

D1 PostgreSQL; D2 reorder; D2b job queue; D3 ID formats and upload token; D4 dog identity model; D5 ZIP handling and keeping originals; D6 Drive layout and no auto-moves; D7 server-relayed chunks; D8 integrity scheme; D9 hosting (and what is used today); D10 admin authentication; D11 consent text, permission codes and IP/user-agent retention; D12 confirmation email; D13 Drive account (quota, OAuth Production, scope, shared login); D14 existing DOG DATA ID conventions; D15 whether "Additional notes" stays required; D16 CSV metadata import; D17 PII in exports. Definitions are in `docs/UPDATED_SYSTEM_ARCHITECTURE.md` section 19.

## 6. Largest cross-phase risks

| Risk | Impact | Mitigation |
|---|---|---|
| Drive does not behave as documented (scope, quota, tokens) | rework of Phase 2 | live test in Phase 2, before identity work |
| PetLens-supplied content late (consent text, vocabularies, permission codes) | blocks go-live, not build | placeholders marked non-production; gate in Phase 8 |
| Single Drive account dependency | outage or token loss halts uploads | health check, pause reservations, runbook, future second provider |
| Form complexity for researchers | abandoned submissions | bulk assignment, defaults, unknowns, CSV import, pilot feedback |
| Egress through PetLens host for downloads | cost and bandwidth | limits; manifest approach; object-storage adapter later |
| Small team load | slow delivery | one image, one DB, one queue, no extra infrastructure |
