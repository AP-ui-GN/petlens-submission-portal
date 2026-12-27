# PetLens institutional approval decisions

Prepared: 23 Dec 2026, about 11:10 PM America/New_York.

This note lists the decisions required before institutional intake can open. It does not invent approved wording, permission codes, or usage rights. A blank permission is not a grant.

The current product scope remains video submission. This note does not add a consent-form workflow.

## Current gate

Production create stays closed while either of these is true:

- The active consent version is `placeholder-not-for-production`.
- No usable permission catalog is installed.

On the local `petlens` database checked for this release, the active consent version is still `placeholder-not-for-production`, and the usable permission count is 0.

Every new submission currently stores these five answers as `not_provided`:

| Decision | Stored key | Current status |
| --- | --- | --- |
| Research use | `research` | `not_provided` |
| AI development | `ai_development` | `not_provided` |
| AI training | `ai_training` | `not_provided` |
| Testing | `testing` | `not_provided` |
| Publication | `publication` | `not_provided` |

`not_provided` means the decision was not collected. It is not approval and it is not denial.

Dataset download also requires an approved video and a permission whose catalog row allows access. A blank video permission does not grant access.

## Decisions required from PetLens

1. Approve the consent wording, version label, and body hash. Retire the placeholder.
2. Decide the five permission questions and the allowed answers for each one.
3. Decide what each answer means for review, download, sharing, research use, AI development, AI training, testing, and publication.
4. Approve the usage-permission catalog codes, labels, descriptions, and dispositions. Example and placeholder codes cannot be installed.
5. Decide whether a later permission change is allowed, and if so, how the new decision is recorded without editing the original row.
6. Decide the recording-surface catalog. The current surface list is still the example catalog until PetLens approves it.
7. Keep institutional intake closed until those approvals exist. A successful disposable Google test is not that approval.

## What the application will not do

- It will not treat a blank answer as approval.
- It will not copy one permission answer onto the other four.
- It will not install invented permission values.
- It will not open institutional intake from a deployment or a passing test.
