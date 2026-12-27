# Google Sheets data mapping

Prepared: 17 Dec 2026, about 9:25 PM America/New_York.

PostgreSQL is the authority. The writer is `src/server/google/sheets-mirror.ts` and `src/server/google/workbook-tabs.ts`. Every URL uses `GOOGLE_SHEET_ID` only. The operational workbook `Data - PETLENS FORM` must not be the target of a test sync.

When a field status is not `provided`, the value cell stays blank and the matching status column records `unknown`, `not_provided`, or `not_applicable`. Those two states stay distinct.

Repeated sync updates the row whose first column is the stable id. Only finalized submissions are written. A portal id that is deleted, or that belongs to a submission that is not finalized, is removed. A row whose id is not a portal id is kept. A different header stops the sync and leaves that tab unchanged. `RESPONSES` is never read or written.

The headers below are the headers the code writes now. Widening `VIDEO INVENTORY` or `DOG DATA` would disagree with the operational workbook and stop the sync. That change waits for a test spreadsheet.

## SUBMISSIONS

One row per submission. Primary id: `PL-…` in column `ID`.

| Column | Source | Required | Empty means |
| --- | --- | --- | --- |
| `ID` | `submissions.public_id` | Yes | — |
| `name` | `consent_records.accepted_name`, falling back to `researchers.full_name` | Yes | — |
| `email` | `researchers.email` | Yes | — |
| `organization` | `organizations.name` | Yes | — |
| `field` | `submissions.field_of_research` | Yes | — |
| `details` | `submissions.research_details` | Optional | Blank string |
| `date` | `submissions.created_at` ISO time | Yes | — |
| `video count` | Count of non-deleted videos whose storage status is `stored` or `verified` | Yes | `0` |
| `document count` | Count of non-deleted documents whose storage status is `stored` or `verified` | Yes | `0` |
| `Drive references` | `folder:` plus the root container id | Optional | Blank if the folder row is missing. The worker does not list file ids here |
| `status` | `Received`. Only a finalized submission is written | Yes | — |
| `notes` | `submissions.notes` | Optional | Blank string |
| `Additional researchers` | `submission_contributors` names and roles | Optional | Blank when none were recorded |

Review status, consent status, and sync status are not columns on this tab. They live on `videos`, `consent_records`, and `sheet_sync_state`. A previous 12-column `SUBMISSIONS` header is upgraded in place.

Update: the tab is rewritten from finalized submissions. A later sync does not append a second row for the same `ID`. A draft submission is not written.

## OWNER DATA

One row per submission, not one row per person. The same email can appear on many rows. Primary id: the submission public id in `Owner ID`. There is no separate submitter id.

| Column | Source | Required | Empty means |
| --- | --- | --- | --- |
| `Owner ID` | `submissions.public_id` | Yes | — |
| `Full Name` | `researchers.full_name` | Yes | — |
| `Email` | `researchers.email` | Yes | — |
| `Submission Date` | `submissions.created_at` ISO time | Yes | — |

Organization, organization type, and phone are not columns. Organization is on `SUBMISSIONS`. Organization type and phone are not collected.

The tab is updated only when it already exists and the header matches. A missing tab is skipped. Portal rows are replaced. Foreign ids are kept.

## DOG DATA

One row per `dog_entries` row, not one row per recording. A dog with two videos still has one row here. The video id is only the first non-deleted video on that entry. Primary id: `dogs.public_id` in `Dog ID`. Until an administrator confirms a claim, that id is the new provisional dog, not the claimed dog.

| Column | Source | Required | Empty means |
| --- | --- | --- | --- |
| `Dog ID` | `dogs.public_id` | Yes | — |
| `Owner ID` | `submissions.public_id` | Yes | This is the submission id, not a person id |
| `Dog Name` | `dog_entries.researcher_label` | Optional | Not provided |
| `Breed` | `dog_entries.breed_reported` | Optional | Not provided, unknown, or not applicable. The status itself is not a column |
| `Age` | `dog_entries.age_months` | Optional | Same |
| `Weight` | `dog_entries.weight_kg` | Optional | Same |
| `Reported Health Concerns` | None | — | Always blank. The database has no health column. Do not invent one |
| `Previous Injuries or Surgeries` | None | — | Always blank. Same reason |
| `Video ID` | First `videos.public_id` for the entry | Optional | No video linked yet |
| `Video Link` | None | — | Always blank. Drive links for recordings are on `VIDEO INVENTORY` |

`dog_entries.notes` and the field-status columns are not on this tab. They remain in PostgreSQL.

## CONSENT

One row per submission that has a `consent_records` row. Primary id: `submissions.public_id`.

