# PetLens API and Dataset Access Design (Proposal)

**Status: PROPOSED.** There is no admin area, token system, API, export, or Python client today **[Missing]**. Nothing here is implemented. Context: `docs/UPDATED_SYSTEM_ARCHITECTURE.md`; tables: `docs/UPDATED_DATABASE_SCHEMA.md`; storage behaviour: `docs/STORAGE_PROVIDER_DESIGN.md`. Delivered in Phase 6 (the admin dashboard in Phase 5 provides the same capabilities in the UI). No AI processing is part of this design.

## 1. Principles

- Read access to datasets goes only through PetLens: **no Google credentials ever leave the server**.
- The database decides who may see what. Files stream through the PetLens server after an authorization check (Drive has no signed URLs).
- Every metadata export and every file download is audited.
- Researcher PII (name, email, organization) is excluded from dataset-user access and from exports by default.
- Pagination is cursor-based; large downloads are individual files, not one huge archive.

## 2. Authentication

| Caller | Mechanism |
|---|---|
| Public researcher | none; limited to the submission endpoints (`/api/submissions`, `/api/uploads`), protected by upload token, Turnstile, rate limits, Origin check |
| PetLens administrator in a browser | Google sign-in, allowlist in `admin_users`, server-side session cookie (HttpOnly, Secure, SameSite=Lax), CSRF protection on state-changing routes |
| Script, training environment, automated service | `Authorization: Bearer <token>` |

### 2.1 API tokens

- Created by an `owner` or `admin` in the dashboard for a specific user (or service), with a name, **scopes** and a **mandatory expiry** (default 90 days).
- Format: `pl_` + 32 random bytes, base64url. Shown **once**. Only a SHA-256 hash and a short prefix (for identification) are stored in `api_tokens`.
- Revocable instantly (`revoked_at`); `last_used_at` recorded; use of a token is rate limited and audited.
- A token never exceeds the role of its owner: scopes only narrow it.
- Tokens are not accepted in query strings (they leak into logs). Only the `Authorization` header.

### 2.2 Scopes

`submissions:read`, `dogs:read`, `videos:read`, `videos:download`, `exports:create`, `pii:read`, plus admin-only `tokens:manage`, `review:write`, `dogs:link`.

## 3. Authorization

| Capability | owner | admin | reviewer | dataset_user | service token |
|---|---|---|---|---|---|
| List submissions (with researcher PII) | yes | yes | yes | no | scope `pii:read` only |
| List dogs and videos | yes | yes | yes | approved and permitted only | per owner role |
| Read recording metadata | yes | yes | yes | approved and permitted only | per owner role |
| Download a recording | yes | yes | only if granted | approved and permitted only | per owner role |
| CSV/JSON export | yes | yes | metadata only | approved and permitted only, no PII | per owner role |
| Create download manifest | yes | yes | no | yes (permitted set) | yes |
| Review decisions | yes | yes | yes | no | no |
| Link dogs | yes | yes | no | no | no |
| Manage users and tokens | yes | no | no | no | no |

**Dataset-user rule** (evaluated per video, server-side, on every call): `review_status = 'approved'` **and** the effective usage permission (`COALESCE(video override, submission default)`) has `allows_dataset_access = true` **and** the storage object is `stored` or `verified` **and** the user's optional `access_grants` scope (all approved, one submission, or one dog) includes it. An unknown or missing permission counts as **not allowed**. Videos failing the rule are indistinguishable from missing (`404`), not `403`, so existence is not leaked.

Approval remains human: nothing in the API or the Python client can change `review_status`.

## 4. Conventions

- Base path `/api/v1`, JSON, UTF-8, ISO 8601 UTC timestamps.
- IDs in URLs are the public IDs (`PL-2026-0001`, `DOG-000001`, `VID-000001`).
- Pagination: `?limit=100&cursor=<opaque>` (max 500); response contains `next_cursor` or `null`. Ordering is stable (by internal ID).
- Filters are plain query parameters, combined with AND; repeated or comma values mean OR within a field.
- Errors use RFC 7807 problem details: `{"type","title","status","detail","code"}`.
- Rate limits per token; `429` with `Retry-After`.
- Metadata values with unknown status are returned as `{ "status": "unknown", "value": null }` (see section 8) so clients can distinguish unknown from missing.

