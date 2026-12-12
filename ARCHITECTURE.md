# Architecture

The app is one form with two steps. Step 1 keeps the researcher fields in the browser. Step 2 keeps selected files in the browser until each file is uploaded.

`POST /api/submissions` with JSON `{"intent":"check"}` only checks whether server-side Google OAuth is configured. That response never includes a submission ID.

When the check says Google is connected, submit does three things:

1. `{"intent":"create"}` refreshes an OAuth token for petlens.app@gmail.com and creates a Drive folder named with a new submission ID inside the existing `01 - Incoming Videos` folder in `Petlens Dataset`. It does not create those parent folders. If either one is missing, submit stops with that error. No password is sent. This response includes the submission ID and `saved: false`.
2. Videos and documents are uploaded in 256 KiB chunks to `POST /api/uploads` and `PUT /api/uploads/:id`. The percentage on each row is `uploadedBytes / size` from the last byte Drive confirmed, or from the browser's upload progress for a ZIP until the server responds. The Drive session URL is not sent to the browser. A chunk that was already confirmed is not sent again. ZIP files are still one request because the archive has to be complete before it can be extracted. That ZIP request is not resumed after a dropped connection; Retry sends it again. A video chunk session expires after 24 hours.
3. `{"intent":"finalize"}` lists the files in the Drive folder and upserts one row on the `SUBMISSIONS` tab of `Data - PETLENS FORM`. A later retry updates that same row instead of appending another one.

`OWNER DATA`, `DOG DATA`, `CONSENT`, `RESPONSES`, `BATCH SUBMISSIONS`, and `VIDEO INVENTORY` are not updated. The confirmation screen renders only when finalize returns `saved: true`, `partial: false`, and a submission ID. A partial save stays on the upload step, shows the submission ID, and leaves failed files in the queue with Retry.
