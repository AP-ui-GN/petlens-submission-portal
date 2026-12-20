# PetLens data architecture

Prepared: 17 Dec 2026, about 9:25 PM America/New_York, on `cursor/research-data-architecture-e680`. That draft was written while pull request #10 was still open at `402c435` and `main` was `56aab9a769f3881c27f68290c89905ba7d44aaa0`. Pull request #10 is now merged. Current `main` is `c0cdba8a2aacaebe27e18c562876fa5461e00638`. Pull request #8 remains open and conflicting and is not merged.

PostgreSQL is the authority. Drive stores bytes. Sheets mirrors a subset after PostgreSQL commits. A Sheets failure records `sheet_sync_state` and leaves the submission finalized.

## Identifiers

| Entity | Public id | Stable key |
| --- | --- | --- |
| Submission | `PL-YYYY-NNNN` from `year` and `seq_in_year` | `submissions.id` |
| Researcher | None | `researchers.id`, unique email |
| Organization | None | `organizations.id`, unique normalized name |
| Dog | `DOG-` plus the numeric id | `dogs.id` |
| Video | `VID-` plus the numeric id | `videos.id` |
| Document | `DOC-` plus the numeric id | `documents.id` |
| Archive | Numeric `archives.id` | Same. Stored file name uses `ARC-{id}` |
| Consent version | Numeric id plus `version_label` | `consent_versions.id` |
| Permission code | The code string | `usage_permission_types.code` |

Filenames and spreadsheet row numbers are not keys.

## Relationships

```text
researchers 1—* submissions *—1 organizations
submissions 1—* dog_entries *—1 dogs
submissions 1—* videos *—0..1 dog_entries
submissions 1—* documents
submissions 1—* archives
submissions 1—1 consent_records *—1 consent_versions
videos *—0..1 archives
videos *—0..1 usage_permission_types
storage_objects 1—0..1 videos | documents | archives
storage_containers *—1 submissions
dog_entries 1—* dog_match_candidates *—1 dogs
videos 1—0..1 video_technical_metadata
videos 1—* review_decisions
```

A submission can include many dog entries and many videos. A video may have no dog yet. A document belongs to a submission and does not point at a dog. One email can own many submissions. One organization can own many submissions. A researcher is not tied to a single organization. Each submission picks one organization.

`applyDogPlan` inserts a new dog for every new entry. A claimed dog id becomes a pending match. An administrator confirms it in `confirmDogLink`, which repoints the entry and marks the provisional dog merged. Earlier entries are not rewritten.

## Integrity

- Public ids and `(submission, client_file_key)` pairs are unique.
- Field checks require a value exactly when status is `provided`.
- Consent body text cannot be updated.
- `storage_objects` rejects a container that belongs to another submission.
- `prepareDriveTree` refuses a Drive folder whose name is this public id unless this submission already owns that folder id.
- Deleting a referenced permission type is blocked while videos point at it. Consent rows are not deleted. Versions are retired.

Upload bytes sit in `upload_chunks` until the file or the archive extraction finishes. Jobs sit in `jobs` until the worker finishes them. `claimJobs` uses `FOR UPDATE SKIP LOCKED`. A failed job is queued again with exponential backoff until `max_attempts`, then marked `failed`. `recoverStuckJobs` requeues a `running` job locked longer than 15 minutes.

## Data flow

1. `createResearchSubmission` inserts the researcher, organization, submission, and consent record in one transaction. Production intake refuses a placeholder consent version and an empty permission catalog. That gate runs only when `PETLENS_ENV` is exactly `production`.
2. `prepareDriveTree` creates `PL-…/Videos`, `Documents`, and `Dataset` under the verified incoming folder and stores the container ids.
3. Each file is reserved, staged, and uploaded. The storage object, video, document, or archive row is written with the Drive file id. The original bytes are not replaced by a transcode.
4. Finalize marks the submission finalized even if Sheets fails, sets `syncPending`, and enqueues `sheets.sync`.
5. A review of approved or rejected sets `organization_status` to `pending` and enqueues `drive.organize`. The move keeps the Drive file id. The video id does not change.

## Sheet sync state

`sheet_sync_state` is keyed by entity type, entity id, and tab. Status is `pending`, `syncing`, `synced`, or `failed`. Finalize writes the submission row's state. A review bumps the video inventory desired version to `pending`. The admin submission detail reads tab, status, last error, and last synced time for the submission entity. It does not show a separate in-progress state beyond those four values.

An owner, admin, or reviewer on that page also sees up to 20 jobs whose status is `failed`, newest first. The query is not limited to the submission on screen. Each row has a Retry job button. The button posts the job id to `/api/admin/jobs`. That route checks the request origin, the admin session, the `review` permission, and the CSRF token, then calls `requeueFailedJob` and records a `job.retry` audit event. `requeueFailedJob` updates that row only when its status is `failed`: it sets the status to `queued`, sets `run_after` to now, clears `locked_at`, resets `attempts` to 0, and clears `finished_at`. A failed `sheets.sync` job is included. A `dataset_user` does not see the button.

The worker still retries a throwing job with backoff until `max_attempts`, and only then marks it `failed`. A manual retry resets `attempts` to 0 and keeps `last_error` until the next failure. Each failure is also stored in `job_attempts`. The button applies after that. The failed-job list on a submission page shows only jobs that belong to that submission. A retry request for a job owned by another submission is refused.

Finalize sets `intake_status` to `finalized`, marks the submission sheet state `pending`, and enqueues `sheets.sync` in one transaction. A worker cannot see the job before that commit. A review saves the decision, bumps the desired sync version, and enqueues `sheets.sync` in one transaction. It does not mark the submission synced after writing only `SUBMISSIONS`. The worker rewrites the mirror under one lock, removes a soft-deleted portal video or document, keeps a row whose id is not a retired portal id, and marks only the sync rows whose `desired_version` is unchanged. A header must match the expected columns exactly, including length. `RESPONSES` is still not written. `BATCH SUBMISSIONS` remains one row per submission.

Each submission stores five permission answers: research, AI development, AI training, testing, and publication. New rows are `not_provided`. The form does not collect those answers yet. The sheet writes each answer separately. `not_provided` is not a grant. Recorded answers cannot be updated or deleted. A per-video override stays in `video_permission_answers` and is not copied into the submission consent row.

A dog-link confirmation, a dog-link undo, and an archive status change enqueue `sheets.sync` when the submission is already finalized. Video metadata fields and `organization_status` are not columns on the mirrored tabs, so those updates do not enqueue a sheet write. Soft delete has no portal action yet. A later sync removes a soft-deleted portal row if `deleted_at` is set.

The mirror includes only finalized submissions. A portal id that is deleted, or that belongs to a draft or uploading submission, is removed from the sheet. A foreign row such as `FORM-VIDEO` is kept. A sync row is marked `synced` only when its `desired_version` is unchanged and the submission is finalized. Each sync still rewrites the mirrored tabs under one advisory lock. Incremental per-row updates, changed-record detection, and a separate periodic reconciliation job are not implemented. Google calls time out after 30 seconds. A lost append response is checked against column A before another append. A timeout does not mark the sync successful. `RESPONSES` stays unwritten. `BATCH SUBMISSIONS` is still one row per submission.

## Not in the schema

No organization type, no sex, no health-concern column, no injury column, no per-question response table, no batch table, and no document-to-dog foreign key. Those are absent on purpose until PetLens defines the collection. They are not filled with defaults.