## 5. Endpoints

### 5.1 Data

| Method and path | Purpose | Required scope |
|---|---|---|
| `GET /api/v1/me` | caller identity, role, scopes, token expiry | any |
| `GET /api/v1/submissions` | list; filters `status`, `created_from`, `created_to`, `q` (ID) | `submissions:read` |
| `GET /api/v1/submissions/{id}` | one submission with counts | `submissions:read` |
| `GET /api/v1/dogs` | list; filters `breed`, `submission`, `has_unassigned` | `dogs:read` |
| `GET /api/v1/dogs/{id}` | dog, entries, and its videos (across submissions) | `dogs:read` |
| `GET /api/v1/videos` | list; filters below | `videos:read` |
| `GET /api/v1/videos/{id}` | full metadata incl. technical metadata | `videos:read` |
| `GET /api/v1/videos/{id}/download` | issues a short-lived download reference | `videos:download` |
| `POST /api/v1/downloads/manifest` | manifest for a filtered or explicit set | `videos:download` |
| `GET /api/v1/exports/videos.csv` | recording metadata CSV | `exports:create` |
| `GET /api/v1/exports/dogs.csv` | dog metadata CSV | `exports:create` |
| `GET /api/v1/exports/dataset.json` | nested JSON | `exports:create` |

**Video list filters:** `breed`, `gait_type`, `surface`, `camera_angle`, `recorded_from`, `recorded_to`, `upload_status`, `review_status`, `usage_permission`, `submission`, `dog`, `slow_motion`, `min_fps`, `min_duration_s`, `missing_metadata=true`, `format`.

### 5.2 Signed file delivery

`GET /files/{signed}` (not under `/api/v1`): the URL issued by `download` or inside a manifest. The path carries an HMAC-signed payload (video ID, token or user ID, expiry, nonce). Supports `Range`. Re-checks the signature, expiry, and that the user or token is still active. Response `Cache-Control: private, no-store`.

### 5.3 Administration

| Method and path | Purpose | Role |
|---|---|---|
| `POST /api/v1/admin/tokens` | create token | owner |
| `GET /api/v1/admin/tokens` | list (prefix, scopes, expiry, last used) | owner |
| `DELETE /api/v1/admin/tokens/{id}` | revoke | owner |

Review and dog-link actions are dashboard actions (server actions with CSRF protection); an authenticated REST equivalent can be added later but is **not** part of the dataset-user surface.

## 6. Request and response examples (illustrative)

`GET /api/v1/videos?breed=Labrador&gait_type=trot&limit=2`

```json
{
  "data": [
    {
      "id": "VID-000001",
      "submission_id": "PL-2026-0001",
      "dog_id": "DOG-000001",
      "original_filename": "IMG_0001.mp4",
      "size_bytes": 734003200,
      "format": "mp4",
      "recorded_on": { "status": "provided", "value": "2026-03-02" },
      "surface": { "status": "provided", "value": "treadmill" },
      "camera_angle": { "status": "not_provided", "value": null },
      "gait_type": { "status": "provided", "value": "trot" },
      "is_slow_motion": { "status": "unknown", "value": null },
      "usage_permission": { "status": "provided", "value": "<code supplied by PetLens>" },
      "review_status": "approved",
      "upload_status": "verified",
      "technical": {
        "status": "succeeded", "duration_ms": 31840, "width": 1920, "height": 1080,
        "fps": 59.94, "video_codec": "h264", "container": "mov,mp4"
      },
      "sha256": "9f2c...e1",
      "links": { "self": "/api/v1/videos/VID-000001", "download": "/api/v1/videos/VID-000001/download" }
    }
  ],
  "next_cursor": "eyJpZCI6Mn0"
}
```

`GET /api/v1/videos/VID-000001/download`

