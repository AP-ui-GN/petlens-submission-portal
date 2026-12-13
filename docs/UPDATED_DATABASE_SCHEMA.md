# PetLens Updated Database Schema (Proposal)

**Status: PROPOSED. Nothing in this document is implemented.** No migration has been written or run. This is the design for Phase 1 (foundation) and Phases 2 to 6 (additions), reviewed against `docs/UPDATED_SYSTEM_ARCHITECTURE.md`.

Baseline of the existing code at commit `9bebdef` (unchanged since the audit at `31d403d`):

| Item | State |
|---|---|
| Database | `node:sqlite` file, default `data/petlens.sqlite` (`src/server/db.ts`). `[Existing-verified]` |
| `files` table | Used for upload sessions (idempotency key `${submissionId}:${name}:${size}`, `drive_session_url` stored in plain text). `[Existing-verified]` |
| `submissions` table | Created, **never written** (no `INSERT INTO submissions` anywhere); `consent_accepted_at` is therefore never populated. `[Existing-verified]` |
| `sync_jobs` table | Rows are inserted on a Sheets failure (`src/server/submissions.ts:189`); **nothing ever retries them**. `[Existing-verified]` |
| Migrations, backups, referential integrity | None. `[Missing]` |

No production data exists, so Phase 1 does **not** need a data migration from SQLite. The SQLite store is replaced, not converted.

## 1. Database choice

**PostgreSQL (managed), recommended.** Reasons tied to requirements:

- Concurrent writers: many researchers upload at once and a background worker also writes. SQLite is a single-file, single-host store; it does not survive an ephemeral container filesystem and cannot be shared between a web process and a separate worker host.
- Referential integrity and constraints are needed for the Dog / Video / Submission relationships (`FOREIGN KEY`, `CHECK`, partial unique indexes).
- Atomic counters and sequences that are never rolled back (needed for "never reuse an ID").
- `SELECT ... FOR UPDATE SKIP LOCKED` for a database-backed job queue (no Redis to operate).
- Point-in-time recovery from managed backups.
- `jsonb` for raw technical metadata and audit before/after snapshots.

Keeping SQLite was considered and rejected: it fails the "recovery after deployment restart" requirement on any host with an ephemeral disk and blocks a separate worker process.

Access layer (decision D1b): plain SQL migration files plus the `pg` driver, with `zod` (already a dependency) for validation. A query builder (Kysely) is optional. An ORM is not recommended; the schema is small and the constraints matter more than abstraction.

## 2. Conventions

- **Internal keys** are `bigint GENERATED ALWAYS AS IDENTITY`. **Public IDs** are text, derived from the identity value, unique, immutable.
- **Public ID format** (decision D3):
  - Submission `PL-<year>-<n>` where `n` is a per-year counter, zero padded to at least 4 digits, e.g. `PL-2026-0001`.
  - Dog `DOG-<n>`, Video `VID-<n>`, Document `DOC-<n>`, zero padded to at least 6 digits, e.g. `DOG-000001`. Padding grows past 6 digits rather than truncating:
    `'DOG-' || lpad(id::text, GREATEST(6, length(id::text)), '0')` as a `GENERATED ALWAYS AS (...) STORED` column. (A plain `lpad(x, 6)` would truncate at 7 digits, so the `GREATEST` form is required.)
- **Never reuse IDs.** Identity sequences never hand out a number twice, and `nextval` is not rolled back with a transaction. Gaps are expected (abandoned drafts, failed inserts) and are harmless: IDs are identifiers, not counts. Rows for dogs, videos, documents and submissions are never hard deleted by the application role (see 6). Removal is a status change plus erasure of personal data, which keeps the ID reserved.
- **Restore caveat.** Restoring a database backup can move a sequence backwards and make it reissue IDs that researchers already received. The restore runbook must advance every identity sequence and the `id_counters` table past the highest ID found in the Google Sheets mirror and audit log (suggest a margin of 10,000). This is a Phase 7 recovery-test item.
- **Timestamps** are `timestamptz`, set by the database (`now()`), UTC.
- **Soft delete:** `deleted_at timestamptz` where relevant. No `DELETE` privilege for the application role on identity tables.
- **Unknown values** use a companion status column, see 3.1.
- **Enumerations** are `text` with `CHECK` constraints for fixed workflow states. Researcher-facing vocabularies that PetLens must be able to extend (surface, camera angle, gait type, document category, usage permission) are small **reference tables** so values can change without a migration. Seed values are listed only as examples; the final lists must come from PetLens.
- **Required extensions:** `citext` (case-insensitive email). Nothing else is required.

