# Submission form

The current behavior is described in `docs/IMPLEMENTATION_STATUS.md`. Submission IDs are `PL-YYYY-NNNN`. A separate upload token authorizes uploads. Consent text comes from the server and is stored with the submission. Additional notes stay required.

# Submission form (previous portal notes)

Two steps: Researcher Information, then Upload Dataset.

The upload step is one file area, split into videos and documents. Each row shows Waiting, Uploading, Uploaded, or Failed. The counts use those statuses. There is no percent complete. Retry uploads that failed file again and leaves it in the queue. Files already marked Uploaded are not sent again.

A ZIP is listed from its central directory, then opened on the server. Unsupported files stay visible under Not included with the reason they were rejected.

Submit is blocked when Google OAuth is not configured. The screen says nothing was saved. A confirmation and submission ID appear only after Drive has stored every selected file and Sheets has written the row. If some files fail, the submission ID is shown on the upload step and the sheet status is Partial.

File size, submission size, and ZIP limits are configurable. See `.env.example`.
