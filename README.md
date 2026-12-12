# PetLens submission portal

A two-step research data form.

1. Researcher information: name, email, organization, field of research, and optional details.
2. Upload dataset: one drop area for videos (MP4, MOV, AVI) and supporting documents. A ZIP is opened, and each file inside is sorted into videos or documents.

Submit sends the record to Google only when server OAuth for petlens.app@gmail.com is configured. Files go to a Drive folder named with the submission ID. One row is appended to the `SUBMISSIONS` tab of `Data - PETLENS FORM`. Existing tabs are not overwritten. If credentials are missing, submit stops and does not show a confirmation.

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
