# PetLens data requirements

Prepared: 17 Dec 2026, about 9:25 PM America/New_York.

This list is what the current schema and application actually collect. It is not a new legal consent form and it does not invent fields the database does not store. PostgreSQL is the authority. Drive holds file bytes. Sheets is a mirror of selected fields.

Field status values, where a fact can be unknown, are `provided`, `unknown`, `not_provided`, and `not_applicable`. `unknown` is not the same as a negative answer. `not_provided` means the researcher did not send the fact.

## Submission and people

| Fact | Required | Where | Notes |
| --- | --- | --- | --- |
| Public submission id `PL-YYYY-NNNN` | Yes | `submissions.public_id` | Unique. Not the email and not the organization name |
| Researcher full name | Yes | `researchers.full_name` | One row per email |
| Researcher email | Yes | `researchers.email` | Unique. The same person can have many submissions |
| Organization name | Yes | `organizations.name` | Matched on a normalized name. One organization can have many submissions |
| Organization type | Not collected | — | No column exists |
| Institutional researcher id | Not collected | — | No column exists |
| Field of research | Yes | `submissions.field_of_research` | |
| Research details | Optional, stored as empty string when blank | `submissions.research_details` | |
| Notes | Optional, stored as empty string when blank | `submissions.notes` | |
| Submission time | Yes | `submissions.created_at` | |
| Intake status | Yes | `submissions.intake_status` | `draft`, `uploading`, `finalizing`, `finalized`, `abandoned` |
| Partial flag | Yes | `submissions.is_partial` | |
| Idempotency key | Yes | `submissions.idempotency_key` | A repeat of the same key does not create a second submission |

A second submission from the same email reuses the researcher row and updates the displayed name. It does not replace earlier submissions.

## Dogs

A dog has a persistent `DOG-…` id on `dogs`. Each time a dog is described on a submission, the application inserts a `dog_entries` row. That entry keeps the breed, age, weight, label, and notes reported for that submission. A later submission does not overwrite an earlier entry.

| Fact | Required | Where |
| --- | --- | --- |
| Dog id | Yes | `dogs.public_id` |
| Dog status | Yes | `dogs.status`: `active`, `merged`, `withdrawn` |
| Confirmed breed | Optional | `dogs.confirmed_breed` |
| Researcher label or name | Optional | `dog_entries.researcher_label` |
| Reported breed, with status | Optional | `dog_entries.breed_reported` and `breed_reported_status` |
| Age in months, with status | Optional | `dog_entries.age_months` and `age_months_status` |
| Weight in kilograms, with status | Optional | `dog_entries.weight_kg` and `weight_kg_status` |
| Claimed existing dog id | Optional | `dog_entries.claimed_dog_public_id` |
| Notes | Optional | `dog_entries.notes` |
| Sex | Not collected | — |
| Health concerns | Not collected | The `DOG DATA` sheet column exists and is written blank |
| Injuries | Not collected | The sheet column exists and is written blank |

Creating an entry always inserts a new `dogs` row. If the researcher claims an existing dog id, the application records a pending `dog_match_candidates` row. The entry keeps the new dog until an administrator confirms the link. Confirmation points the entry at the existing dog and marks the provisional dog `merged`. It does not delete the historical entry.

Unknown breed, age, or weight must be sent as status `unknown` with a null value. The database rejects a `provided` status with a null value, and a null value with status `provided`.

## Videos

Every recording is a `videos` row with its own `VID-…` id. The original filename is not the identity. Two files may share a filename. The stored Drive name is `{public id}__{sanitized original name}`.

| Fact | Required | Where |
| --- | --- | --- |
| Video id | Yes | `videos.public_id` |
| Submission | Yes | `videos.submission_id` |
| Dog entry | Optional | `videos.dog_entry_id` |
| Original filename and stored name | Yes | `storage_objects` |
| Byte size and SHA-256 | Yes after a successful store | `storage_objects` |
| Drive file id | Yes after a Drive store | `storage_objects.provider_object_id` |
| Recording date, with status | Optional | `videos.recorded_on` |
| Surface, with status | Optional | `videos.surface_code` references `surface_types` |
| Camera angle, with status | Optional | `videos.camera_angle_code` references `camera_angles` |
| Gait type, with status | Optional | `videos.gait_type_code` references `gait_types` |
| Slow motion, with status | Optional | `videos.is_slow_motion` |
| Usage permission code, with status | Optional | `videos.usage_permission_code` |
| Review status | Yes | `incoming`, `approved`, `rejected`, `testing`, `on_hold` |
| Organization status | Yes | `not_requested`, `pending`, `organized`, `failed` |
| Researcher notes | Optional | `videos.notes` |
| Source archive and entry path | Optional | `videos.source_archive_id`, `archive_entry_path` |
| Technical metadata | When ffprobe succeeds | `video_technical_metadata`: duration, width, height, frame rate, codecs, bit rate |

Seeded reference codes, which PetLens can replace, are surface `treadmill` and `grass`, camera `side` and `front`, and gait `walk` and `trot`. The application does not infer gait from the file.

A missing dog, surface, camera angle, gait, slow-motion flag, or permission stays `not_provided`. That is not a grant and it is not a classification.

Technical metadata is a separate row. A failed probe does not replace the file. The portal does not write a transcoded copy over the original.

## Documents and archives

| Fact | Required | Where |
| --- | --- | --- |
| Document id `DOC-…` | Yes | `documents.public_id` |
| Submission | Yes | `documents.submission_id` |
| Category | Optional | `documents.category_code` (`protocol`, `paper`, or a later approved code) |
| Description | Optional | `documents.description` |
| File identity, size, hash, Drive id | Yes after store | `storage_objects` |
| Associated dog | Not collected | `documents` has no dog foreign key |

Supported document extensions in the upload classifier are `.pdf`, `.doc`, `.docx`, `.txt`, `.csv`, `.xls`, `.xlsx`, `.ppt`, and `.pptx`. Videos are `.mp4`, `.mov`, and `.avi`.

An archive is an `archives` row, not a video. Extracted videos and documents point back at `source_archive_id` and `archive_entry_path`. The zip remains its own stored object.

## Consent and permissions

| Fact | Required | Where |
| --- | --- | --- |
| Consent wording version | Yes for a real submission | `consent_versions`. The body cannot be edited |
| Acceptance of that version | Yes | `consent_records`: version, time, name, email, submission |
| Catalog permission code | Only after PetLens supplies one | `usage_permission_types.code` |
| Disposition | On the catalog row | `granted`, `denied`, `limited`, or `unspecified` |
| Per-video code | Optional | `videos.usage_permission_code` |
| Submission default code | Optional | `submissions.default_usage_permission_code` |

The placeholder consent version is not approved legal wording. A video with no permission code stays `not_provided` and is not a grant. One general status is not five independent permissions. The sheet currently copies `default_usage_permission_status` into five columns. That is a workbook-shaped copy, not five decisions. See `docs/GOOGLE_SHEETS_DATA_MAPPING.md`.

## What is not a research response store

The operational `RESPONSES` tab is the original form export. The portal does not read it and does not write it. Answers the portal keeps are the submission, dog-entry, and video columns above. There is no question-and-answer table. Adding one would be a new collection model, not a mirror of data the database already has.

## Batch

There is no batch entity. `BATCH SUBMISSIONS` in the sheet writer is one row per submission, with counts of upload sessions. It does not group several submissions under one batch id.
