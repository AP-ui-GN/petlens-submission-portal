# PetLens Storage Provider Design (Proposal)

**Status: PROPOSED.** No storage abstraction exists in the code today. `src/server/google/submit.ts` mixes Drive and Sheets calls directly with business logic **[Existing-verified]**. All live Drive behaviour has never been exercised **[Existing-unverified]**. See `docs/UPDATED_SYSTEM_ARCHITECTURE.md` for context and `docs/UPDATED_DATABASE_SCHEMA.md` for the tables referenced here.

## 1. Goals

1. Application code (portal, dashboard, API, workers) never imports Google Drive code or handles a Drive ID directly.
2. Switching provider means writing one adapter and running a copy job. Video IDs and metadata do not change.
3. Originals are preserved byte for byte; nothing in this layer transforms a file.
4. Honest about Drive: it is not object storage, and the interface exposes capability flags where it differs.

## 2. Layers

```
Callers (upload service, worker, download route)
        |
   StorageService          domain layer: naming, DB writes (storage_objects, upload_sessions), policy
        |
   StorageProvider         narrow interface (below)
     |        |        |
  GoogleDrive  LocalFs  InMemory      adapters (LocalFs and InMemory: development and tests)
```

`StorageService` is the only code that reads or writes `storage_objects` and `storage_containers`. Adapters are stateless apart from credentials and never touch the database. Proposed location: `src/server/storage/{provider.ts,service.ts,naming.ts}` and `src/server/storage/adapters/{google-drive.ts,local-fs.ts,memory.ts}`.

## 3. The `StorageProvider` interface

Only operations the system genuinely needs are included. Types are TypeScript sketches, not implemented code.

```ts
interface StorageProvider {
  readonly name: string;                       // 'gdrive', 'local', ...
  readonly capabilities: StorageCapabilities;

  ensureContainer(req: { parent?: ContainerRef; name: string }): Promise<ContainerRef>;

  beginUpload(req: {
    container: ContainerRef; storedName: string; size: number;
    mimeType: string; tags: Record<string, string>;     // e.g. { videoId, submissionId }
  }): Promise<{ providerState: string }>;               // opaque; caller stores it encrypted

  uploadChunk(req: {
    providerState: string; offset: number; bytes: Uint8Array; total: number;
  }): Promise<ChunkResult>;                              // { status: 'more'|'complete', nextOffset, object? }

  getUploadStatus(providerState: string, total: number): Promise<{ nextOffset: number; complete: boolean; object?: ObjectInfo }>;
  abortUpload(providerState: string): Promise<void>;

  stat(ref: ObjectRef): Promise<ObjectInfo | null>;     // null if it does not exist
  findByTags(req: { container: ContainerRef; tags: Record<string, string>; namePrefix?: string }): Promise<ObjectInfo[]>;

  openRead(ref: ObjectRef, range?: { start: number; end: number }): Promise<ReadableStream>;
  getDownloadAccess(ref: ObjectRef, opts: { ttlSeconds: number; filename: string }): Promise<{ kind: 'proxy' } | { kind: 'url'; url: string; expiresAt: Date }>;

  move(ref: ObjectRef, to: ContainerRef): Promise<ObjectRef>;   // explicit human action only
  delete(ref: ObjectRef): Promise<void>;                          // explicit authorization only
}

interface StorageCapabilities {
  resumableUploads: boolean;
  uploadChunkMultiple: number;          // Drive: 262144 (256 KiB); others: 1
  providerChecksums: Array<'md5' | 'sha1' | 'sha256'>;
  signedUrls: boolean;                  // Drive: false
  rangeReads: boolean;
  atomicMove: boolean;
  maxObjectBytes?: number;
}

interface ObjectInfo { ref: ObjectRef; size: number; mimeType?: string; md5?: string; sha256?: string; modifiedAt?: Date; }
```

Deliberately **omitted**: a generic "upload whole file" (the resumable path covers it), a "does it exist" (`stat` returns null), a separate "verify" (verification is `stat` plus a checksum comparison in `StorageService`, and a full re-read through `openRead` when SHA-256 is needed).

`ObjectRef` and `ContainerRef` are `{ provider: string; id: string }`. Only the adapter interprets `id`.

## 4. Provider-independent file record

Table `storage_objects` (full DDL in the schema document). Fields:

| Field | Purpose |
|---|---|
| `id` (internal storage object ID) | what the rest of the database references |
| `provider`, `provider_object_id` | which adapter, and its private ID (Drive file ID today) |
| `container_id` | `storage_containers` row (provider folder and logical kind) |
| `stored_name` | name in the provider: `VID-000123__<sanitized original>` |
| `original_filename` | exactly as the researcher's file was named |
| `size_bytes`, `mime_type`, `file_extension` | |
| `md5`, `sha256` | checksums; `sha256` is canonical and provider-independent |
| `status` | `pending, stored, verified, missing, corrupt, retired` |
| `created_at`, `stored_at`, `last_verified_at`, `retired_at` | |
| `replaces_object_id` | set when a copy supersedes a previous object (migration) |

