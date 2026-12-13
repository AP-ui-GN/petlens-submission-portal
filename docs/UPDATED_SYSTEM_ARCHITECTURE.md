# PetLens Updated System Architecture (Proposal)

**Phase 0 deliverable. Documentation only.** Nothing described here as "Proposed" exists in the code. Companion documents:

- `docs/UPDATED_DATABASE_SCHEMA.md` (tables, constraints, example records)
- `docs/STORAGE_PROVIDER_DESIGN.md` (storage interface and Google Drive adapter)
- `docs/API_AND_DATASET_ACCESS_DESIGN.md` (API, exports, batch downloads, Python)
- `docs/IMPLEMENTATION_ROADMAP.md` (phases, tasks, tests, definition of done)

Baseline: branch `main` at `9bebdef` (audit reports) over application code `31d403d`. The audit findings in `docs/FULL_SYSTEM_AUDIT.md` and `docs/REMAINING_WORK.md` were re-verified against the code on this commit and **none has been fixed yet**.

## 1. Status legend

| Tag | Meaning |
|---|---|
| **[Existing-verified]** | In the code, and confirmed by reading it or by a test or build run during the audit |
| **[Existing-unverified]** | In the code, never exercised against the real service (all live Google behaviour) |
| **[Proposed]** | Designed in these documents, not built |
| **[Missing]** | Required but absent today |
| **[Future]** | Deliberately deferred beyond the roadmap |

## 2. Current system (what actually exists)

| Area | State | Tag |
|---|---|---|
| Stack | Next.js 16.5.1, React 19, TypeScript, zod 3, busboy, yauzl, `node:sqlite`; Node 24 | Existing-verified |
| Checks | typecheck, lint, 29/29 mocked tests, production build pass | Existing-verified |
| Researcher form | Two steps: researcher info, then files plus a required "Additional notes", summary and a **client-only** consent checkbox | Existing-verified |
| Uploads | Browser sends one file at a time in 2 MiB chunks (`PUT /api/uploads/[id]`, `Content-Range`) to the server, which relays them to a Drive resumable session | Existing-verified (relay logic), Existing-unverified (real Drive) |
| ZIP | Single multipart request; server validates and extracts with `yauzl` (path traversal, symlinks, encryption, ratio, entry count, depth, byte budget); original ZIP is not kept | Existing-verified (mocked) |
| Drive layout | `Petlens Dataset / 01 - Incoming Videos / SUB-<12 hex>`; folder must already exist | Existing-unverified |
| Sheets | One 12-column row appended per submission to the existing form spreadsheet | Existing-unverified |
| Database | Local SQLite file; `submissions` table never written; `sync_jobs` rows written on Sheets failure and never retried; Drive session URL stored plaintext | Existing-verified |
| Server-side consent | Not recorded (`consent_accepted_at` is never populated) | Missing |
| Dog IDs, Video IDs, per-video metadata, inventories | None | Missing |
| Same-name files | Idempotency key is `submissionId:name:size`; the ZIP path silently skips an existing differently-contented file of the same name (`findChildFile`, `src/server/google/submit.ts`) | Existing-verified defect |
| Protected Sheet tabs list | Includes `VIDEO INVENTORY`, which the new design must be allowed to write (`PROTECTED_TABS`, `src/server/google/config.ts`) | Existing-verified defect |
| Rate limit | In-memory, keyed on spoofable `x-forwarded-for`; missing `Origin` header is allowed | Existing-verified defect |
| Headers | nosniff, no-referrer, frame DENY present; no CSP; `X-Powered-By` exposed | Existing-verified |
| Dependencies | One high `npm audit` advisory (zod < 4.6.6) | Existing-verified |
| Admin area, auth, API, exports, Python access | None | Missing |
| Hosting configuration | None in the repository; `docs/DEPLOYMENT.md` describes no specific platform | Missing |
| Live Google Drive/Sheets test | Never performed | Existing-unverified |

Some older repository docs (`docs/PHASE_1.md`, `FINAL_IMPLEMENTATION_AUDIT.md`) claim capabilities the code does not have. Treat code plus the audit as authoritative.

## 3. Target architecture overview

**Principles**

1. PostgreSQL is the **single source of truth** for all structured data.
2. Files live in a **storage provider** behind an interface. Google Drive is provider number one.
3. Google Sheets is a **read-only reporting mirror** written by a retrying worker.
4. Extend the existing Next.js application; do not rebuild it.
5. Human decisions (approve, reject, link dogs, move files) are never automated.
6. Every access to private data is permission-checked and audited.
7. Keep it operable by a small team: one codebase, one container image, one database, no Redis, no Kubernetes.

