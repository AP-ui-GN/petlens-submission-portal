# Deployment

PostgreSQL is the application database (`DATABASE_URL`). Run `npm run db:migrate` before `npm start`. The container skeleton is `Dockerfile` (`output: standalone`) and expects `ffmpeg` for technical metadata. This repository still has no petlens.app@gmail.com credentials and has not been deployed. Live Drive, live Sheets, and a production host are not verified here. See `docs/IMPLEMENTATION_STATUS.md`.

## What has to be set before a real deployment

- `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and `GOOGLE_OAUTH_REFRESH_TOKEN` for petlens.app@gmail.com. These stay on the server. Do not prefix them with `NEXT_PUBLIC_`.
- `GOOGLE_SHEET_ID` for the existing spreadsheet `Data - PETLENS FORM`.
- The Drive folders `Petlens Dataset` and `01 - Incoming Videos` must already exist. The app does not create them.
- `DATABASE_URL` for the runtime role `petlens_app`. This role is not a superuser. `DATABASE_MIGRATE_URL` is a separate role that can apply `migrations/`. `PETLENS_DATA_KEY` (64 hex characters) is required when `PETLENS_ENV=production`.
- PostgreSQL disk for `upload_chunks` while uploads are in progress. See `docs/UPLOAD_STAGING.md`. The app container disk is not that store.
- `GOOGLE_DATASET_ROOT_FOLDER_ID`, `GOOGLE_INCOMING_FOLDER_ID`, `GOOGLE_APPROVED_FOLDER_ID`, and `GOOGLE_REJECTED_FOLDER_ID` for the existing dataset root and its existing incoming, approved, and rejected folders. The app checks those parent relationships and does not look the folders up by name. A missing id fails closed.
- Upload limits in `.env.example`.
- HTTPS in front of the Node server. This repository does not terminate TLS by itself.

## What the process does not do

- It does not resume an interrupted Drive PUT from the last byte unless the client sends the next chunk to `/api/uploads/:id` and the server still has that upload session. A lost session expires after 24 hours.
- It does not move files into Approved, Rejected, or Testing folders.
- It does not create researcher accounts.

Run two processes against the same external database. The web process is `npm run build` then `npm start`. The worker is `npm run worker` from a source checkout. The standalone image from `Dockerfile` serves the web process only. Docker is not installed in the workspace where this was written, so that image has not been built. Do not commit a `.env` file.

`/api/health` answers when the process is up. `/api/health/ready` also checks the database, the production environment variables, and Google configuration. Ready stays failed until Google is configured.

Shutting the worker down with SIGTERM stops the loop after the current batch. A job left `running` returns to the queue after 15 minutes. See `docs/BACKUP.md` for dump and restore. A restore was not executed here. A hosting provider has not been chosen.
