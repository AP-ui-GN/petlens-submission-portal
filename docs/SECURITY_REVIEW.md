# Security review

Reviewed on the production-readiness branch against the code and the automated tests. This is not a penetration test.

## 16 Dec 2026

Approval now enqueues `drive.organize`. The worker moves the existing Drive file into `02 - Approved Videos` or `03 - Rejected Videos` only when that folder already exists. It does not create `Petlens Dataset` or those folders. The review decision and the file-move status are separate, so a failed move is not shown as organized. Archive bytes stay in `upload_chunks` until every extracted entry is stored. `OWNER DATA`, `DOG DATA`, `CONSENT`, `RESPONSES`, and `BATCH SUBMISSIONS` are still never written. `npm audit` on 15 Dec reported one low esbuild development-server advisory and no high or critical advisory. That audit was not repeated on 16 Dec. A live admin login was still not run.

## Confirmed controls

- State-changing routes require an allowed `Origin`. `X-Forwarded-Host` is ignored unless `PETLENS_TRUST_PROXY=1`, so a caller cannot make a foreign origin match a forged forwarded host. Admin form posts send the CSRF token in the body as well as the cookie. Redirects use that same host.
- Admin and dataset routes resolve a server session or a hashed API token. Dataset file routes call `authorizeFileRequest` on every download. A revoked token is 401. A missing or revoked grant is 404.
- Consent create requires `consentAccepted`, the current version id, and the SHA-256 of the exact consent body. A version id alone is rejected before any Google call.
- `petlens_app` can insert and update intake rows and delete only `upload_chunks`. It cannot create tables or delete consent records. Tests run under that role.
- ZIP extraction rejects absolute paths, `..`, and unsafe names. An unsafe entry does not store that entry.
- Upload size and archive entry limits are enforced before bytes are kept. A bad magic header does not keep the chunk.
- SQL in the new admin search uses bound parameters. Sheet tab names are checked against the managed list before a URL is built.
- Export omits researcher PII unless the caller has the PII scope and passes `pii=1`.
- The security response header test still requires `frame-ancestors 'none'` and `default-src 'self'`.
- Google tokens and refresh tokens stay in server environment variables. The Python client has no Google credential path. The client test asserts the source does not mention `GOOGLE_OAUTH`.
- Database errors with a SQLSTATE are not returned to the browser. Other `Error` messages are returned because the upload tests depend on specific safe messages.

## Issues that remain

- Outside production, rate limiting is in memory in one process. `PETLENS_ENV=production` uses `rate_limit_hits` and fails closed if that table errors. Admin sign-in is limited to 20 attempts a minute per client address.
- Admin sessions are stored as a SHA-256 hash in `admin_sessions.id_hash`, which is the primary key. A lookup uses that hash and ignores an expired row. Sign-out sets `expires_at` to now. The runtime role cannot delete the row.
- Google ID tokens are verified locally with `jose` against Google's published RS256 keys. The token is not sent to `tokeninfo`. Production rejects a token when `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_ADMIN_AUDIENCE` are both empty. A live admin login with a real Google account has not been run.
- There is no CAPTCHA. Dev password login exists only when `PETLENS_ADMIN_DEV_LOGIN=1` and the environment is not production.
- The local migrate script sets the `petlens_app` password when `PETLENS_ENV` is not production. Production must set that password outside the repository.
- The whole-file Drive upload is one PUT. A network failure in the middle of that PUT is not byte-resumed. Chunked uploads restage from PostgreSQL.
- Consent text is still a placeholder. Production create is blocked until a real version replaces it.
- Sheet and Drive failures are retried twice inside one request. That is not a substitute for the background job, which remains the recovery path.

No issue in this list was closed by weakening a test.