```mermaid
flowchart LR
  R[Researcher browser] -->|HTTPS| W[Web service<br/>Next.js: portal + /admin + /api/v1]
  A[Admin browser] -->|HTTPS + Google sign-in| W
  P[Python / API client] -->|HTTPS + bearer token| W
  W --> DB[(PostgreSQL<br/>authoritative)]
  W -->|StorageProvider interface| S[Storage service]
  S --> GD[Google Drive adapter]
  S -.-> OTHER[Future adapter]
  GD --> DRIVE[(Drive: Petlens Dataset)]
  WK[Worker service<br/>same image] --> DB
  WK --> S
  WK -->|mirror rows| SH[(Google Sheets<br/>Data - PETLENS FORM)]
  WK --> FF[ffprobe / ZIP extraction]
```

Two long-running processes from **one container image**: `web` (HTTP) and `worker` (background jobs). Both talk to the same Postgres.

## 4. Frontend architecture

### 4.1 Researcher portal (extend, keep two steps)

Existing: `src/components/submission-form.tsx` (804 lines), `src/lib/*` helpers. **[Existing-verified]**

Proposed changes (decision D15/D16 apply):

- **Step 1 "Researcher information" stays as is.** The fields already match the requirement (name, email, organization, field of research, optional research details).
- **Step 2 becomes "Dogs and recordings"**:
  1. A **dog panel**: "Add dog" creates a dog card holding breed, age, weight and an optional "this dog was in an earlier PetLens submission" Dog ID field. Each field has an **Unknown** toggle (and "Not applicable" where meaningful) so researchers never guess.
  2. **One global dropzone** for videos, ZIP datasets and documents. Newly selected files land in an **Unassigned** bucket; nothing blocks submitting.
  3. **Bulk assign**: tick files (or "select all unassigned") then "Assign to dog...". Dog information is typed once per dog, however many videos it has.
  4. **Per-dog recording defaults** (recording date, surface, camera angle, gait type, slow motion, usage permission) applied to that dog's videos, with **per-video overrides**. The list is a collapsed, virtualized table that expands only the rows that differ from the defaults.
  5. **Documents** go in a separate "Supporting documents" list with an optional category.
