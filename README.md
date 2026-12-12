# PetLens submission portal

A two-step research data form.

1. Researcher information: name, email, organization, field of research, and optional details.
2. Upload dataset: one drop area for videos (MP4, MOV, AVI) and supporting documents. A ZIP is opened on the server and each file inside is sorted into videos or documents.

Submit checks that server OAuth for petlens.app@gmail.com is configured, creates a Drive folder named with the submission ID inside `01 - Incoming Videos` in the existing `Petlens Dataset` folder, then uploads each selected file in its own request. The file is streamed to a temporary directory and then to Drive. A failed file stays in the queue and can be retried. Files that already uploaded are not sent again. When at least one file is stored, one row is written to the `SUBMISSIONS` tab of `Data - PETLENS FORM`. The status is `Received` when every selected file uploaded, and `Partial` when some failed. Existing tabs are not overwritten. If credentials are missing, or if no file is stored, submit does not show a confirmation.

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:3000. With no Google credentials in the environment, submit reports that Drive and Sheets are not connected and does not confirm a submission.

## Checks

```bash
npm run typecheck
npm run lint
npm test
npm run build
```
