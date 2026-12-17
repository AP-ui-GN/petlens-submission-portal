# Google credential rotation

The OAuth client secret and refresh token that were pasted into chat must be treated as exposed. Do not paste the replacements into chat.

1. In Google Cloud, open the PetLens web client and reset the client secret.
2. On a machine you control, repeat the localhost consent flow as `petlens.app@gmail.com` with the new secret. The redirect URI stays `http://127.0.0.1:8765/`.
3. Write the new client id, secret, refresh token, spreadsheet id, and incoming folder id into `.env.local` or the host secret store. `.env.local` is gitignored.
4. Run `npx tsx scripts/live-google-check.ts`. It prints the account email and folder names. It must show `petlens.app@gmail.com` and must not print the secret or refresh token.
5. In Google Cloud, confirm the old secret no longer works. Google invalidates the previous client secret when you reset it. Refresh tokens issued to the old secret stop working.
6. Search the git history for the secret prefix `GOCSPX-` before any release. A match in a commit means that commit must not be pushed further. A search of the tracked files on 15 Dec 2026 found no such prefix. `.env.local` is gitignored. The production build output was checked and did not contain that prefix.

This rotation has not been performed. The read-only check has not been repeated with replacement credentials.

The consent screen is in Testing. Google expires those refresh tokens after 7 days. Application code cannot extend that. Moving the OAuth app to production requires your approval and Google's verification for the Drive scope. Do not publish the OAuth app until you decide that.