`videos.storage_object_id`, `documents.storage_object_id`, `archives.storage_object_id` are NOT NULL and UNIQUE. No other table stores a Drive ID. The Sheets mirror shows the Drive file ID only as a convenience column, never as a key.

### 4.1 Naming

`stored_name = <PublicId>__<sanitized original filename>`, for example `VID-000123__IMG_0001.mp4`. Sanitization: Unicode NFC, strip control characters and path separators, collapse whitespace, truncate to a safe length while keeping the extension. The ID prefix guarantees uniqueness inside any container, so two researchers' (or one researcher's) identically named files never collide or overwrite. **Names are labels; identity is the database row.**

## 5. Google Drive adapter

### 5.1 Container and layout

```
Petlens Dataset                    (existing; looked up by configured folder ID, never created or renamed)
  01 - Incoming Videos             (existing)
    PL-2026-0001/                  created by ensureContainer; storage_containers.kind = root
      Videos/                      kind = videos
      Dataset/                     kind = dataset   (original ZIPs)
      Documents/                   kind = documents
```

- The `01 - Incoming Videos` folder is located by **folder ID from configuration** (today the code looks it up by name; moving to an ID avoids duplicates if someone renames or copies a folder). The adapter **fails closed** if it is missing; it never creates the parent folders `01`-`07`.
- Subfolders are created lazily, and recorded in `storage_containers` with a UNIQUE `(submission_id, kind)`. This prevents the check-then-create race that could create two folders with the same name (Drive allows duplicate names).
- Organization is **by submission only**: no per-dog folders (a dog spans submissions; the database models that).
- Nothing in `02`, `03`, `05`, `06`, `07` or `04` is touched by uploads. The only writer to those is an explicit admin `move` action, plus the optional nightly metadata export into `04 - Dataset Information` (decision in the roadmap, Phase 8).
- Drive files are private: the adapter never calls the permissions API, so only the owning account has access.

### 5.2 Upload

1. `beginUpload`: `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable` with metadata `{ name, parents:[container], mimeType, appProperties:{ videoId, submissionId, pl:'1' } }`. Returns a session URI used as `providerState`.
2. `uploadChunk`: `PUT` to the session URI with `Content-Range`. Every chunk except the last must be a multiple of 256 KiB; the existing relay uses 2 MiB (`8 x 256 KiB`), which satisfies this (`DRIVE_CHUNK_MULTIPLE` in `src/server/google/ranges.ts`, **reusable**). A `308` response means more is expected; `200/201` means complete.
3. `getUploadStatus`: `PUT` with `Content-Range: bytes */<total>`, reading the `Range` response header to learn the true offset after an interruption.
4. On completion, the adapter returns `ObjectInfo` including the file ID and `md5Checksum` (requested via `fields=id,size,md5Checksum,sha256Checksum,mimeType,appProperties`).

### 5.3 Known Drive limits and how the design handles them

| Limit / property | Handling |
|---|---|
| Resumable session URIs expire after roughly a week of inactivity | `upload_sessions.expires_at`; an `upload.expire` job aborts and marks `expired`; the researcher restarts from `reserved`. A new session is created, not a duplicate file (a half-uploaded resumable upload does not create a visible file until complete) |
| Chunk size multiples of 256 KiB (except the last) | `capabilities.uploadChunkMultiple`; the upload service validates before relaying |
| 750 GB per user per day upload cap (API copies count) | global daily byte budget in the upload service, tracked in the database; new reservations are refused with a friendly "try again later" before the cap is hit |
| Drive allows **duplicate file names** in one folder | irrelevant to identity because of the `VID-` prefix and `client_file_key` idempotency; `findByTags`/`stat` reconcile by tags and ID |
| No signed or expiring download URLs | `getDownloadAccess` returns `{kind:'proxy'}`; the PetLens server streams from Drive after authorization. Egress passes through the PetLens host (a real cost and a reason a future object-storage provider may be preferable for the dataset) |
| API quota / rate limits (per-user and per-project) | retry on `403 rateLimitExceeded`/`429`/`5xx` with exponential backoff and jitter; the worker lowers concurrency; limits depend on the Google Cloud project and should be checked in the console |
| Checksums: `md5Checksum` (also sha1/sha256 reported for blob files) available after upload | verified against the browser-computed MD5; SHA-256 computed by the worker is the canonical value |
| Consumer Gmail default quota of 15 GB | `petlens.app@gmail.com` needs a storage upgrade (or a Google Workspace shared drive) before real datasets; decision D13 |
| OAuth app in "Testing" status | refresh tokens **expire after 7 days**; set the OAuth app to **Production** before staging; unused tokens also expire after 6 months, and a token can be revoked; add a token health check (below) |
| OAuth scope | `drive.file` only sees files the app created and may **not** see the existing pre-created `Petlens Dataset` folders; the full `drive` scope is likely required. Verify in staging before choosing (decision D13) |
| Service accounts have no storage quota and cannot own files on a consumer Gmail | OAuth refresh-token model stays for `petlens.app@gmail.com`; a Workspace shared drive would allow a service account later |
| `appProperties` size limits | keep tags tiny (ids only); verify exact limits in staging |
| Folder moves are not transactional with the database | `move` is performed first, then the database is updated, then `reconcile` fixes drift (container id differs) |