### 3.1 Representing "unknown", "not provided", "not applicable"

Every optional researcher-supplied fact `F` has two columns: the value `F` (nullable, typed) and `F_status`.

`F_status` uses a shared domain `field_status`: `provided | unknown | not_provided | not_applicable`.

| Status | Meaning | `F` value |
|---|---|---|
| `provided` | Researcher gave a value | NOT NULL |
| `unknown` | Researcher explicitly said "I don't know" | NULL |
| `not_provided` | Researcher skipped it (the default) | NULL |
| `not_applicable` | Does not apply to this recording | NULL |

Constraint on every pair: `CHECK ((F_status = 'provided') = (F IS NOT NULL))`.

Researchers are never forced to guess. Dashboards treat `not_provided` as "missing metadata" and `unknown` as "answered, not known". The two are distinguishable on purpose.

## 3. Entity relationship diagram

```mermaid
erDiagram
    researchers ||--o{ submissions : submits
    organizations ||--o{ submissions : "affiliated with"
    submissions ||--|| consent_records : "accepted at"
    consent_versions ||--o{ consent_records : "version of"
    submissions ||--o{ dog_entries : contains
    dogs ||--o{ dog_entries : "described by"
    dog_entries ||--o{ dog_match_candidates : "may match"
    dogs ||--o{ dog_match_candidates : "candidate"
    dog_entries ||--o{ videos : "has recordings"
    submissions ||--o{ videos : contains
    submissions ||--o{ documents : contains
    submissions ||--o{ archives : contains
    archives ||--o{ videos : "extracted into"
    videos ||--o| video_technical_metadata : "technical facts"
    videos }o--|| storage_objects : "bytes in"
    documents }o--|| storage_objects : "bytes in"
    archives }o--|| storage_objects : "original in"
    storage_containers ||--o{ storage_objects : holds
    submissions ||--o{ storage_containers : "folders"
    storage_objects ||--o{ upload_sessions : "uploaded by"
    submissions ||--o{ upload_sessions : "tracked in"
    videos ||--o{ review_decisions : "decided by"
    submissions ||--o{ review_decisions : "decided by"
    admin_users ||--o{ review_decisions : makes
    admin_users ||--o{ api_tokens : owns
    admin_users ||--o{ admin_sessions : "signs in"
    admin_users ||--o{ access_grants : "granted"
    admin_users ||--o{ dataset_exports : requests
    surface_types ||--o{ videos : classifies
    camera_angles ||--o{ videos : classifies
    gait_types ||--o{ videos : classifies
    usage_permission_types ||--o{ videos : "permits"
    usage_permission_types ||--o{ submissions : "default for"
    document_categories ||--o{ documents : classifies
```

`sheet_sync_state`, `audit_events` and `id_counters` reference entities by `(type, id)` and are deliberately not foreign-keyed so they survive entity changes.

## 4. Tables

Types are PostgreSQL. `PK` primary key, `FK` foreign key, `UQ` unique. "pub" means the generated public ID column.

### 4.1 People and organizations

**`researchers`**: one row per distinct email. No login, no password; this is a contact record only.

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK |
| email | citext | NOT NULL, UQ |
| full_name | text | NOT NULL (latest value submitted) |
| created_at / last_seen_at | timestamptz | |

**`organizations`**: company, university or institution.

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK |
| name | text | NOT NULL, as first entered |
| name_normalized | text | NOT NULL, UQ (lower-case, whitespace collapsed). Exact-match only, no fuzzy merging. |
| created_at | timestamptz | |

Administrators may merge duplicate organizations later through an audited action. This is the only automatic matching the design performs, and it is exact-string only.

### 4.2 Submissions and consent

