# Metadata schema

Authoritative tables, as implemented:

| Record | Table | Id | Points at |
| --- | --- | --- | --- |
| Organization | `organizations` | internal id, unique normalized name | researchers via submissions |
| Researcher | `researchers` | email | submissions |
| Submission | `submissions` | `PL-YYYY-NNNN` | researcher, organization, consent |
| Dog | `dogs` | `DOG-…` | entries |
| Dog in a submission | `dog_entries` | internal id | dog, submission, reported breed, age, weight |
| Video | `videos` | `VID-…` | storage object, optional dog entry, optional archive |
| Document | `documents` | `DOC-…` | storage object, optional archive |
| Archive | `archives` | `ARC-<id>` stored name | storage object |
| Bytes | `storage_objects` | internal id | provider file id, original name, stored name, size, MIME, SHA-256, container |
| Consent | `consent_records` | one per submission and version | immutable body hash and time |
| Review | `review_decisions` | append-only | video and decision |
| File move | `videos.organization_status` | `not_requested`, `pending`, `organized`, `failed` | separate from `review_status` |

`storage_containers` holds `root`, `videos`, `documents`, and `dataset` for one submission. `storage_objects.container_id` must belong to that submission. Migration `0014` rejects a cross-submission container.

Sex is not a column. Technical width, height, duration, and codec live in `video_technical_metadata` when ffprobe succeeds.