| Column | Source | Required | Empty means |
| --- | --- | --- | --- |
| `Submission ID` | `submissions.public_id` | Yes | — |
| `Owner ID` | Same public id | Yes | Not a separate person id |
| `Dog ID` | Comma-separated dog public ids on the submission | Optional | No dog entries |
| `Video ID` | Comma-separated video public ids | Optional | No videos |
| `Submission Authorization` | `consent_versions.version_label` | Yes | The wording version that was recorded. A placeholder label is not an approved grant |
| `Research Permission` | `submission_permission_answers` for `research` | Yes | `not_provided`. A blank cell is not written |
| `AI Development Permission` | `submission_permission_answers` for `ai_development` | Yes | `not_provided` |
| `AI Training Permission` | `submission_permission_answers` for `ai_training` | Yes | `not_provided` |
| `Testing Permission` | `submission_permission_answers` for `testing` | Yes | `not_provided` |
| `Publication Permission` | `submission_permission_answers` for `publication` | Yes | `not_provided` |
| `Consent Date` | `consent_records.accepted_at` | Yes | — |

The version label is the `Submission Authorization` cell. The body hash stays in PostgreSQL. A provided answer is written as its permission code. Any other status is written as that status. `not_provided` is not a grant.

Each permission column is its own stored answer. One status is not copied across the five. A per-video row in `video_permission_answers` stays in PostgreSQL and is not copied into the submission consent row. `VIDEO INVENTORY` has no permission columns. The form does not yet collect the five answers, so new submissions store `not_provided` for each one.

## RESPONSES

Not implemented. The operational tab is the form export. A read on 17 Dec 2026 showed these 22 headers:

`Timestamp`, `Email Address`, `Full Name`, `Email Address`, `Dog's Name or Nickname`, `Breed`, `Age`, `Weight`, `Known Health or Mobility Concerns (Optional)`, `Previous Injuries or Surgeries (Optional)`, `Activity shown in video(s) (Optional)`, `Camera Angle  (Optional)`, `Recording Type`, `Approximate date of recording (Optional)`, `Submission Authorization: I confirm I am the owner or authorized caretaker and have permission to submit this video.`, ` Can we review this video? (Internal Video Permission)`, `Can we use this video for personal research purposes?`, `AI Development Permission`, `AI Training Permission`, `Can we use this video to test and validate our AI?`, `External sharing permission?`, `Your video upload (1GB) (video of the dog is from the side)`.

The portal does not store that export as rows. The fields it does store are mapped above and on `VIDEO INVENTORY`. Health, injuries, activity, and the form's separate permission answers are not in PostgreSQL, so they cannot be mirrored. A second `RESPONSES` writer would duplicate `SUBMISSIONS` or invent answers. It is not added.

## VIDEO INVENTORY

One row per non-deleted video. Primary id: `VID-…`.

| Column | Source | Required | Empty means |
| --- | --- | --- | --- |
| `Video ID` | `videos.public_id` | Yes | — |
| `Submission ID` | `submissions.public_id` | Yes | — |
| `Dog ID` | `dogs.public_id` | Optional | No dog linked |
| `Original filename` | `storage_objects.original_filename` | Yes | — |
| `File size` | `storage_objects.size_bytes` | After store | — |
| `Review` | `videos.review_status` | Yes | — |
| `Recording date` and status | `videos.recorded_on` | Optional | Blank value; status is `unknown`, `not_provided`, or `not_applicable` |
| `Surface` and status | `videos.surface_code` | Optional | Same |
| `Camera angle` and status | `videos.camera_angle_code` | Optional | Same |
| `Gait` and status | `videos.gait_type_code` | Optional | Same |
| `Slow motion` and status | `videos.is_slow_motion` | Optional | Same |
| `Duration ms`, `Width`, `Height`, `FPS` | `video_technical_metadata` | After probe | Probe not finished |
| `Drive file id` | `storage_objects.provider_object_id` | After upload | Not stored yet |
| `Drive link` | `https://drive.google.com/file/d/{id}/view` | After upload | No file id |
| `SHA-256` | `storage_objects.sha256` hex | After upload | — |
| `Movement direction` and status | `videos.movement_direction_code` | Optional | Same blank-value rule |
| `Visible limbs` and status | `videos.visible_limbs` | Optional | Same |
| `Whole dog visible` and status | `videos.whole_dog_visible` | Optional | Same |
| `Camera position` and status | `videos.camera_position_code` | Optional | Same |
| `Video quality` and status | `videos.video_quality_code` | Optional | Same |
| `Lighting` and status | `videos.lighting_code` | Optional | Same |
| `Recording device` and status | `videos.recording_device` | Optional | Same |

Only videos whose storage status is `stored` or `verified` are written. A reserved upload is not a sheet row. The previous 7-column and 23-column headers are upgraded in place. The operational workbook is not the target of that upgrade until PetLens approves the header change.

Approval does not create a new video id. After a move, this row still uses the same Drive file id. The approved folder name is not a column.

## DOCUMENT INVENTORY

One row per non-deleted document. Primary id: `DOC-…`.

| Column | Source | Required | Empty means |
| --- | --- | --- | --- |
| `Document ID` | `documents.public_id` | Yes | — |
| `Submission ID` | `submissions.public_id` | Yes | — |
| `Original filename` | `storage_objects.original_filename` | Yes | — |
| `Drive file id` | `storage_objects.provider_object_id` | After upload | — |
| `Drive link` | Same URL pattern as videos | After upload | — |
| `SHA-256` | `storage_objects.sha256` hex | After upload | — |

