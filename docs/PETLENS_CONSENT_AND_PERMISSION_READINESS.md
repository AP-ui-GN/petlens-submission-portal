# PetLens consent and permission readiness

Prepared: 21 Dec 2026, about 11:45 PM America/New_York.

This note records what the application stores today. It does not invent legal wording, and it does not treat a missing answer as approval.

## Current consent placeholder

The installed consent version is `placeholder-not-for-production`.

The stored body says that PetLens has not supplied the approved wording and that this version must not be used in production.

`consent_versions.body_text` and `body_sha256` cannot be edited after insert. A submission stores one `consent_records` row with the accepted name, email, version, body hash, and acceptance time. That row cannot be updated or deleted.

Production intake stays closed while the current version label starts with `placeholder`, and while no approved permission catalog is configured. Development and the disposable tests can still create submissions against the placeholder. Those records are test data.

Synthetic records created during this hardening pass are marked `TEST DATA` or `TEST DATA / NOT APPROVED`.

## Five permission decisions

Each submission receives five independent answers. One answer is never copied onto the other four.

| Decision | Stored key | Initial status |
| --- | --- | --- |
| Research use | `research` | `not_provided` |
| AI development | `ai_development` | `not_provided` |
| AI training | `ai_training` | `not_provided` |
| Testing | `testing` | `not_provided` |
| Publication | `publication` | `not_provided` |

`not_provided` means the decision was not collected. It is not a grant, and it is not a denial.

The same five keys also exist on `video_permission_answers`. The current submission form does not collect these decisions. The summary tells the researcher that leaving a permission blank does not grant dataset access.

A separate video field, `videos.usage_permission_code`, can be set later by an administrator only after PetLens installs an approved permission code. That code is not one of the five submission decisions. A blank video permission does not grant dataset access. Dataset download requires an approved video and a permission whose catalog row allows access.

## Where each decision is stored

| Fact | Table | Sheet |
| --- | --- | --- |
| Consent version label | `consent_versions.version_label` | `CONSENT.Submission Authorization` |
| Acceptance name, email, and time | `consent_records` | `CONSENT.Consent Date` |
| Research decision | `submission_permission_answers` where `permission_key = 'research'` | `CONSENT.Research Permission` |
| AI development decision | `submission_permission_answers` where `permission_key = 'ai_development'` | `CONSENT.AI Development Permission` |
| AI training decision | `submission_permission_answers` where `permission_key = 'ai_training'` | `CONSENT.AI Training Permission` |
| Testing decision | `submission_permission_answers` where `permission_key = 'testing'` | `CONSENT.Testing Permission` |
| Publication decision | `submission_permission_answers` where `permission_key = 'publication'` | `CONSENT.Publication Permission` |
| Later video usage code | `videos.usage_permission_code` and `videos.usage_permission_status` | Not one of the five consent columns |

The consent sheet writes the stored status. When the status is `provided`, it writes the permission code. Otherwise it writes the status, which is currently `not_provided`.

## How permission changes are audited

`submission_permission_answers` and `video_permission_answers` reject updates and deletes. A recorded answer cannot be silently rewritten.

Creating a submission writes `audit_events` action `submission.create`.

An administrator can set a video usage code through `setVideoUsagePermission`. That writes `audit_events` action `video.permission`, with the previous code and status and the new code, status, and disposition.

There is no researcher or administrator path today that changes one of the five submission answers after insert. Because those rows are immutable, a later approved collection flow would need a new recorded decision, not an overwrite of `not_provided`.

Repeating a create request for an unfinished submission writes `submission.token_reissue`. That event records that the upload token was replaced. It does not change consent or permission answers.

## What must be approved before production

1. PetLens must supply the approved consent wording, version label, and body hash. The placeholder must be retired.
2. PetLens must decide the five permission questions and the allowed answers. The application must collect each answer separately. Until then, every new submission stores `not_provided`.
3. PetLens must install the approved usage-permission catalog. Example and placeholder codes cannot be installed. Production create stays blocked until that catalog exists.
4. PetLens must decide whether a later change to a permission is allowed, and if so, how the new decision is recorded without editing the original row.
5. Institutional intake must stay closed until those approvals exist. A successful disposable Google test is not that approval.
6. Synthetic and placeholder records must not be treated as consented research submissions.
