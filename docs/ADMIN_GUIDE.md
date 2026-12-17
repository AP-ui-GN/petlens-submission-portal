# Administrator guide

`/admin` is the only administrative screen. It does not create researcher accounts.

## Sign in

Production sign-in posts a Google ID token to `/api/admin/session`. The server checks the token with Google and accepts only an email that already has an active user row. Dev sign-in is available only when `PETLENS_ADMIN_DEV_LOGIN=1` and `PETLENS_ENV` is not `production`.

The session cookie is httpOnly. State-changing admin posts require the site origin and the CSRF value from the `petlens_csrf` cookie.

## What an operator can do

- Search by submission id, researcher, organization, and status.
- Open one submission and read the consent version, dogs, videos, documents, archives, unfinished uploads, and sheet sync rows.
- Approve or reject one video. The button asks for confirmation. Nothing is approved by a job.
- Queue a failed background job again. A job that is still running is not reset by that button. The worker itself returns a job to the queue after it has been locked for 15 minutes.
- Export video metadata as CSV or JSON when the signed-in role includes export. PII is omitted unless the role includes PII and the export URL sets `pii=1`.

Dataset users do not use this page. They use an API token and `clients/python/petlens_dl.py`.

## Decisions the operator records

A review row stores the decision, the actor, and the time. Rejected files stay in Incoming. The application does not move them to an approved or rejected Drive folder.