```json
{
  "video_id": "VID-000001",
  "filename": "IMG_0001.mp4",
  "size_bytes": 734003200,
  "sha256": "9f2c...e1",
  "url": "https://<host>/files/<signed>",
  "expires_at": "2026-12-12T15:30:00Z"
}
```

`POST /api/v1/downloads/manifest`

```json
{ "filter": { "breed": ["Labrador"], "gait_type": ["trot"], "review_status": ["approved"] }, "max_files": 500 }
```

```json
{
  "manifest_id": "MAN-000042",
  "created_at": "2026-12-12T15:00:00Z",
  "expires_at": "2026-12-12T15:30:00Z",
  "file_count": 2,
  "total_bytes": 1468006400,
  "files": [
    { "video_id": "VID-000001", "dog_id": "DOG-000001", "filename": "IMG_0001.mp4",
      "size_bytes": 734003200, "sha256": "9f2c...e1", "url": "https://<host>/files/<signed>" }
  ]
}
```

Manifest URLs are short-lived. A client with an expired manifest simply requests it again (`POST` with the same filter); individual `files[].url` can also be refreshed through `GET /videos/{id}/download`.

Error example: `GET /api/v1/videos/VID-999999` (nonexistent, or not permitted)

```json
{ "type": "about:blank", "title": "Not found", "status": 404, "code": "not_found" }
```

## 7. CSV structure

`exports/videos.csv` (UTF-8 with header, RFC 4180 quoting, one row per video). A leading `=`, `+`, `-`, `@` in a text value is prefixed with `'` to prevent spreadsheet formula injection.

| Column | Notes |
|---|---|
| video_id, dog_id, submission_id | public IDs |
| dog_status | `active` or the surviving dog if merged |
| breed, breed_source | confirmed or reported; `breed_source` = `confirmed` or `reported` |
| age_months, weight_kg | per submission entry |
| recorded_on, surface, camera_angle, gait_type, is_slow_motion | value column |
| recorded_on_status, surface_status, camera_angle_status, gait_type_status, is_slow_motion_status | `provided/unknown/not_provided/not_applicable` |
| usage_permission, usage_permission_status | effective value |
| original_filename, size_bytes, format, sha256 | |
| duration_ms, width, height, fps, video_codec | technical metadata (blank if not extracted) |
| review_status, upload_status | |
| storage_provider | provider name (no provider object ID by default) |
| uploaded_at | |

Optional, only with `pii:read` and `include_pii=true` (audited): `researcher_name`, `researcher_email`, `organization`.

`exports/dogs.csv`: `dog_id, status, merged_into, confirmed_breed, breed_reported_values, first_seen_submission, submission_count, video_count, latest_age_months, latest_weight_kg`.

## 8. JSON structure

`exports/dataset.json` is relationship-preserving. It streams as an object with an array per entity type (and can also be requested as NDJSON for very large sets).

```json
{
  "schema_version": "1",
  "generated_at": "2026-12-12T15:00:00Z",
  "filter": { "review_status": ["approved"] },
  "submissions": [
    {
      "id": "PL-2026-0001",
      "submitted_at": "2026-12-01T10:04:00Z",
      "field_of_research": "Veterinary biomechanics",
      "default_usage_permission": { "status": "provided", "value": "<code>" },
      "dogs": [
        {
          "dog_id": "DOG-000001",
          "entry": { "label": "Max",
                     "breed": { "status": "provided", "value": "Labrador Retriever" },
                     "age_months": { "status": "provided", "value": 48 },
                     "weight_kg": { "status": "unknown", "value": null } },
          "videos": ["VID-000001", "VID-000002", "VID-000003"]
        }
      ]
    }
  ],
  "dogs": [ { "id": "DOG-000001", "status": "active", "submissions": ["PL-2026-0001", "PL-2026-0042"], "videos": ["VID-000001"] } ],
  "videos": [ { "id": "VID-000001", "dog_id": "DOG-000001", "submission_id": "PL-2026-0001" } ]
}
```