Category, description, stored name, size, and upload time are in PostgreSQL and are not columns. Documents are not written to `VIDEO INVENTORY`. There is no dog id because `documents` has no dog foreign key.

## DOG INVENTORY

One row per dog, including a provisional dog. Primary id: `DOG-…`.

| Column | Source | Required | Empty means |
| --- | --- | --- | --- |
| `Dog ID` | `dogs.public_id` | Yes | — |
| `Status` | `dogs.status` | Yes | — |
| `Confirmed breed` | `dogs.confirmed_breed` | Optional | Not confirmed |
| `Entry count` | Count of `dog_entries` | Yes | `0` |

## DOG ENTRIES

One row per submission-scoped observation. Primary id: `DOG-…` plus the submission, not a separate entry public id.

| Column | Source | Required | Empty means |
| --- | --- | --- | --- |
| `Dog ID` | `dogs.public_id` | Yes | — |
| `Submission ID` | `submissions.public_id` | Yes | — |
| `Label` | `dog_entries.researcher_label` | Optional | — |
| `Claimed Dog ID` | `dog_entries.claimed_dog_public_id` | Optional | No claim |
| `Breed` and status | `dog_entries.breed_reported` | Optional | Blank value; status records unknown or not provided |
| `Age months` and status | `dog_entries.age_months` | Optional | Same |
| `Weight kg` and status | `dog_entries.weight_kg` | Optional | Same |
| `Video IDs` | Stored videos on that entry | Optional | No stored video |
| `Notes` | `dog_entries.notes` | Optional | Blank string |

A claim does not by itself change `Dog ID`. That happens when an administrator confirms the match.

## ARCHIVE INVENTORY

One row per archive. Primary id: `archives.id` in `Archive row`. This is not a video row.

| Column | Source | Required | Empty means |
| --- | --- | --- | --- |
| `Archive row` | `archives.id` | Yes | — |
| `Submission ID` | `submissions.public_id` | Yes | — |
| `Status` | `archives.status` | Yes | — |
| `Original filename` | `storage_objects.original_filename` | After store | — |
| `Drive file id` | `storage_objects.provider_object_id` | After store | — |
| `Drive link` | Same URL pattern | After store | — |
| `SHA-256` | `storage_objects.sha256` hex | After store | — |

Extracted files are videos or documents with `source_archive_id` set. They are not additional archive rows.

## BATCH SUBMISSIONS

One row per submission. There is no batch table, so this is not a multi-submission batch. Primary id: `PL-…`.

| Column | Source | Required | Empty means |
| --- | --- | --- | --- |
| `Submission ID` | `submissions.public_id` | Yes | — |
| `Organization` | `organizations.name` | Yes | — |
| `Total files` | Count of `upload_sessions` | Yes | `0` |
| `Successful uploads` | Sessions with status `completed` | Yes | `0` |
| `Failed uploads` | Sessions with status `failed` | Yes | `0` |
| `Pending uploads` | Sessions `reserved` or `uploading` | Yes | `0` |
| `Batch completion status` | `submissions.intake_status` | Yes | — |

The operational workbook does not have this tab. A sync would create it. That sync has not been run against `Data - PETLENS FORM`, and it must not be, until PetLens points `GOOGLE_SHEET_ID` at a test spreadsheet.

## Sync rules

`sheets.sync` calls `syncInventoryTabs`, which rewrites the inventory tabs and `SUBMISSIONS`, then calls `syncObservedWorkbook` for `OWNER DATA`, `DOG DATA`, `CONSENT`, and `BATCH SUBMISSIONS`. Only finalized submissions are included. A header mismatch throws. The submission stays finalized. `sheet_sync_state.status` becomes `failed` and the job retries until `max_attempts`. A row is marked `synced` only when the full write succeeds and `desired_version` is unchanged.

Each Google call times out after 30 seconds. Rate-limit, HTTP 500, and timeout responses are retried inside `googleJson` up to two extra attempts, except a `SUBMISSIONS` append, which is not retried blindly. After a lost append response, column A is read again and a second append is skipped when the id is already present. A permanent header mismatch is not retried into a different spreadsheet. This rewrite still reads and writes every mirrored tab on every sync. That is safe for the current dataset size and is not an incremental design for thousands of videos.

After `max_attempts`, the job status is `failed`. An owner, admin, or reviewer can queue that job again from the Retry job button on the admin submission page. The button posts to `/api/admin/jobs`, which calls `requeueFailedJob`. That control is implemented, including for `sheets.sync`. It has not been used in a live Sheets test. `consentRows()` writes the consent version label in `Submission Authorization`. Each permission column is read from its own `submission_permission_answers` row. A missing answer is written as `not_provided`. One status is not copied across the five columns. The form does not yet collect those five answers, so new submissions store `not_provided` for each one. `not_provided` is not a grant.
