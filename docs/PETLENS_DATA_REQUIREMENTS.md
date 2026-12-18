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

The placeholder consent version is not approved legal wording. A video with no permission code stays `not_provided` and is not a grant. The sheet writes the consent version label in `Submission Authorization` and leaves the five permission columns blank. See `docs/GOOGLE_SHEETS_DATA_MAPPING.md` and `docs/PETLENS_DATA_DECISION_REGISTER.md`.

## What is not a research response store

The operational `RESPONSES` tab is the original form export. The portal does not read it and does not write it. Answers the portal keeps are the submission, dog-entry, and video columns above. There is no question-and-answer table. Adding one would be a new collection model, not a mirror of data the database already has.

## Batch

There is no batch entity. `BATCH SUBMISSIONS` in the sheet writer is one row per submission, with counts of upload sessions. It does not group several submissions under one batch id.

## Field register

Who provides the value is the researcher, unless the row says otherwise. Review means an administrator or the worker, not a legal approval.

| Field | Why | Required | Unknown ok | Provider | PostgreSQL | Sheet |
| --- | --- | --- | --- | --- | --- | --- |
| Submission id | Trace the dataset | Yes | No | System | `submissions.public_id` | `SUBMISSIONS.ID` |
| Full name | Follow-up | Yes | No | Researcher | `researchers.full_name` | `OWNER DATA.Full Name`, `SUBMISSIONS.name` |
| Email | Identity of the person | Yes | No | Researcher | `researchers.email` | `OWNER DATA.Email`, `SUBMISSIONS.email` |
| Organization | Institution | Yes | No | Researcher | `organizations.name` | `SUBMISSIONS.organization` |
| Organization type | Not collected | — | — | — | None | None |
| Field of research | Study context | Yes | No | Researcher | `submissions.field_of_research` | `SUBMISSIONS.field` |
| Research details | Study context | Optional | Blank | Researcher | `submissions.research_details` | `SUBMISSIONS.details` |
| Notes | Free description, including gait prose | Required by the form | No | Researcher | `submissions.notes` | `SUBMISSIONS.notes` |
| Intake status | Pipeline state | Yes | No | System | `submissions.intake_status` | `SUBMISSIONS.status` as Received or Partial |
| Dog id | Persistent animal | Yes | No | System | `dogs.public_id` | `DOG DATA.Dog ID`, `DOG INVENTORY` |
| Dog label | Research name | Optional | Blank | Researcher | `dog_entries.researcher_label` | `DOG DATA.Dog Name` |
| Breed | Cohort | Optional | Yes | Researcher | `dog_entries.breed_reported` plus status | `DOG DATA.Breed` when provided. Status is not a column |
| Age months | Cohort | Optional | Yes | Researcher | `dog_entries.age_months` plus status | `DOG DATA.Age` |
| Weight kg | Cohort | Optional | Yes | Researcher | `dog_entries.weight_kg` plus status | `DOG DATA.Weight` |
| Health, injuries, sex | Not collected | — | — | — | None | Health and injury cells are blank. No sex column |
| Claimed dog id | Link to an existing dog | Optional | Blank | Researcher, then admin confirms | `dog_entries.claimed_dog_public_id` | `DOG ENTRIES.Claimed Dog ID` |
| Video id | One recording | Yes | No | System | `videos.public_id` | `VIDEO INVENTORY.Video ID` |
| Original filename | Human recognition | Yes | No | Researcher | `storage_objects.original_filename` | `VIDEO INVENTORY` and `DOCUMENT INVENTORY` |
| Stored filename | Uniqueness on Drive | Yes | No | System | `storage_objects.stored_name` | Not a sheet column |
| Drive file id and link | Trace the bytes | After upload | No | System | `storage_objects.provider_object_id` | Inventory drive columns |
| File size and SHA-256 | Integrity | After upload | No | System | `storage_objects` | SHA-256 is on the inventory tabs. Size is not |
| Recording date, surface, camera, gait, slow motion | Recording context | Optional | Yes | Researcher, when sent | `videos` columns plus `field_status` | Not on `VIDEO INVENTORY`. Gait, surface, and breed are on the admin CSV |
| Review and organization | Admin and worker | Yes | No | Admin, worker | `videos.review_status`, `organization_status` | Review is on `VIDEO INVENTORY`. Organization is not |
| Duration, width, height, fps, codecs | Technical description | When probe succeeds | Probe can fail | ffprobe | `video_technical_metadata` | Not on the sheet |
| Document id and category | Papers and protocols | Id yes, category optional | Blank category | System and researcher | `documents` | Document id and filename only |
| Archive id and status | Keep the zip distinct | Yes | No | System | `archives` | `ARCHIVE INVENTORY` |
| Consent version | Which wording was recorded | Yes | No | System | `consent_versions.version_label` | `CONSENT.Submission Authorization` |
| Five permission columns | Legacy workbook shape | — | — | Not collected as five answers | One optional code | Blank. Not grants |
| Form `RESPONSES` answers that are not in the tables above | Legacy export only | — | — | Old form | Not stored | Not written |
