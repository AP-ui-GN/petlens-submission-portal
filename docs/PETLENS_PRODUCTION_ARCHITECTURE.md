# PetLens production architecture

PetLens is one Next.js application with a separate background worker. PostgreSQL is the system of record. Cloudflare R2 is the production object store. Google Drive, Google Sheets, and Google sign-in are not part of the runtime.

This document describes the architecture that the current code implements. It is not a claim that production hosting or live R2 connectivity has been verified.

## Components

| Layer | Technology | Responsibility |
| --- | --- | --- |
| Frontend | Existing Next.js + TypeScript | Homepage, researcher portal, owner portal, Data Center, admin, AI review, sharing |
| Backend | Existing Next.js route handlers | Accounts, submissions, uploads, downloads, imports, admin actions |
| Database | PostgreSQL 16 | Users, organizations, dogs, submissions, files, jobs, AI results, shares, audit events |
| File storage | Cloudflare R2 via the S3 API | Private research objects |
| Uploads | Presigned PUT and multipart upload | Browser-to-R2 transfer for configured S3/R2 storage |
| Worker | `src/server/worker.ts` | ZIP extraction, probe, checksum/verify, AI classification, expiry cleanup |
| Video processing | FFmpeg / FFprobe | Frame sampling and technical metadata |
| AI | Local YOLOv5n ONNX + frame metrics | Camera angle, movement category, visibility, quality |
| Authentication | Email and password, scrypt | Admin, researcher, and owner sessions |
| Hosting | Existing container images | Separate web and worker processes |
| Monitoring | Structured logs and `/api/health`, `/api/health/ready` | Process and dependency checks |
| Backups | PostgreSQL dumps and R2 object retention | Recovery of records and files |

No Redis, second database, or second frontend is required.

## What stays unchanged

- Next.js App Router pages and route handlers
- PostgreSQL schema for submissions, videos, documents, dogs, and jobs
- Researcher and owner submission workflows
- Worker lease/retry model
- Local AI review rules: AI never approves a submission
- Dataset grants and Data Center authorization
- Local filesystem storage for development and disposable tests

## Data flow

1. A researcher, organization, or dog owner creates a submission in PostgreSQL.
2. The browser asks PetLens to reserve an upload. PetLens checks authorization, file type, size, and quota.
3. When R2 or another S3-compatible store is configured, the browser uploads directly with short-lived signed PUT or multipart URLs.
4. PetLens completes the upload, verifies object size, records SHA-256, and stores the object key on `storage_objects`.
5. The worker probes the video, samples frames, and writes an AI suggestion.
6. Uncertain results go to human classification review. Approval remains a separate administrator action.
7. Authorized users browse Data Center records. Downloads use an authorized application route or a short-lived signed URL. Collection changes do not copy the physical object.

## Authentication

- Administrators sign in at `/admin` with email and password.
- Researchers and owners sign in through portal accounts.
- Upload mutations require the submission upload token.
- Dataset API users need an API token and an access grant.
- Production refuses `PETLENS_ADMIN_DEV_LOGIN=1`.

## Upload flow

1. `POST /api/uploads` authorizes the submission and reserves quota.
2. For local development storage, the browser sends chunks to PetLens and the server writes the object.
3. For R2/S3, PetLens returns presigned URLs. Files larger than the multipart threshold use `CreateMultipartUpload` and one presigned URL per part.
4. The browser retries a failed part and can resume missing parts from the stored multipart upload id.
5. `POST /api/uploads/{id}/complete` is idempotent. PetLens verifies size and checksum before marking the file stored.
6. A submission is not treated as complete until required files are stored.

Presigned POST is not used. R2 does not support it.

## File retrieval

- Data Center playback and document download check the signed-in user's scope, then read the object by the database key.
- Dataset API downloads issue a short-lived `/files/{token}` URL.
- Revoking a share or grant blocks later access.
- Historical Google object references are reported as unavailable.

## Object keys

New objects use server-generated keys:

- `incoming/{submission_id}/videos/{video_id}/{filename}`
- `incoming/{submission_id}/documents/{document_id}/{filename}`
- `incoming/{submission_id}/archives/{archive_id}/{filename}`

The client cannot choose the object key. Existing stored objects keep the key already recorded in PostgreSQL. Moving a submission between logical collections updates `collection_code` only.

## Background processing

The web process and worker start independently and can be restarted independently.

Worker jobs:

- `archive.extract`
- `video.probe`
- `video.analyze`
- `storage.verify` / `storage.reconcile`
- `storage.organize`
- `upload.expire`

Jobs use leases. A crashed worker can be restarted; expired leases are recovered. Expired multipart uploads are aborted.

## AI classification

The worker downloads the stored object, extracts frames with FFmpeg, and classifies from pixels. Filenames are not evidence.

AI may suggest camera angle, movement category, visibility, and quality, and may route uncertain items to review. It does not measure stride, cadence, joint angles, symmetry, or diagnose disease. It does not approve submissions or override a human correction.

Front and rear views are often returned as `unknown` because the current model cannot distinguish them reliably.

## Organization isolation and sharing

- A portal user sees submissions for their own email, plus approved files explicitly shared with that account.
- A dataset user sees only granted approved videos.
- Administrators see all records.
- One organization cannot browse another organization's files through the Data Center.
- Sharing does not approve a submission.

## Institutional integrations

Implemented now: ZIP + JSON manifest import with SHA-256 verification, then PetLens-managed storage.

Designed but not implemented: SFTP and Azure Blob ingest. Institutional storage custody is recorded separately from PetLens-managed objects. External files are not described as stored by PetLens until they are imported.

## Production storage rules

- Development may use local disk when R2 is not configured.
- Tests use isolated local or disposable storage.
- Production requires R2 credentials and must not fall back to local disk.
- Missing R2 settings block new production uploads.
- `/api/health/ready` reports storage operational only after a live bucket check succeeds.
- Administrators can run a write, read, verify, and delete test under `connectivity-tests/`.
- The worker checks bucket access independently of the web process.
- Administrators see a storage warning when configuration or connectivity is incomplete.

## Failure recovery

- Interrupted multipart uploads resume from listed parts.
- Duplicate completion returns the already stored object.
- Quota exhaustion returns HTTP 507 and leaves existing files downloadable.
- Storage outage fails the upload or job; it does not switch providers.
- Database interruption fails closed.
- Worker restart recovers leased jobs.

## Genuine weaknesses

- Live R2 connectivity has not been verified in this environment because R2 credentials are not present.
- The current camera-angle model does not reliably label front and rear views. Uncertain results stay in human review.
- Consent forms are not a production launch gate at this stage. Dataset access still requires authorization.
- SFTP and Azure Blob ingest are future institutional integrations. The first release uses PetLens-managed R2 storage, ZIP import, and metadata-manifest import.
- Direct browser uploads require bucket CORS for the PetLens origin and exposed `ETag`.
- Production hosting, HTTPS, and a domain are not configured.
