# Architecture

The app is one form with two steps. Step 1 keeps the researcher fields in the browser. Step 2 keeps selected files in the browser until each file is uploaded.

`POST /api/submissions` with JSON `{"intent":"check"}` only checks whether server-side Google OAuth is configured. That response never includes a submission ID.

When the check says Google is connected, submit does three things:

1. `{"intent":"create"}` refreshes an OAuth token for petlens.app@gmail.com and creates a Drive folder named with a new submission ID inside the existing `01 - Incoming Videos` folder in `Petlens Dataset`. It does not create those parent folders. If either one is missing, submit stops with that error. No password is sent. This response includes the submission ID and `saved: false`.
2. One multipart request per selected file. The server streams that file to a temporary directory, enforces the upload limits, and uploads it to the submission folder. A ZIP is inspected and extracted in that directory. Extracted bytes, including nested archives, count toward `UPLOAD_MAX_SUBMISSION_BYTES` together with files already stored for that submission. Each extracted dataset file is uploaded under its original name. The temporary directory is removed after the request succeeds or fails. The Drive upload is one PUT of that stream. If the transfer is interrupted, it is not resumed; Retry starts a new upload.
3. `{"intent":"finalize"}` lists the files in the Drive folder and upserts one row on the `SUBMISSIONS` tab of `Data - PETLENS FORM`. A later retry updates that same row instead of appending another one.

`OWNER DATA`, `DOG DATA`, `CONSENT`, `RESPONSES`, `BATCH SUBMISSIONS`, and `VIDEO INVENTORY` are not updated. The confirmation screen renders only when finalize returns `saved: true`, `partial: false`, and a submission ID. A partial save stays on the upload step, shows the submission ID, and leaves failed files in the queue with Retry.