**`submissions`**

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK |
| public_id | text generated | UQ; `PL-<year>-<seq>` |
| year / seq_in_year | int / int | UQ together; seq allocated from `id_counters` |
| researcher_id | bigint | FK researchers, NOT NULL |
| organization_id | bigint | FK organizations, NOT NULL |
| idempotency_key | uuid | NOT NULL, UQ. Sent by the browser on create so a double-click or retry returns the same submission. |
| access_token_hash | bytea | NOT NULL. SHA-256 of a random 256-bit token returned once at create. This token, **not** the public ID, authorizes uploads (the public ID is sequential and guessable). |
| field_of_research | text | NOT NULL |
| research_details | text | max 8000 (existing limit) |
| notes | text | existing required "Additional notes" field (see decision D15) |
| default_usage_permission_code | text | FK usage_permission_types, nullable; videos inherit it |
| default_usage_permission_status | field_status | |
| intake_status | text | CHECK in `draft, uploading, finalizing, finalized, abandoned` |
| is_partial | boolean | NOT NULL default false. True when finalized with failed or missing files. |
| planned_file_count / planned_bytes | int / bigint | what the researcher selected |
| reserved_bytes / stored_bytes | bigint | atomic size accounting; CHECK `reserved_bytes + stored_bytes <= limit` enforced in the reserve statement |
| finalized_at | timestamptz | NULL until finalized |
| row_version | bigint | bumped by trigger on every change (drives Sheets sync, see 4.9) |
| created_at / updated_at | timestamptz | |

`review_status` for a submission is **derived** from its videos and documents plus `review_decisions` (a view), not stored, to avoid two sources of truth. See `v_submission_summary`.

**`consent_versions`**: the consent wording PetLens supplies. The application never authors legal text.

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK |
| version_label | text | NOT NULL, UQ, e.g. a label chosen by PetLens |
| body_text | text | NOT NULL, exactly as approved by PetLens |
| body_sha256 | bytea | NOT NULL |
| effective_from / retired_at | timestamptz | at most one current version |
| created_by | bigint | FK admin_users |

Rows are immutable after first use (trigger rejects `UPDATE` of `body_text`).

