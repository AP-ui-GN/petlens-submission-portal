# Architecture

The app is one form with two steps. Step 1 keeps the researcher fields in the browser. Step 2 keeps selected files in the browser until submit.

`POST /api/submissions` with JSON only checks whether server-side Google OAuth is configured. That response never includes a submission ID.

A multipart submit runs only after that check says Google is connected. The server then:

1. Refreshes an OAuth token for petlens.app@gmail.com. No password is sent.
2. Creates a Drive folder named with a new submission ID and uploads the files into it.
3. Appends one row to the `SUBMISSIONS` tab of the spreadsheet `Data - PETLENS FORM`.

`OWNER DATA`, `DOG DATA`, `CONSENT`, `RESPONSES`, `BATCH SUBMISSIONS`, and `VIDEO INVENTORY` are not updated. The confirmation screen renders only when the server returns `saved: true` and a submission ID from that completed save.
