# Security

Google credentials are read on the server from `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN`, and `GOOGLE_SHEET_ID`. They are not `NEXT_PUBLIC_` variables. The OAuth account is petlens.app@gmail.com. A password is not stored or sent.

Submit does not confirm a submission unless Drive has stored the files and Sheets has appended the row. A missing credential returns a not-connected error and no submission ID.

Selected files stay in the browser until that connected submit. The JSON connection check does not upload them.