**`consent_records`**: immutable evidence of acceptance.

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK |
| submission_id | bigint | FK submissions, NOT NULL |
| consent_version_id | bigint | FK consent_versions, NOT NULL |
| accepted_at | timestamptz | NOT NULL default `now()` (server clock, never the browser's) |
| accepted_name / accepted_email | text / citext | snapshot at acceptance |
| body_sha256 | bytea | copy of the version hash at that moment |
| client_context | jsonb | user agent, UI build id; IP only as a salted hash (retention policy is decision D11) |

UQ `(submission_id, consent_version_id)`. The server rejects `create` without a current `consent_version_id` and accepts no client timestamp.

### 4.3 Reference tables (identical shape)

`surface_types`, `camera_angles`, `gait_types`, `document_categories`, `usage_permission_types`

| Column | Type | Notes |
|---|---|---|
| code | text | PK, stable machine value |
| label | text | NOT NULL, shown to researchers |
| description | text | |
| is_active | boolean | retired values stay valid for old rows |
| sort_order | int | |

`usage_permission_types` additionally has `allows_dataset_access boolean NOT NULL` (what dataset users may see) and `description` holds PetLens-approved wording. **PetLens must supply the codes and wording**; the design does not invent legal categories. A video with an unknown or missing permission is treated as the most restrictive case (reviewers only) until a person sets it.

### 4.4 Dogs

**`dogs`**: a persistent identity. Holds no per-submission facts.

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK |
| public_id | text generated | UQ; `DOG-000001` |
| status | text | CHECK `active, merged, withdrawn` |
| merged_into_dog_id | bigint | FK dogs (self); NOT NULL iff status = `merged`. Always points to the final surviving dog (chains are flattened on merge). |
| confirmed_breed | text | set only by an administrator |
| created_from_entry_id | bigint | the dog entry that first created it (informational) |
| created_at / updated_at | timestamptz | |
| row_version | bigint | trigger-bumped |

A dog row is never deleted. A merged dog keeps its ID forever as an alias that resolves to the survivor.

**`dog_entries`**: what one submission says about one dog. A submission has many; a dog (over time) has many.

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK |
| submission_id | bigint | FK submissions, NOT NULL |
| dog_id | bigint | FK dogs, NOT NULL. Starts as a **new provisional dog**; changed only by an administrator link action. |
| client_ref | uuid | NOT NULL; browser-generated, UQ with submission_id (idempotent create) |
| researcher_label | text | the researcher's own name or tag for the dog; never used for matching on its own |
| breed_reported / breed_reported_status | text / field_status | |
| age_months / age_months_status | int / field_status | age at this submission |
| weight_kg / weight_kg_status | numeric(6,2) / field_status | weight at this submission |
| claimed_dog_public_id | text | optional "this is DOG-000001 from my earlier submission". An **unverified claim**, never acted on automatically. |
| notes | text | |
| created_at / updated_at / row_version | | |

Age and weight live on the entry because they change over time; breed is stable, so the entry stores what was reported and `dogs.confirmed_breed` stores what PetLens confirmed. The effective breed shown in dashboards is `COALESCE(dogs.confirmed_breed, latest breed_reported)`.

**`dog_match_candidates`**: the administrator-controlled identity process.

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK |
| dog_entry_id | bigint | FK dog_entries |
| candidate_dog_id | bigint | FK dogs |
| signal | text | CHECK `claimed_id, same_researcher_label, same_researcher_attributes, admin_search` |
| detail | jsonb | why it was suggested |
| status | text | CHECK `pending, confirmed, rejected` |
| decided_by / decided_at | bigint / timestamptz | FK admin_users |

UQ `(dog_entry_id, candidate_dog_id)`. Candidates are **suggestions only**. Filename, breed or name equality never links dogs. Confirming a candidate runs one audited transaction: set `dog_entries.dog_id`, mark the provisional dog `merged`, write `audit_events`. A confirmed link can be undone (split) by an administrator through a second audited action; no information is destroyed.

### 4.5 Videos, documents, archives

**`videos`**: one row per recording.

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK |
| public_id | text generated | UQ; `VID-000001` |
| submission_id | bigint | FK submissions, NOT NULL |
| dog_entry_id | bigint | FK dog_entries, **nullable**: a researcher may not know which dog; such videos appear in "missing metadata" until an administrator assigns them |
| storage_object_id | bigint | FK storage_objects, UQ, NOT NULL. The only link to the bytes (see STORAGE_PROVIDER_DESIGN). |
| source_archive_id | bigint | FK archives, nullable (set when extracted from a ZIP) |
| archive_entry_path | text | nullable |
| client_file_key | text | NOT NULL; browser-generated per selected file |
| recorded_on / recorded_on_status | date / field_status | |
| surface_code / surface_status | text FK / field_status | |
| camera_angle_code / camera_angle_status | text FK / field_status | |
| gait_type_code / gait_type_status | text FK / field_status | |
| is_slow_motion / is_slow_motion_status | boolean / field_status | researcher-declared; technical fps is stored separately and the two can be compared |
| usage_permission_code / usage_permission_status | text FK / field_status | NULL means "inherit `submissions.default_usage_permission_code`"; effective value is `COALESCE` |
| review_status | text | CHECK `incoming, approved, rejected, testing, on_hold`, default `incoming`. Changed only by a human through `review_decisions`. |
| notes | text | |
| deleted_at | timestamptz | soft delete only |
| created_at / updated_at / row_version | | |

UQ `(submission_id, client_file_key)`. Original filename, size, MIME type and format are stored **once**, on `storage_objects`, and exposed through the `v_video_full` view.

**`video_technical_metadata`**: 1:1 with `videos`; extracted by a worker; never alters the original file.

| Column | Type | Notes |
|---|---|---|
| video_id | bigint | PK and FK videos |
| status | text | CHECK `pending, succeeded, failed, unsupported` |
| duration_ms | bigint | |
| width / height | int | |
| frame_rate_num / frame_rate_den | int | exact rational; avoids float rounding |
| fps_average | numeric(8,3) | convenience |
| video_codec / audio_codec | text | |
| container_format | text | |
| bit_rate | bigint | |
| rotation_degrees | int | |
| source_sha256 | bytea | hash of the exact bytes analyzed |
| extractor / extractor_version | text | e.g. `ffprobe` and its version |
| raw | jsonb | full tool output |
| extracted_at / last_error | timestamptz / text | |

**`documents`**: supporting documents (PDF, protocols, papers).

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK |
| public_id | text generated | UQ; `DOC-000001` |
| submission_id | bigint | FK |
| storage_object_id | bigint | FK, UQ, NOT NULL |
| category_code | text | FK document_categories, nullable |
| client_file_key | text | UQ with submission_id |
| description | text | |
| deleted_at, created_at, updated_at, row_version | | |

**`archives`**: a submitted ZIP dataset.

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK |
| submission_id | bigint | FK |
| storage_object_id | bigint | FK, UQ. The **original ZIP is retained** by default (decision D5). |
| client_file_key | text | UQ with submission_id |
| status | text | CHECK `uploaded, inspecting, extracted, rejected, failed` |
| entry_count / expanded_bytes | int / bigint | |
| plan | jsonb | researcher's per-entry dog assignment taken from the in-browser ZIP listing |
| inspection | jsonb | per entry: accepted or rejected with reason, and the resulting `video_id` or `document_id` |
| rejection_reason | text | |
| created_at / updated_at | | |

The inspection limits are the existing ones in `src/lib/limits.ts`, and the checks are those already in `src/server/uploads/extract-zip.ts`.

### 4.6 Storage

**`storage_containers`**: provider-independent folder or prefix record.

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK |
| submission_id | bigint | FK |
| kind | text | CHECK `root, videos, dataset, documents` |
| provider | text | e.g. `gdrive` |
| provider_container_id | text | the Drive folder ID, or an object prefix |
| display_path | text | human readable, informational only |
| created_at | timestamptz | |

UQ `(submission_id, kind)`. This is what makes "reuse an existing submission folder safely" a constraint rather than a search by name.

**`storage_objects`**: one row per stored byte sequence. See `docs/STORAGE_PROVIDER_DESIGN.md`.

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK; the internal storage object ID |
| provider | text | NOT NULL |
| provider_object_id | text | provider's own ID (a Drive file ID today) |
| container_id | bigint | FK storage_containers |
| stored_name | text | name used in the provider, `VID-000123__<sanitized original>` |
| original_filename | text | exactly what the researcher's file was called |
| size_bytes | bigint | NOT NULL |
| mime_type | text | |
| file_extension | text | |
| md5 | bytea | verified end to end against the provider |
| sha256 | bytea | canonical, provider-independent checksum |
| status | text | CHECK `pending, stored, verified, missing, corrupt, retired` |
| replaces_object_id | bigint | FK storage_objects (set on migration to a new provider) |
| created_at / stored_at / last_verified_at / retired_at | timestamptz | |

UQ `(provider, provider_object_id)` where `provider_object_id` is not null. Nothing else in the database stores a Drive ID.

**`upload_sessions`**: durable resumable-upload state (replaces the SQLite `files` table).

| Column | Type | Notes |
|---|---|---|
| id | uuid | PK, returned to the browser |
| submission_id | bigint | FK |
| client_file_key | text | UQ with submission_id (this is the idempotency key; replaces `submissionId:name:size`, which collides for two different same-named files of equal size) |
| kind | text | CHECK `video, document, archive` |
| storage_object_id | bigint | FK, UQ |
| planned_size | bigint | |
| uploaded_bytes | bigint | offset the provider has confirmed |
| status | text | CHECK `reserved, uploading, finalizing, completed, failed, expired, aborted` |
| provider_state_enc | bytea | the provider's session handle (Drive resumable URL), encrypted at rest with an application key |
| client_md5 | bytea | hash declared by the browser, verified at completion |
| attempt_count / last_error | int / text | |
| expires_at | timestamptz | |
| created_at / updated_at | | |

### 4.7 Review

**`review_decisions`**: append-only record of every human decision.

| Column | Type | Notes |
|---|---|---|
| id | bigint identity | PK |
| submission_id / video_id | bigint / bigint | FK; `CHECK (num_nonnulls(submission_id, video_id) = 1)` |
| decision | text | CHECK `approved, rejected, testing, on_hold, reopened` |
| reason | text | |
| decided_by | bigint | FK admin_users, NOT NULL |
| decided_at | timestamptz | |
| relocation | jsonb | set only if the administrator also chose to move the Drive file; nothing is moved otherwise |

`videos.review_status` is updated in the same transaction as the decision row. A decision never moves a file by itself.

### 4.8 Administration and access

**`admin_users`**: `id`, `email citext UQ`, `display_name`, `role` CHECK `owner, admin, reviewer, dataset_user`, `status` CHECK `active, disabled`, `created_by`, `created_at`, `last_login_at`. There are no researcher accounts.

**`admin_sessions`** (or the equivalent tables of the chosen auth library): `id_hash bytea PK`, `user_id`, `created_at`, `expires_at`, `ip_hash`, `user_agent`.

**`api_tokens`**: `id`, `user_id` FK, `name`, `token_hash bytea UQ` (only the hash is stored), `prefix text` (first characters, for identification), `scopes text[]`, `expires_at NOT NULL`, `last_used_at`, `revoked_at`, `created_at`.

**`access_grants`** (Phase 6, optional): restricts a `dataset_user` to a subset. `id`, `user_id`, `scope_type` CHECK `all_approved, submission, dog`, `scope_id`, `expires_at`, `created_by`, `created_at`.

### 4.9 Synchronization, exports, audit

**`sheet_sync_state`**: level-triggered mirror state (design detail in the architecture document, section 11).

| Column | Type | Notes |
|---|---|---|
| entity_type | text | `submission, dog, video, document` |
| entity_id | bigint | |
| tab | text | `SUBMISSIONS, DOG INVENTORY, VIDEO INVENTORY, DOCUMENT INVENTORY` |
| desired_version | bigint | latest `row_version` of the entity |
| synced_version | bigint | version last written to the sheet |
| row_hash | bytea | hash of the rendered row (skips no-op writes) |
| status | text | CHECK `pending, syncing, synced, failed` |
| attempts / next_attempt_at / last_error | int / timestamptz / text | backoff |
| last_synced_at | timestamptz | |

PK `(entity_type, entity_id, tab)`. A trigger on each mirrored table upserts `desired_version`, so no update can be missed. This replaces the unused `sync_jobs`.

**`dataset_exports`**: `id`, `requested_by` (FK admin_users), `token_id` (FK api_tokens, nullable), `kind` CHECK `csv, json, manifest, batch_zip`, `filter jsonb`, `include_pii boolean`, `row_count`, `status`, `created_at`, `completed_at`. The export file is streamed and not stored; this table is the accountability record.

**`audit_events`**: append-only. `id bigint identity`, `occurred_at timestamptz`, `actor_type` CHECK `admin, api_token, researcher, system`, `actor_id text`, `action text`, `entity_type text`, `entity_id text`, `before jsonb`, `after jsonb`, `request_id text`, `ip_hash text`. The application role has `INSERT` and `SELECT` only.

**`id_counters`**: `(counter_name text, scope int, last_value bigint, PK(counter_name, scope))`, used for `submission_seq` per year. Allocation `INSERT ... ON CONFLICT DO UPDATE SET last_value = last_value + 1 RETURNING last_value` runs in a short transaction that commits as part of creating the submission draft.

**Background jobs:** managed by the job library's own schema (decision D2b, recommended `pg-boss`) or a minimal `jobs` table. Not mirrored here to avoid documenting a library's internals.

## 5. Indexes

| Index | Purpose |
|---|---|
| `submissions (public_id)` UQ, `(year, seq_in_year)` UQ, `(idempotency_key)` UQ, `(researcher_id)`, `(intake_status, created_at)` | lookup, dashboard queue |
| `dog_entries (submission_id)`, `(dog_id)`, `(submission_id, client_ref)` UQ | |
| `videos (submission_id)`, `(dog_entry_id)`, `(storage_object_id)` UQ, `(review_status)`, `(recorded_on)`, `(surface_code)`, `(gait_type_code)`, `(camera_angle_code)`, `(submission_id, client_file_key)` UQ | dashboard filters |
| `storage_objects (sha256)` (partial, NOT NULL), `(md5)` | duplicate detection |
| `storage_objects (provider, provider_object_id)` UQ | one row per provider object |
| `upload_sessions (status, expires_at)`, `(submission_id, client_file_key)` UQ | expiry sweeper, idempotency |
| `sheet_sync_state (status, next_attempt_at)` partial where `status <> 'synced'` | worker pick-up |
| `audit_events (entity_type, entity_id, occurred_at)`, `(actor_id, occurred_at)` | review trail |
| `researchers (email)` UQ, `organizations (name_normalized)` UQ | exact lookup |
| `dog_match_candidates (status)` partial where `pending` | review queue |

## 6. Data integrity rules

1. **Foreign keys everywhere** listed above, `ON DELETE RESTRICT`.
2. **Application role has no `DELETE`** on `submissions`, `researchers`, `dogs`, `dog_entries`, `videos`, `documents`, `archives`, `storage_objects`, `consent_*`, `review_decisions`, `audit_events`. A separate, audited administrative procedure handles legally required erasure by blanking personal fields and setting `deleted_at`/`status`, never by removing the row (the ID stays reserved).
3. **Immutable rows:** `consent_records`, `consent_versions.body_text` (after first use), `review_decisions`, `audit_events` reject `UPDATE`/`DELETE` through triggers.
4. **Size limit is enforced in one atomic statement:** `UPDATE submissions SET reserved_bytes = reserved_bytes + $n WHERE id = $1 AND reserved_bytes + stored_bytes + $n <= $limit RETURNING ...`; zero rows means rejected. This removes the read-Drive-then-upload race in the current code and the per-host lock directory.
5. **Idempotent creation:** `submissions.idempotency_key`, `dog_entries (submission_id, client_ref)`, `videos/documents/archives (submission_id, client_file_key)` and `upload_sessions (submission_id, client_file_key)` make every create a safe retry. Two files with the same name are two different `client_file_key`s and therefore two rows, two Video IDs and two stored objects. **Filenames are never keys.**
6. **One-to-one bytes:** `videos.storage_object_id`, `documents.storage_object_id` and `archives.storage_object_id` are UQ and NOT NULL, so a recording cannot lose its file reference and two recordings cannot silently share one object.
7. **Unknown values:** the `(F_status = 'provided') = (F IS NOT NULL)` check on every pair.
8. **Merged dogs:** `status = 'merged'` implies `merged_into_dog_id IS NOT NULL` and the target is `active`; a merge may not create a chain or a cycle.
9. **State transitions** (`intake_status`, `upload_sessions.status`, `storage_objects.status`) change only through `UPDATE ... WHERE status IN (allowed previous states)`; a stale writer matches zero rows.
10. **Finalize is idempotent:** `UPDATE submissions SET intake_status = 'finalized' ... WHERE id = $1 AND intake_status IN ('draft','uploading','finalizing')`; repeat calls return the stored result.
11. **Mirror versions:** `row_version` is bumped by a `BEFORE UPDATE` trigger; sync compares versions, not timestamps.
12. **Roles:** `petlens_migrator` (DDL), `petlens_app` (DML, restricted as in rule 2), `petlens_readonly` (reporting and the sync worker's reads).

## 7. Required migrations (sequence, none written yet)

All are additive. No migration drops or rewrites data (the "no destructive migrations" rule). SQLite is simply retired in Phase 1 because nothing in it is production data.

| # | Migration | Phase |
|---|---|---|
| 0001 | extensions (`citext`), `field_status` domain, roles, `id_counters`, `audit_events`, immutability trigger function | 1 |
| 0002 | `researchers`, `organizations`, `submissions`, `consent_versions`, `consent_records`, `usage_permission_types` | 1 |
| 0003 | `storage_containers`, `storage_objects`, `upload_sessions` | 1 and 2 |
| 0004 | reference tables (`surface_types`, `camera_angles`, `gait_types`, `document_categories`) and seed rows supplied by PetLens | 3 |
| 0005 | `dogs`, `dog_entries`, `dog_match_candidates`, `videos`, `documents`, `archives` | 3 |
| 0006 | `video_technical_metadata`, `sheet_sync_state`, mirror-version triggers, job tables | 4 |
| 0007 | `admin_users`, `admin_sessions`, `review_decisions`, views `v_video_full`, `v_submission_summary`, `v_video_missing_metadata`, `v_duplicate_objects` | 5 |
| 0008 | `api_tokens`, `dataset_exports`, `access_grants` | 6 |

Rules for every migration: forward-only, reviewed before running, tested on a copy, expand-then-contract for any column change.

## 8. Views (read models)

- `v_video_full`: video joined to its dog entry, dog (with alias resolution), submission, researcher, organization, storage object and technical metadata. The single source for dashboard, CSV, JSON, API and Sheets rows.
- `v_submission_summary`: counts of dogs, videos, documents, failed uploads, pending review, missing metadata per submission, and the derived review status.
- `v_video_missing_metadata`: videos with any `not_provided` status, no dog entry, or failed technical extraction.
- `v_duplicate_objects`: storage objects sharing a `sha256` (or `md5` before SHA-256 exists). Admin-only; duplicates are flagged, never auto-merged or skipped.

## 9. Example records

Submission `PL-2026-0001`, one researcher, two dogs, five videos, one ZIP (ids shown are the generated public IDs).

`researchers`

| id | email | full_name |
|---|---|---|
| 1 | a.rivera@example-univ.edu | Ana Rivera |

`submissions`

| id | public_id | organization | intake_status | is_partial |
|---|---|---|---|---|
| 1 | PL-2026-0001 | Example University | finalized | false |

`dogs` and `dog_entries`

| dog | dog_entry | researcher_label | breed_reported (status) | age_months (status) | weight_kg (status) |
|---|---|---|---|---|---|
| DOG-000001 | 1 | Max | Labrador Retriever (provided) | 48 (provided) | NULL (unknown) |
| DOG-000002 | 2 | Luna | NULL (not_provided) | 24 (provided) | 18.50 (provided) |

`videos` (excerpt)

| public_id | dog_entry | storage object | recorded_on | surface | gait | slow motion |
|---|---|---|---|---|---|---|
| VID-000001 | 1 | 101 | 2026-03-02 (provided) | treadmill | trot | false |
| VID-000002 | 1 | 102 | 2026-03-02 (provided) | treadmill | walk | false |
| VID-000003 | 1 | 103 | NULL (unknown) | NULL (not_provided) | NULL (not_provided) | NULL (not_provided) |
| VID-000004 | 2 | 104 | 2026-03-09 | grass | NULL (unknown) | true |
| VID-000005 | NULL | 105 | NULL | NULL | NULL | NULL |

`VID-000005` has no dog entry and appears in `v_video_missing_metadata`.

`storage_objects` (excerpt)

| id | provider | provider_object_id | stored_name | original_filename | status |
|---|---|---|---|---|---|
| 101 | gdrive | `1AbC...` | `VID-000001__IMG_0001.mp4` | IMG_0001.mp4 | verified |
| 102 | gdrive | `1DeF...` | `VID-000002__IMG_0001.mp4` | IMG_0001.mp4 | verified |

Two files called `IMG_0001.mp4` yield two Video IDs and two objects. Neither is skipped.

A later submission `PL-2026-0042` contains `dog_entry 77`, whose researcher claims `DOG-000001`. The entry initially receives its own provisional dog `DOG-000311` and a `dog_match_candidates` row (`signal = claimed_id`, `status = pending`). After an administrator confirms, `DOG-000311` becomes `merged` into `DOG-000001`, entry 77 points at `DOG-000001`, and `DOG-000001` now has recordings from two submissions. `DOG-000311` still exists as an alias.

## 10. What this schema deliberately does not contain

No researcher accounts or passwords, no project or team tables, no video analysis or AI-processing tables, and no automatic approval or rejection fields. `review_status` can only be changed through a `review_decisions` row created by an authenticated human.