### 5.4 Token health

A scheduled job calls a lightweight Drive `about.get`. A failure with `invalid_grant` marks the storage provider `unhealthy`, blocks new upload reservations (researchers see a polite maintenance message instead of failing mid-upload), and alerts an administrator. `/api/health/ready` reports storage reachability.

## 6. Upload lifecycle

```mermaid
stateDiagram-v2
  [*] --> reserved: reserve (bytes counted atomically)
  reserved --> uploading: first chunk
  uploading --> uploading: chunk accepted
  uploading --> finalizing: last chunk, provider reports complete
  finalizing --> completed: size and md5 verified, DB committed
  finalizing --> failed: mismatch
  reserved --> expired: ttl
  uploading --> expired: ttl
  uploading --> failed: unrecoverable
  failed --> reserved: researcher retries (same client_file_key)
  reserved --> aborted: researcher cancels
  uploading --> aborted: researcher cancels
```

Step by step:

1. **Reserve.** In one transaction: atomically add to `reserved_bytes` (rejecting over the limit), create the `videos`/`documents`/`archives` row and its `storage_objects` row (`pending`), allocate the public ID, and create `upload_sessions`. Idempotent on `(submission_id, client_file_key)`: a retry returns the same session, so a double-click or network retry never makes two Video IDs.
2. **Begin.** `StorageService.ensureContainer` then `provider.beginUpload`; `providerState` is encrypted into `upload_sessions.provider_state_enc`.
3. **Chunks.** Browser `PUT`s 2 MiB chunks with `Content-Range`. The server checks the offset against `uploaded_bytes`; an out-of-order or repeated chunk is answered with the current offset (idempotent), not an error. After each accepted chunk the offset is committed. The browser keeps an incremental MD5.
4. **Resume.** After an interruption the browser calls `GET /api/uploads/{id}` and `getUploadStatus` supplies the true offset; the browser continues from there (re-selecting the file after a page refresh and matching by name/size/last-modified fingerprint).
5. **Complete.** On the final chunk the adapter returns `ObjectInfo`. The server compares `size` to the declared size and `md5` to the browser's MD5. On match: one transaction sets `storage_objects` to `stored` (with provider object ID, MD5), session `completed`, moves bytes from `reserved_bytes` to `stored_bytes`, and enqueues `video.probe` (which later computes SHA-256 and promotes the object to `verified`). On mismatch the session is `failed`, the object is `corrupt`, and the researcher is told to retry that file.
6. **Crash window.** If the process dies after Drive confirms but before the commit, the session is left `finalizing`. The `storage.reconcile` job calls `findByTags({videoId})` and `stat`, compares size and MD5, and either completes the records or marks the session `failed`. No second copy is created because the retry first checks for an existing tagged object.
7. **Abandoned sessions.** `upload.expire` marks sessions `expired`, releases the reserved bytes, and calls `abortUpload`.

The running portal stages each accepted chunk in PostgreSQL `upload_chunks` before acknowledging it. Provider session failure creates a new provider session and sends those rows again. See `docs/UPLOAD_STAGING.md`. A container filesystem is not the durable copy.

### 6.1 Duplicate protection

- Same `client_file_key`: idempotent session (never a second record).
- Different keys, same name: separate Video IDs and stored objects.
- Same content (MD5/SHA-256) in the same submission: non-blocking hint to the researcher; stored anyway, flagged for admin review.
- Same content from another researcher: admin-only flag (`v_duplicate_objects`).
- ZIP entries: each accepted entry becomes its own video with its own ID. A second entry with the same path or name is **never silently skipped** (this replaces the existing `findChildFile` skip behaviour). Rejected entries are listed in `archives.inspection` with the reason.

## 7. Download lifecycle

