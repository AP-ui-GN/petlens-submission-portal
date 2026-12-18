# PetLens data decision register

Prepared: 17 Dec 2026, about 9:40 PM America/New_York.

This register does not approve legal text, permission codes, or new collection fields. It separates what the software already does from what only PetLens can decide.

## Confirmed existing requirements

These are already in PostgreSQL and the application. They stay.

| Item | Evidence | Sheets today |
| --- | --- | --- |
| `PL-YYYY-NNNN` submission id, not email or organization | `submissions.public_id` | `SUBMISSIONS.ID`, `OWNER DATA.Owner ID` |
| One email, many submissions | `researchers.email` unique; submissions reference the researcher | One owner row per submission, not per person |
| One organization, many submissions | `organizations.name_normalized` unique | `SUBMISSIONS.organization` |
| `VID-…` per recording; filename is not the id | `videos.public_id`, unique `(submission_id, client_file_key)` | `VIDEO INVENTORY.Video ID` and original filename |
| Dog observations are per submission and are not overwritten | `dog_entries` rows; a later submission inserts another entry | `DOG DATA` and `DOG ENTRIES` |
| Breed, age, weight, gait, surface, camera angle, date, slow motion can be `unknown` | `field_status` domain | Status is not a sheet column. A null value is a blank cell |
| Documents are not videos; zips are archives | `documents`, `archives`, `videos.source_archive_id` | Separate inventory tabs |
| Drive move keeps file id and video id | `organizeReviewedVideo` | Same `Drive file id` after a move |
| Claimed dog id stays pending until an admin confirms | `dog_match_candidates.status = pending` | `DOG ENTRIES.Claimed Dog ID` |

## Proposed new requirements

These are not collected. They are proposals only. Do not treat them as mandatory.

| Proposal | Why it is not implemented | Suggested home if PetLens approves it | Effect on existing rows |
| --- | --- | --- | --- |
| Health or mobility concerns | Not on the current form. Not a column. The legacy form export has an optional question | A submission-scoped or recording-scoped observation, not a single field on `dogs`, because it can change between recordings | Old rows stay null. Blank is not "no concerns" |
| Previous injuries or surgeries | Same | Same. Do not store it as a permanent dog attribute unless PetLens says it is stable | Same |
| Sex | Not on the form or in the schema | `dogs` only if PetLens treats it as stable | Nullable, default status `not_provided` |
| Organization type | Not collected | `organizations`, optional | Existing organizations stay without a type |
| Gait direction, limb visibility, gait quality | Not collected. Gait type is only `gait_types` (`walk`, `trot`, plus later codes) | `videos`, with `field_status`, researcher-entered | No backfill |
| Document linked to a dog | `documents` has no dog foreign key | Optional `documents.dog_entry_id` | Existing documents stay submission-only |
| Wider `VIDEO INVENTORY` | The operational sheet already has the 7-column header the writer matches | A new portal workbook, not a header edit of `Data - PETLENS FORM` | No change until that workbook exists |

The current form collects name, email, organization, field of research, research details, notes, files, and optional dog label, breed, age, and weight. It does not ask health, injury, sex, surface, camera angle, gait, or slow motion in the browser fields that were inspected. Those recording facts can be supplied on the API (`surfaceCode`, `gaitTypeCode`, `cameraAngleCode`) and are stored when present. The form's notes text asks the researcher to describe camera view and gait in prose. That prose is `submissions.notes`, not a structured gait code.

## Needs PetLens approval

| Decision | Why it is blocked |
| --- | --- |
| Whether health and injury questions return, and whether they are per dog, per submission, or per recording | The legacy export asked them as optional. The current app does not |
| The approved lists for surface, camera angle, gait, and document category | The database has example codes only: treadmill, grass, side, front, walk, trot, protocol, paper |
| Whether a claimed dog id should attach immediately or stay pending | The code keeps it pending |
| Whether `OWNER DATA` should be one row per person instead of one row per submission | The writer follows the observed workbook, which is per submission |
| Whether `VIDEO INVENTORY` on the portal workbook should add dog id, stored name, size, duration, resolution, fps, date, breed, age, weight, gait, surface, camera angle, slow motion, and organization status | Those values exist in PostgreSQL. Adding them to the operational sheet would change its header and stop the sync |
| Whether institutional users need a real batch object | Today a "batch" sheet row is one submission's upload counts |

## Needs approved legal wording and permission codes

| Decision | Current behavior |
| --- | --- |
| Consent body | Placeholder version remains. Production create refuses it. No wording is invented here |
| Official permission codes | None in the repository. Example JSON is rejected |
| Five sheet columns: Research, AI Development, AI Training, Testing, Publication | The writer no longer copies one status into all five. Those cells are blank. They are not grants |
| `Submission Authorization` | The cell is the consent version label, for example `placeholder-not-for-production`, not the word `accepted` |
| Per-video permission | `videos.usage_permission_code` stays empty until a real code is chosen. `not_provided` is not a grant |

A future permission row, if PetLens defines the codes, needs its own code, decision, the person, the submission, the consent version, the time, and an audit reference. One general status must not fill several of those decisions.

## Legacy RESPONSES

The 22 columns are a form export, read on 17 Dec 2026 and listed in `docs/GOOGLE_SHEETS_DATA_MAPPING.md`. The portal does not read or write that tab.

| Legacy question | Stored now? |
| --- | --- |
| Timestamp, emails, full name | Submission time, `researchers.email`, `researchers.full_name` |
| Dog name, breed, age, weight | `dog_entries` when the current form or API sends them |
| Health, injuries | Not stored |
| Activity in the video | Only if the researcher put it in notes or research details |
| Camera angle, recording type, recording date | Structured columns exist on `videos` and are optional. The current form puts camera and gait prose in notes |
| Several permission questions | Not stored as separate answers. One optional permission code exists |
| The uploaded video | The Drive file and `videos` row |

No separate question-and-answer table is proposed. The answers the portal actually has already have columns. The answers it does not have cannot be recovered from PostgreSQL. They remain only in the operational `RESPONSES` tab, which this work does not modify.

## Batch

A true batch would need a batch id, an organization, a creator, the submission ids in it, and counts of dogs, recordings, and documents, plus a completion rule that is not the same as one submission's upload sessions. That object is not defined and is not implemented. `BATCH SUBMISSIONS` in the current writer is a per-submission upload count. It must not be described as an institutional batch.
