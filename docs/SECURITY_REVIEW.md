# Security review

Reviewed on the production-readiness branch against the code and the automated tests. This is not a penetration test.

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

- Rate limiting is in memory in one process. A second instance does not share the counter.
- Admin session lookup hashes the presented token and compares it in SQL, which is sound, but a deployment with a very large session table scans that table. An index on `token_hash` already exists.
- Google sign-in uses tokeninfo and does not check the token audience in this codebase. Set `GOOGLE_OAUTH_CLIENT_ID` and treat audience checking as follow-up work before production admin login.
- There is no CAPTCHA. Dev password login exists only when `PETLENS_ADMIN_DEV_LOGIN=1` and the environment is not production.
- The local migrate script sets the `petlens_app` password when `PETLENS_ENV` is not production. Production must set that password outside the repository.
- The whole-file Drive upload is one PUT. A network failure in the middle of that PUT is not byte-resumed. Chunked uploads restage from PostgreSQL.
- Consent text is still a placeholder. Production create is blocked until a real version replaces it.
- Sheet and Drive failures are retried twice inside one request. That is not a substitute for the background job, which remains the recovery path.

No issue in this list was closed by weakening a test.