Researcher fields are present only when `include_pii=true` and allowed. Unknown values always keep the `{status, value}` form in JSON; the flat CSV has separate `_status` columns.

## 9. Batch downloads

Hundreds of large videos in one ZIP is not practical: it stresses the single web server, cannot resume, doubles temporary storage and fails entirely if one connection drops, and Drive has no server-side zip. The design is therefore:

1. **Primary: manifest-driven individual downloads.** The client requests a manifest for a filter or an explicit ID list (cap `max_files`, default 500). It receives file names, sizes, SHA-256 and short-lived URLs, downloads files in parallel (default 4) with Range-based resume, verifies SHA-256 and writes a local `.petlens-complete` marker per file so reruns skip finished files.
2. **Admin UI convenience:** the dashboard offers "download selected". For small selections (for example up to 25 files and 5 GiB, configurable) it streams a **store-only (no compression) zip64 archive** generated on the fly with no temporary file. Larger selections show "use the manifest/Python client" and offer the manifest.
3. **Concurrency control:** per-user concurrent stream limit and per-token bandwidth budget so a batch cannot starve researchers' uploads; large exports are throttled and audited.
4. **Accounting:** each manifest creates a `dataset_exports` row and one audit event per file actually served.
5. **Not offered:** pre-built giant archives stored on disk; automatic nightly bulk copies of all videos.

## 10. Python download workflow

Packaged as a small `petlens-dl` client (single file, depends only on `requests`). **Proposed; not written.**

Configuration (no Google credentials anywhere):

```
PETLENS_BASE_URL=https://<petlens-host>
PETLENS_API_TOKEN=pl_...          # from the environment or a secret manager, never committed
```

Usage:

```
petlens-dl manifest --breed Labrador --gait trot --review approved -o manifest.json
petlens-dl download manifest.json --dest ./data --workers 4 --verify
petlens-dl download --filter filter.json --dest ./data --verify
petlens-dl metadata --format csv -o videos.csv
```

Sketch of the core loop:

```python
import hashlib, os, requests

def download_one(session, item, dest):
    path = os.path.join(dest, item["video_id"] + "__" + item["filename"])
    tmp = path + ".part"
    have = os.path.getsize(tmp) if os.path.exists(tmp) else 0
    headers = {"Range": f"bytes={have}-"} if have else {}
    with session.get(item["url"], headers=headers, stream=True, timeout=60) as r:
        r.raise_for_status()
        with open(tmp, "ab") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)
    sha = hashlib.sha256()
    with open(tmp, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            sha.update(block)
    if sha.hexdigest() != item["sha256"]:
        os.remove(tmp)
        raise RuntimeError(f'{item["video_id"]}: checksum mismatch')
    os.replace(tmp, path)
```

Behaviour: refreshes expired URLs through `GET /videos/{id}/download`; retries with backoff on `429`/`5xx`; resumes `.part` files; never logs the token; exits non-zero if any file fails; supports `--dry-run`. For machine-to-machine use, a dedicated `dataset_user` service identity with a narrow scope and an expiring token is used so tokens can be rotated without affecting people.

## 11. Security notes specific to this surface

- Authorization is enforced server-side on every request and on the signed URL itself; hiding buttons is not security.
- `404` rather than `403` for videos outside a dataset user's permitted set.
- Rate limits per token and per IP; bandwidth caps on file delivery.
- CORS: the API is not opened to browsers on other origins; the Python client is not a browser.
- Exports and manifests are logged with the filter used, the row count, and whether PII was included.
- Tokens, signed URLs and Drive session URIs are never written to logs.
- Consistency with the privacy model: Drive files stay private; the API is the only dataset door.

## 12. Phase mapping

Phase 5 (dashboard) delivers admin authentication, roles, single and small-batch downloads, and the audit log. Phase 6 delivers `/api/v1`, tokens, exports, manifests and the Python client. Tests: authorization matrix tests (each role versus each endpoint and each video state), expired and revoked token tests, signed-URL tamper and expiry tests, Range and resume tests, CSV injection tests, pagination stability tests, and a PII-exclusion test.
