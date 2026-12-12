# Deployment

This environment does not have the petlens.app@gmail.com Google credentials, a PostgreSQL server, or a production host. Nothing here has been deployed.

## What has to be set before a real deployment

- `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and `GOOGLE_OAUTH_REFRESH_TOKEN` for petlens.app@gmail.com. These stay on the server. Do not prefix them with `NEXT_PUBLIC_`.
- `GOOGLE_SHEET_ID` for the existing spreadsheet `Data - PETLENS FORM`.
- The Drive folders `Petlens Dataset` and `01 - Incoming Videos` must already exist. The app does not create them.
- `PETLENS_DB_PATH` if the SQLite file should live somewhere other than `data/petlens.sqlite`. The running store is SQLite through Node's built-in `node:sqlite`. PostgreSQL is the preferred production database and is not wired up, because no PostgreSQL server is available here.
- Upload limits in `.env.example`.
- HTTPS in front of the Node server. This repository does not terminate TLS by itself.

## What the process does not do

- It does not resume an interrupted Drive PUT from the last byte unless the client sends the next chunk to `/api/uploads/:id` and the server still has that upload session. A lost session expires after 24 hours.
- It does not move files into Approved, Rejected, or Testing folders.
- It does not create researcher accounts.

Run `npm run build` and `npm start` only after the environment variables above are present on the host. Do not commit a `.env` file.