1. Caller (admin UI or API client) requests a video's download.
2. `authorize(user, video)`: role and scope; review status and usage permission for dataset users; storage object status must be `stored` or `verified`.
3. Insert `audit_events` (and a `dataset_exports` row for batches).
4. `provider.getDownloadAccess`. For Drive this is `{kind:'proxy'}`, so the server issues a short-lived (minutes) HMAC-signed PetLens URL bound to the Video ID, user/token and expiry.
5. The signed URL request re-checks the signature, expiry and that the account is still active, then streams `provider.openRead(ref, range)` with `Content-Length`, `Accept-Ranges`, and `Content-Disposition` using the **original filename** (not the stored name).
6. Responses are `Cache-Control: private, no-store`. Range requests allow resuming. A mid-stream Drive error is retried once with the same range, otherwise the connection is dropped so the client resumes.

For a provider that supports signed URLs the same interface returns `{kind:'url'}` and the bytes bypass the PetLens host.

## 8. Integrity verification

| When | Check | Result |
|---|---|---|
| Upload complete | provider size equals declared size; provider `md5Checksum` equals browser MD5 | `stored` or `failed` |
| After upload (worker, during ffprobe) | stream the object once, compute SHA-256, store it | `verified` and canonical SHA-256 |
| Periodic (Phase 7) | `stat` for existence and size; sample re-hash | `last_verified_at`, or `missing`/`corrupt` with an alert |
| Before and after migration | SHA-256 of source equals SHA-256 of destination | migration proceeds or aborts |

Browser MD5 uses an incremental library (Web Crypto has no streaming MD5); this adds CPU on the client for large files, which Phase 7 performance testing must measure. If the browser MD5 is unavailable, the size check plus the worker's later SHA-256 still detect corruption, only later.

## 9. Error handling and retries

| Error class | Examples | Behaviour |
|---|---|---|
| Transient | network reset, 5xx, `429`, `403 rateLimitExceeded` | exponential backoff with jitter (for example 1, 2, 4, 8, 16 s, up to a maximum number of attempts); the chunk upload stays resumable |
| Resumable-state | `308` with an unexpected `Range` | trust the provider's reported offset; the relay re-slices from there |
| Session invalid | `404`/`410` on the session URI | mark session `expired`; the researcher restarts that file |
| Auth | `invalid_grant`, `401` | storage marked unhealthy, reservations paused, administrators alerted; no data is lost because nothing was committed as stored |
| Quota | storage full, daily cap | refuse new reservations with a clear message; existing sessions fail soft |
| Permanent | `403 forbiddenForParent`, file too large | session `failed`, error recorded in `upload_sessions.last_error`; never retried blindly |
| Integrity | size/MD5 mismatch | object `corrupt`, session `failed`, retry from the start for that file |

Errors returned to the browser carry a stable error code and a researcher-friendly message; provider details and Drive URLs never reach the browser or the logs (the Drive session URI is a bearer secret and is stored encrypted).

## 10. Migration to another provider

A future adapter (for example S3-compatible object storage) is added without touching the portal, dashboard or API:

1. Implement `StorageProvider` and run the shared **contract test suite** that every adapter must pass (create container, resumable upload with out-of-order and repeated chunks, range reads, missing objects, `findByTags`, delete).
2. Enable the new provider for new uploads by configuration (existing objects stay where they are; `storage_objects.provider` tells the system which adapter reads each object, so two providers can coexist indefinitely).
3. A **migration job** per object: `openRead` from the old provider, `beginUpload`/`uploadChunk` to the new one, compute SHA-256 on the way and compare it with the stored canonical SHA-256 (any mismatch aborts that object).
4. In one transaction: insert the new `storage_objects` row (`replaces_object_id` pointing to the old one, `verified`), and update `videos.storage_object_id` to it. **`videos.id`, `public_id`, dog links and all metadata are unchanged.**
5. Old object marked `retired` and kept for a retention window, then deleted only by an explicit, authorized action.
6. Update `storage_containers` for the new provider; the Sheets mirror shows the new provider and (convenience) object ID on its next sync. Dashboard links are unaffected because they use Video IDs.
7. Throttle the job (bandwidth and Drive's 750 GB/day), resumable per object, restartable at any point because each object is independently committed.

## 11. Development and test adapters

- `memory` adapter: Map-backed, supports all operations, used in unit tests (the existing tests already mock Google; they would move to this adapter).
- `local-fs` adapter: writes under a configured directory; used for local development and CI without Google credentials.
- Contract suite: one shared test file parameterized over all adapters; the Drive adapter runs it only against the dedicated **test Google account** in staging (Phase 2/8), never against production data.

## 12. What this design does not claim

It does not claim Drive behaves like an object store: no signed URLs, no atomic move with the database, duplicate names permitted, strict quotas, and token expiry rules that need operational care. Limits quoted here come from Google's documentation as of this writing and must be re-checked in staging before they are relied on.
