# PetLens security review

Prepared: 23 Dec 2026, about 10:45 PM America/New_York.

This review is against the code and the automated tests on `cursor/controlled-integration-readiness-e680`. It is not a penetration test. No live admin login with a real Google account was run. Google OAuth is currently expired.

## Confirmed controls

- State-changing routes require an allowed `Origin`. `X-Forwarded-Host` is ignored unless `PETLENS_TRUST_PROXY=1`.
- Admin form posts send the CSRF token in the body as well as the cookie. Admin sessions are `HttpOnly`, `SameSite=Lax`, and `Secure` in production.
- Admin review, record removal, and dog-link actions now require the posted submission id to own the video, document, or dog entry.
- Job retry already refused a job that belonged to another submission.
- Dataset routes resolve a hashed API token. Unknown token scopes are rejected at issuance. `videos:read`, `videos:download`, `exports:create`, `pii:read`, and `tokens:manage` are the recognized scopes.
- Dataset downloads re-check the grant. A revoked token is 401. A missing or revoked grant is 404.
- Export omits researcher PII unless the caller has the PII scope and passes `pii=1`.
- Consent create requires `consentAccepted`, the current version id, and the SHA-256 of the exact consent body.
- Production create stays blocked while consent is a placeholder or the permission catalog is empty.
- `petlens_app` can insert and update intake rows and delete only `upload_chunks`. It cannot create tables or delete consent records.
- ZIP extraction rejects absolute paths, `..`, symlinks, encryption, and zip bombs. Archive entry, depth, and expanded-size limits are enforced.
- Upload size limits are enforced before bytes are kept. PDF, MP4, MOV, and AVI magic bytes are checked.
- SQL uses bound parameters. Sheet tab names are checked against the managed list.
- Logs redact PostgreSQL URLs, `GOCSPX-` secrets, bearer tokens, and refresh-token prefixes.
- Production processes refuse to start when required secrets are missing or when `PETLENS_SKIP_DRIVE` or `PETLENS_ADMIN_DEV_LOGIN` is set.
- Security headers include `frame-ancestors 'none'` and `default-src 'self'`.

## Issues that remain

- Google OAuth is expired. Live Drive, Sheets, and admin Google sign-in were not rechecked.
- There is no CAPTCHA until `PETLENS_CAPTCHA_PROVIDER` is set.
- Outside production, rate limiting is in memory in one process. Production uses `rate_limit_hits`.
- A live admin login has not been run.
- Consent text is still a placeholder. Production intake stays closed.
- An owner can revoke any API token by numeric id. Only an owner has `tokens:manage`.
- The whole-file Drive upload is one PUT. Chunked uploads restage from PostgreSQL.

No protection was weakened to make a test pass.