- **Handling hundreds of files**: the existing virtualized list and byte-based progress are kept; selection is bulk-oriented (select range, select all, filter by "needs info"); a summary shows counts ("312 videos, 280 assigned, 32 unassigned"); an optional **CSV metadata import** (filename or row key to dog and metadata columns) is offered for very large submissions (decision D16). The browser never needs to render per-file forms.
- **ZIP datasets**: the existing in-browser ZIP listing (`src/lib/zip-directory.ts`) is reused so the researcher can assign ZIP entries (or whole folders inside the ZIP) to dogs before upload.
- **Step 3 "Consent and review"**: PetLens-supplied consent text (rendered from the server's current `consent_versions` row, never hard-coded in the browser) plus usage-permission selection, a read-only review, then submit. Consent acceptance is sent to the server and recorded there.
- **Confirmation**: shows the `PL-YYYY-NNNN` ID and a summary, and (decision D12) a confirmation email.
- **Resume**: browsers cannot keep `File` handles across a refresh. After a refresh the form restores the submission and per-file progress from the server (the upload token is kept in `sessionStorage`, as the submission ID is today) and asks the researcher to **re-select the same files**; files are matched by name, size and last-modified fingerprint and continue from the server's confirmed offset.
- **No accounts, no project management, no extra navigation.**

Implementation note for Phase 3: split `submission-form.tsx` into small components (`DogPanel`, `FileTable`, `ConsentStep`, `ReviewStep`) before adding features, because adding to an 804-line component is the largest maintainability risk.

### 4.2 Admin dashboard

A `/admin` route group in the **same** Next.js app (server components, server-side authorization on every route and action). See section 12.

## 5. Backend architecture

### 5.1 Layering (Proposed)

```
src/app/api/...            thin route handlers: parse, authorize, call a service
src/server/services/       domain logic: submissions, dogs, videos, uploads, review, exports
src/server/db/             pg pool, query helpers, migrations runner
src/server/storage/        StorageProvider interface, StorageService, adapters
src/server/google/         Drive adapter + Sheets mirror (split out of today's submit.ts)
src/server/jobs/           worker entry, job handlers (sheets-sync, ffprobe, zip-extract, reconcile)
src/server/auth/           admin sessions, API tokens, role checks
src/server/security/       rate limit, origin check, turnstile, secret/crypto helpers
```

The route handlers in `src/app/api/submissions` and `src/app/api/uploads` are kept (same URLs) and rewritten internally; `src/server/uploads/extract-zip.ts` is reused unchanged.

### 5.2 Components

| Component | Role |
|---|---|
| Submission service | create draft, idempotent create, finalize, server-side consent |
| Upload service | reserve (atomic byte limit), chunk relay, status, resume, complete and verify |
| Storage service | the only code that calls a `StorageProvider`; writes `storage_objects` |
| Identity service | allocates Dog/Video/Document IDs, handles dog entries, match candidates, link/unlink |
| Worker | runs jobs from the database queue (`FOR UPDATE SKIP LOCKED`) |
| Sheets mirror | renders rows from `v_video_full` etc. and writes them |
| Admin/API services | queries with keyset pagination, audited downloads and exports |

### 5.3 Upload data path (decision D7)

Keep the existing **server-relayed 2 MiB chunk** protocol. It is provider-independent (the browser never learns a Drive URL or credential), works under serverless-style request limits only if chunks stay small (hence 2 MiB, versus the 4.5 MB default body limit on Vercel Functions), and gives the server a place to compute and verify checksums. Direct-to-provider uploads are a [Future] optimization.

ZIPs move from the single-request multipart route to the **same chunked, resumable path** and are stored as `archive` objects. The worker then inspects and extracts them with the existing `extract-zip.ts` and creates one video (or document) per accepted entry. The multipart route stays behind a feature flag until the worker path is proven. The original ZIP is kept by default (D5; costs storage, preserves provenance).

### 5.4 Background jobs (decision D2b)

`pg-boss` (or a minimal in-schema `jobs` table) on the same Postgres. Job types: `sheets.sync`, `video.probe`, `archive.extract`, `storage.reconcile`, `storage.verify`, `upload.expire`. All handlers are idempotent and retried with exponential backoff.

## 6. Database architecture (summary)

Full detail: `docs/UPDATED_DATABASE_SCHEMA.md`.

- Managed **PostgreSQL** with point-in-time recovery (decision D1).
- Logical entities: researchers, organizations, submissions, consent versions and records, dogs, dog entries, dog match candidates, videos, video technical metadata, documents, archives, storage containers and objects, upload sessions, review decisions, admin users and sessions, API tokens, access grants, dataset exports, audit events, sheet sync state.
- SQL-first migrations, forward-only, expand/contract. Three roles: migrator, app (no `DELETE` on key tables), read-only.
- The SQLite code (`src/server/db.ts`) is retired in Phase 1; there is no production data to migrate.

## 7. Dog and Video identity system

### 7.1 Principles

- Every dog has a persistent `DOG-NNNNNN`; every recording a persistent `VID-NNNNNN`; every document `DOC-NNNNNN`; every submission `PL-YYYY-NNNN`.
- IDs are **opaque public labels** for stable, internal `bigint` keys. They never change and are never reused.
- A submission can contain many dogs; a dog can have many videos; a dog can appear in many submissions.

### 7.2 Generation and storage

| ID | Source | Format | Never reused because |
|---|---|---|---|
| Submission | `id_counters` row per year, allocated in the draft-creation transaction | `PL-2026-0001` (4+ digits) | counter only increases; rows never hard-deleted |
| Dog | Postgres identity sequence on `dogs.id` | `DOG-000001` (6+ digits, grows past 6) | sequence never rolls back; rows never hard-deleted |
| Video | identity sequence on `videos.id` | `VID-000001` | same |
| Document | identity sequence on `documents.id` | `DOC-000001` | same |

The public ID is a **generated, stored column** derived from the identity value, with `UNIQUE`. IDs are assigned **when the record is created** (draft or upload reservation), not at finalization. Abandoned drafts therefore leave harmless gaps. IDs are identifiers, not counts; dashboards count rows.

Sequential IDs are guessable, so **a Submission ID is not a credential**. Create returns a separate random 256-bit **upload token**, stored only as a hash. The existing `SUB-<12 hex>` ID is effectively a capability today; this changes that (audit P0 idempotency/abuse item).

Restore caveat (documented for the runbook): after restoring from backup, advance all sequences and `id_counters` past the highest issued ID (taken from the Sheets mirror and audit log) so an ID a researcher already received can never be issued again.

### 7.3 Dog identity without automatic merging

- Each submission's description of a dog is a **dog entry**. It is created with its **own provisional Dog**.
- If the researcher states "this is DOG-000001", that is stored as an **unverified claim** (`claimed_dog_public_id`) and produces a **match candidate** for an administrator. It reveals nothing to the claimant (the response is the same whether or not the ID exists).
- Administrators can see suggestions (claimed ID, same researcher and label, same researcher and attributes) and **confirm or reject**. Confirming links the entry to the existing dog; the provisional dog becomes `merged` and remains as a permanent alias. An administrator can undo a link. All actions are audited.
- **Never** auto-link by filename, dog name, breed or any attribute.
- A video may have **no dog entry** (the researcher did not know). It is flagged "missing dog assignment" for admin follow-up. No fake "unspecified dog" records are created.

### 7.4 Duplicate filenames and duplicate files

- Filenames are never keys. The browser assigns each selected file a random `client_file_key` (UUID); the database enforces uniqueness on `(submission_id, client_file_key)`. Two different files named `IMG_0001.mp4` receive two Video IDs and two stored objects.
- Stored names are `VID-000123__<sanitized original>`, so even a name collision in the provider is impossible.
- **Content duplicates** are detected by SHA-256 (MD5 initially). Within the same submission/researcher the researcher gets a non-blocking hint; **across researchers the match is shown to administrators only** (it would otherwise leak that another party uploaded the same file). Duplicates are flagged for a human, never silently skipped or merged.

## 8. Metadata architecture

### 8.1 Ownership of each field

| Field | Owner | Reason |
|---|---|---|
| Dog ID, status, merge alias, confirmed breed | `dogs` | stable identity facts |
| Breed (reported), age, weight, researcher's label, claimed Dog ID | `dog_entries` | per-submission statements; age and weight change over time |
| Video ID, recording date, surface, camera angle, gait type, slow motion, usage permission, review status | `videos` | per recording |
| fps, resolution, duration, codec, container, bit rate, rotation, source SHA-256 | `video_technical_metadata` | extracted facts, kept apart so extraction can be re-run |
| Original filename, size, MIME type, extension, checksums, provider, provider object ID, location, upload status | `storage_objects` | one place; the provider-independent file record |
| Researcher name, email | `researchers` | contact |
| Organization | `organizations` | |
| Field of research, research details, default usage permission, intake status | `submissions` | |
| Consent version, acceptance time and snapshot | `consent_versions`, `consent_records` | immutable evidence |

No field is stored twice. Convenience views (`v_video_full`) join them; the Sheets mirror and exports are rendered from those views.

### 8.2 Unknown, not provided, not applicable

Every optional researcher-supplied fact has a value column plus a `*_status` column (`provided | unknown | not_provided | not_applicable`) with a check that the value is present exactly when the status is `provided`. Researchers can submit with any combination of unknowns. "Unknown" (answered) and "not provided" (skipped) are distinguishable, and only the latter counts as missing metadata.

### 8.3 Technical metadata extraction (Phase 4)

A worker downloads the stored object (read-only, via `openRead`), runs `ffprobe` on a temporary copy, writes `video_technical_metadata` (including the raw JSON, tool version, and the SHA-256 of the analysed bytes) and deletes the copy. **The original is never modified or re-encoded.** Failures are recorded (`failed` or `unsupported`) and do not block the submission. The same pass computes the canonical SHA-256. The image needs `ffmpeg` installed.

### 8.4 Updating metadata without touching the video

Metadata edits are database updates guarded by `row_version` and written to `audit_events` with before/after values; the stored object is not involved. A changed row bumps its version, which causes the Sheets mirror to update. Corrections to a researcher's own entries after finalization are an admin action (researchers have no accounts).

## 9. Storage abstraction (summary)

Full detail: `docs/STORAGE_PROVIDER_DESIGN.md`.

- Application code depends only on a `StorageService` which uses a `StorageProvider` interface (`ensureContainer`, `beginUpload`, `uploadChunk`, `getUploadStatus`, `abortUpload`, `stat`, `openRead`, `getDownloadAccess`, `findByReference` for reconciliation, `move`, `delete`, plus capability flags).
- The database holds a provider-independent `storage_objects` record (internal ID, provider name, provider object ID, container, stored and original name, size, MIME, MD5 and SHA-256, status, timestamps). `videos`, `documents` and `archives` reference `storage_object_id`, **never a Drive ID**.
- Adapters: Google Drive, plus in-memory and local-filesystem adapters for development and tests, all validated by one shared contract test suite.
- Migration to another provider: copy, verify SHA-256, add a new `storage_objects` row, switch the video's `storage_object_id` in one transaction, retire the old object after a retention period. Video ID and all metadata are unchanged.

## 10. Google Drive integration (summary)

Full detail: `docs/STORAGE_PROVIDER_DESIGN.md` section 5.

Layout (existing folders untouched, nothing renamed or deleted):

```
Petlens Dataset
  01 - Incoming Videos
    PL-2026-0001/                 one folder per submission (storage_containers.root)
      Videos/                     all videos for the submission, name: VID-000001__IMG_0001.mp4
      Dataset/                    original ZIP archives
      Documents/                  supporting documents: DOC-000001__protocol.pdf
```

- **Organized by submission only**; **no per-dog folders**. Dogs have many-to-many history across submissions, so a physical dog folder would immediately conflict with the relationship the database models. Dog grouping is a database query, not a directory.
- The authoritative Video-to-bytes relationship is `videos.storage_object_id`; **folder and file names are labels, not identifiers**.
- New submissions go only into `01 - Incoming Videos`. Moving a file to `02`, `03` or `07` is a separate, explicit, audited admin action, **never automatic** with approval or rejection.
- Files are private to the PetLens account (no link sharing). Downloads are proxied by the PetLens server after an authorization check.
- Limits to design around (details in the storage document): resumable chunks must be multiples of 256 KiB (except the last); the 750 GB/day per-user upload cap; **no signed URLs** on Drive, so dataset downloads are proxied through the PetLens host; the consumer Gmail 15 GB default quota; the OAuth consent screen must be in **Production** status or refresh tokens expire after 7 days; unused refresh tokens expire after 6 months; the narrow `drive.file` scope may not see the existing pre-created folders, so the full `drive` scope may be required (verify in staging); a service account cannot own storage on a consumer Gmail.

## 11. Google Sheets synchronization

The spreadsheet `Data - PETLENS FORM` keeps `OWNER DATA`, `DOG DATA`, `CONSENT`, `RESPONSES` untouched. The mirror adds four tabs: `SUBMISSIONS`, `DOG INVENTORY`, `VIDEO INVENTORY`, `DOCUMENT INVENTORY`. A `DATASET EXPORTS` or `SYNC LOG` tab is **not** added: exports are recorded in the database (`dataset_exports`), and sync state is shown as two columns (`sync_state`, `last_synced_at`) on each tab, which avoids extra tabs.

### 11.1 Tab columns (managed columns; Proposed)

| Tab | Key (col A) | Columns |
|---|---|---|
| SUBMISSIONS | Submission ID | Submitted at, Researcher name, Email, Organization, Field of research, Status, Dogs, Videos, Documents, Failed files, Partial?, Consent version, Consent accepted at, Default usage permission, Dashboard link, sync_state, last_synced_at |
| DOG INVENTORY | Dog ID | Status (active/merged to), Breed (confirmed or reported), Age (months), Weight (kg), First submission, Submissions, Videos, Dashboard link, sync_state, last_synced_at |
| VIDEO INVENTORY | Video ID | Dog ID, Submission ID, Original filename, Stored name, Size, Format, Duration, Resolution, FPS, Codec, Recorded on, Surface, Camera angle, Gait type, Slow motion, Usage permission, Review status, Upload status, Storage provider, Drive file ID (convenience), Dashboard link, Missing metadata, sync_state, last_synced_at |
| DOCUMENT INVENTORY | Document ID | Submission ID, Original filename, Category, Size, Format, Upload status, Dashboard link, sync_state, last_synced_at |

Unknown values render as `Unknown`, not-provided as blank, not-applicable as `N/A`. Links point to PetLens dashboard URLs (permission checked), not raw Drive links, so a spreadsheet viewer cannot download videos merely by having sheet access. Because the sheet holds researcher email and names, its sharing must be restricted to PetLens staff (see Security).

### 11.2 Mechanism

- **Level-triggered, not event-triggered.** A trigger bumps `desired_version` in `sheet_sync_state` whenever a mirrored row changes. The worker syncs any row where `desired_version > synced_version`. No update can be lost, and re-running is harmless.
- **Stable keys.** The worker reads column A of the tab, maps ID to row, then `batchUpdate`s existing rows and appends new ones. It never writes by row position it remembered earlier. This prevents duplicate rows.
- **Batching.** Rows are processed in batches (for example 100 to 500) per call, so a 300-video submission is a few API calls, not 300. A Postgres advisory lock per tab prevents two workers racing and creating duplicate appends.
- **Managed columns only.** The worker writes only its own columns, so columns a human adds to the right of them survive.
- **Visibility of partial sync.** `sync_state` (`synced`, `pending`, `failed`) and `last_synced_at` per row, plus a count on the admin overview. `row_hash` skips unchanged rows.
- **Fix for the audit defect:** remove `VIDEO INVENTORY` from `PROTECTED_TABS` (it is the tab the mirror will write). `OWNER DATA`, `DOG DATA`, `CONSENT`, `RESPONSES` stay protected from any write.
- **Open question (D14):** whether the existing `DOG DATA` tab already contains Dog IDs or a numbering scheme. The mirror does not touch it, but PetLens should confirm so the new `DOG-NNNNNN` IDs do not collide with an existing convention.

### 11.3 Drive succeeds, Sheets fails

1. The file is stored and verified in Drive; the database transaction has committed the `storage_objects`, `videos` and metadata rows. **The submission is successful from the researcher's point of view.**
2. The Sheets call fails (quota, network, permission). The `sheet_sync_state` row stays `pending` or becomes `failed` with `last_error` and `next_attempt_at`.
3. The worker retries with exponential backoff. Rows are rebuilt from the database, **no file is re-uploaded or re-read from the researcher**.
4. The admin overview shows "N rows not synced". A manual "retry now" action exists. Permanent failure (for example a deleted tab) raises an alert but never affects stored data.
5. The reverse case (Sheets succeeds, DB fails) cannot occur because the sheet is written only from committed database state.

If the Drive upload succeeds but the database commit does not (crash between the two), the upload session is left in `finalizing`; the `storage.reconcile` job finds the Drive file by `appProperties` and the `VID-` name prefix, compares size and MD5, and completes the record or marks it for retry. No duplicate is created.

## 12. Admin dashboard architecture

**[Missing] Proposed in Phase 5**, in the same app under `/admin`.

- **Auth:** Google sign-in (Auth.js) restricted to an `admin_users` allowlist; database-backed, revocable sessions; MFA through Google 2-step verification (enforced by policy; verify in staging). No shared passwords (decision D10).
- **Roles:** `owner` (everything, manages users), `admin` (all data, review, link dogs, downloads), `reviewer` (review decisions and read; no downloads unless granted), `dataset_user` (approved, permitted recordings; API and downloads only; no researcher PII). Automated services use API tokens (section 14).
- **Overview:** total submissions, dogs, videos, documents; pending review; failed uploads; missing metadata; unsynced Sheets rows; duplicate candidates. Computed from SQL views.
- **Submissions:** list, search by `PL-` ID, researcher info, status, counts, link to its storage folder.
- **Dogs:** search by `DOG-` ID, metadata, all recordings across submissions, **possible duplicate identities** queue, "link to existing dog" and "undo link" (confirmation plus audit).
- **Videos:** search by `VID-` ID; filters for breed, gait type, surface, camera angle, recording date, upload status, review status, permission; technical metadata; single download; permission and usage restriction display; unassigned/missing-metadata filter.
- **Review:** approve, reject, hold, testing, reopen, each requiring a human, recording who/when/why. **Distinguishes incoming, approved, rejected and testing** as `review_status`. A decision changes the database only. An optional, separate "move file to 02 - Approved Videos" action is an explicit admin click with its own audit entry and is never triggered automatically.
- **Pagination:** keyset (cursor) pagination so hundreds of thousands of rows stay fast.

## 13. Export architecture

See `docs/API_AND_DATASET_ACCESS_DESIGN.md`. Summary:

- **CSV and JSON exports** are generated on demand from `v_video_full` and streamed. JSON nests submission, dog entry, dog and video. **Researcher PII is excluded by default** (decision D17); including it needs the `admin` role and is audited.
- **Batch downloads** are **manifest based**, not one giant ZIP. The manifest lists Video IDs, names, sizes, SHA-256 and short-lived signed download URLs. The Python client downloads files individually, in parallel, with resume and checksum verification. The admin UI may stream an uncompressed (`store`, zip64) ZIP only for small selections (for example at most 25 files or 5 GiB); larger selections fall back to a manifest.
- Every export and download is recorded in `dataset_exports` and `audit_events`.

## 14. API and Python access architecture

- Versioned REST API at `/api/v1/` using **bearer API tokens**: random, stored hashed, scoped, expiring, revocable, created by an admin and shown once.
- Endpoints: submissions, dogs, videos, per-video metadata, per-video download, download manifest, exports, `/me`; admin endpoints for token management.
- Download authorization: the caller's role/scope **and** the video's review status and usage permission; every download audited.
- Python: a small `petlens-dl` client (`manifest`, `download --verify`) reading `PETLENS_API_TOKEN` and `PETLENS_BASE_URL`. **No Google credentials** ever reach the training environment.

## 15. Security and permissions

| Concern | Design |
|---|---|
| Public submission | Unauthenticated, but protected: Turnstile (or equivalent) on create, per-IP and per-email limits, trusted-proxy client IP (not raw `x-forwarded-for`), required `Origin` header, global daily upload budget below Drive's 750 GB/day, size and type limits already in `src/lib/limits.ts` |
| Upload authority | Random per-submission upload token (hashed), not the public Submission ID |
| Admin | Google sign-in, allowlist, DB sessions, roles, MFA via Google |
| API | Scoped hashed bearer tokens with expiry; rate limits |
| Download | Role and permission check, then a short-lived HMAC-signed URL (or direct proxy); streamed with Range; audited |
| Consent | Server-side only: `consent_records` with submission, version, hash, server timestamp, researcher snapshot and client context. No legal text is authored here: PetLens supplies it (D11) |
| Usage permissions | Per-submission default plus per-video override; unknown means most restrictive |
| Data at rest | Drive files private; no public link sharing; Drive session handles (`provider_state_enc`) encrypted with an application key; Postgres encrypted at rest by the host |
| Secrets | Host secret store; never in the repository; separate staging and production secrets; documented rotation for the OAuth refresh token and signing keys |
| Audit | Append-only `audit_events` for logins, reviews, dog links, token use, downloads, exports, config changes |
| Headers and dependencies | Add a CSP, remove `X-Powered-By`, upgrade zod to a version at or above the patched release (see audit finding) |
| Sheets exposure | The spreadsheet contains researcher PII; restrict its sharing to PetLens staff |
| Shared Gmail | `petlens.app@gmail.com` is one identity for the storage account; per-person audit comes from the PetLens dashboard, not from Google. Dashboard access should not require sharing that password |

## 16. Hosting and deployment

The repository declares no hosting platform (no `vercel.json`, Dockerfile or similar). Ask the project owner what is used today (decision D9).

### 16.1 Requirements that decide hosting

Long-running worker and ZIP/ffprobe processing; request bodies of 2 MiB (or more); a persistent Postgres; local temp disk for ZIP and probe work; Google API access; secret storage; backups; monitoring.

### 16.2 Options compared

| Option | Fits? | Notes |
|---|---|---|
| **Vercel only** (current likely default for Next.js) | Poor for the backend | Functions have a 4.5 MB default request body limit (current docs; re-check), no durable local disk, no long-running worker, awkward for ZIP extraction and ffmpeg. Acceptable only for a static/frontend role |
| **Container PaaS** (Render, Fly.io, Railway or similar) + managed Postgres | **Recommended** | One image, a `web` and a `worker` service, persistent or ephemeral temp disk, managed Postgres with point-in-time recovery, simple secrets |
| Google Cloud Run + Cloud SQL | Good | Strong fit near Google APIs; more moving parts (IAM, networking, request-based CPU for the worker needs "always on CPU" or Cloud Run Jobs) |
| Single VPS (Docker Compose) | Workable | Cheapest, full control; you own patching, backups, and uptime |
| AWS (ECS/RDS) | Over-built | Operational overhead for a small team |

**Recommendation (D9):** a container PaaS with a managed PostgreSQL that offers point-in-time recovery. Next.js is built with `output: "standalone"`; one image runs as `web` and, with a different command, as `worker`. Cloudflare can sit in front for TLS, WAF and Turnstile, **provided its request body limit is checked** (it depends on the plan and should be confirmed, since the proposed 2 MiB chunks are well below typical limits). Provider limits and prices change; verify them before committing.

Whether the existing app can stay on its current platform depends on that platform. If it is Vercel, the **frontend could remain there**, but the API and worker must run elsewhere, which adds cross-origin and deployment complexity; a single container platform is simpler for a small team.

### 16.3 Operations

Staging and production environments with separate Google accounts/folders/sheets; `/api/health` (liveness) and `/api/health/ready` (database and storage reachable); structured JSON logs and error tracking (for example Sentry); alerts on failed uploads, sync backlog, and disk usage; managed Postgres backups with a tested restore; an additional nightly metadata export into Drive folder `04 - Dataset Information` as an independent backup copy; domain and HTTPS.

## 17. Data flow diagrams

### 17.1 Submission and upload

```mermaid
sequenceDiagram
  participant B as Researcher browser
  participant W as Web (Next.js)
  participant DB as PostgreSQL
  participant S as StorageService / Drive
  B->>W: create (details, consent version, idempotency key, Turnstile)
  W->>DB: tx: upsert researcher/org, allocate PL ID, submission draft, consent_record
  W-->>B: Submission ID + upload token
  B->>W: reserve file (client_file_key, size, md5)
  W->>DB: atomic byte reservation, create video/doc + storage_object (pending), upload_session
  W->>S: ensureContainer + beginUpload
  loop 2 MiB chunks
    B->>W: PUT chunk (Content-Range)
    W->>S: uploadChunk
    W->>DB: uploaded_bytes
  end
  W->>S: stat (size, md5)
  W->>DB: tx: storage_object=verified, session=completed
  B->>W: finalize
  W->>DB: tx: finalized (idempotent), queue sheets + probe jobs
  W-->>B: confirmation PL-2026-0001
```

### 17.2 Crash and retry

```mermaid
flowchart TD
  A[Chunk upload interrupted] --> B[Browser asks GET upload status]
  B --> C[Server returns confirmed offset from provider]
  C --> D[Browser resumes from that offset]
  E[Drive done, DB commit lost] --> F[upload_session stays finalizing]
  F --> G[reconcile job: find by VID prefix + appProperties]
  G --> H{size and md5 match?}
  H -->|yes| I[complete DB records]
  H -->|no| J[mark failed, researcher can retry]
```

### 17.3 Sheets mirror

```mermaid
flowchart LR
  T[row changes in Postgres] --> V[trigger bumps desired_version]
  V --> Q[sheet_sync_state pending]
  Q --> WK[worker batch + advisory lock]
  WK --> R[render rows from views]
  R --> SH[batchUpdate existing / append new by ID]
  SH -->|ok| OK[synced_version = desired_version]
  SH -->|error| RT[failed, backoff, retry]
```

### 17.4 Authorized download

```mermaid
sequenceDiagram
  participant C as Admin UI or Python client
  participant W as Web
  participant DB as PostgreSQL
  participant S as Storage provider
  C->>W: GET /api/v1/videos/VID-000001/download (token or session)
  W->>DB: authorize role + review status + usage permission
  W->>DB: audit_events
  W-->>C: short-lived signed URL (or proxy stream)
  C->>W: GET signed URL (Range)
  W->>S: openRead(range)
  S-->>C: bytes via W
```

## 18. Mapping to the existing source

| Existing file | Disposition |
|---|---|
| `src/server/db.ts` | Replaced by `src/server/db/` (Postgres); SQLite removed in Phase 1 |
| `src/server/google/submit.ts` | Split: Drive code into the Drive adapter, Sheets code into the Sheets mirror; fix `findChildFile` behaviour |
| `src/server/google/config.ts` | Keep env parsing; remove `VIDEO INVENTORY` from `PROTECTED_TABS`; add new tab definitions |
| `src/server/google/ranges.ts` | Reused by the Drive adapter |
| `src/server/submissions.ts` | Becomes the submission service; `sync_jobs` insertion replaced by `sheet_sync_state` |
| `src/server/uploads/sessions.ts`, `lock.ts`, `incoming.ts`, `temp.ts` | Sessions move to Postgres; the filesystem lock is replaced by the atomic reservation; temp helpers kept for ZIP/probe |
| `src/server/uploads/extract-zip.ts` | Reused unchanged by the worker |
| `src/server/rate-limit.ts` | Replaced by a database/shared-store limiter, trusted-proxy IP, mandatory `Origin` |
| `src/app/api/submissions/route.ts`, `uploads/route.ts`, `uploads/[id]/route.ts` | Same URLs, new internals; multipart ZIP path behind a flag |
| `src/components/submission-form.tsx` | Split and extended (Phase 3) |
| `src/lib/*` (limits, research-files, upload-progress, upload-session, zip-directory, archive-path, researcher, notes) | Reused; `upload-session.ts` and `research-files.ts` extended for `client_file_key` |
| `tests/*.test.ts` | Kept; add Postgres integration tests and storage contract tests |

## 19. Important technical decisions (need approval)

| ID | Decision | Recommendation |
|---|---|---|
| D1 | Production database | PostgreSQL (managed, PITR); retire SQLite |
| D1b | DB access layer | SQL-first migrations, `pg` driver, no ORM |
| D2 | Roadmap order | Reordered: foundation first, storage/Drive second, identity third (see roadmap) |
| D2b | Job queue | `pg-boss` on the same Postgres, or a minimal in-schema jobs table |
| D3 | ID formats and timing | `PL-YYYY-NNNN`, `DOG-`/`VID-`/`DOC-NNNNNN`, assigned at creation, gaps acceptable, plus a separate upload token |
| D4 | Dog identity model | Entries with provisional dogs, admin-confirmed links, nullable dog on a video |
| D5 | ZIP handling | Chunked upload, worker extraction, **keep original ZIP** (storage cost) |
| D6 | Drive layout | Per-submission folder with Videos/Dataset/Documents; no per-dog folders; no automatic moves |
| D7 | Upload path | Keep server-relayed 2 MiB chunks; direct-to-provider is future |
| D8 | Integrity | Browser MD5 verified against Drive, worker SHA-256 as canonical |
| D9 | Hosting | Container PaaS (web + worker) with managed Postgres; ask what is used today |
| D10 | Admin auth | Google sign-in with allowlist, DB sessions, Google 2SV |
| D11 | Consent and permissions | PetLens supplies consent text, permission codes, and IP/user-agent retention rules |
| D12 | Researcher confirmation email | Send confirmation (and optionally verify email) |
| D13 | Drive account risks | Upgrade storage, set OAuth app to Production, confirm scope, avoid shared-password access |
| D14 | Existing sheet ID conventions | PetLens to confirm `DOG DATA` contents |
| D15 | "Additional notes" required | Make optional unless PetLens needs it |
| D16 | CSV metadata import for large submissions | Recommended, optional |
| D17 | Export PII policy | Exclude researcher PII by default |

## 20. Verification against the review checklist

1. **Consistency across documents:** IDs, table names, statuses and phase numbers are used identically in all five documents; the roadmap phase numbers here (1 foundation, 2 storage, 3 identity, 4 worker/sync, 5 admin, 6 exports/API, 7 security/perf, 8 staging/production) are the numbers in `IMPLEMENTATION_ROADMAP.md`.
2. **Every workflow supported:** submission (sections 4, 5), dataset management (12), exports and API (13, 14).
3. **Storage independent of Drive IDs:** only `storage_objects.provider_object_id` holds a Drive ID.
4. **Dog has many recordings:** `videos.dog_entry_id` to `dog_entries.dog_id`.
5. **Submission has many dogs:** `dog_entries.submission_id`.
6. **Dog across submissions:** many `dog_entries` per `dog_id`, linked by admin.
7. **Duplicate filenames:** `client_file_key` and `VID-` stored names.
8. **Unknown values:** `field_status` pairs.
9. **Database authoritative:** all writes go to Postgres; Sheets and Drive are derived or byte storage.
10. **Sheets is a mirror:** worker-only, level-triggered, never read back as truth.
11. **Permission-controlled access:** section 15.
12. **Portal extended:** same URLs, components and libraries reused (section 18).
