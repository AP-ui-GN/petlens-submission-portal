# Production readiness checklist

| Requirement | Status | Notes |
| --- | --- | --- |
| Researcher intake and consent hash | COMPLETE | Placeholder text still blocks production |
| Approved consent wording | BLOCKED | Supply the text. Insert a new `consent_versions` row. Do not edit the old body |
| Usage-permission codes | BLOCKED | Migration `0013` adds `disposition` (`granted`, `denied`, `limited`, `unspecified`). PetLens must supply the codes. `not_provided` does not grant access |
| Live Drive and Sheets for one synthetic submission | COMPLETE | `PL-2026-0001` on 15 Dec 2026. Do not repeat without approval |
| Python dataset download | PARTIAL | Streams and checks SHA-256. Live run correctly returned no files because none were approved |
| Admin Google audience check | PARTIAL | Production rejects a token whose `aud` is not configured |
| Shared rate limit | PARTIAL | Postgres table `rate_limit_hits` when `PETLENS_ENV=production` |
| Captcha | BLOCKED | Set `PETLENS_CAPTCHA_PROVIDER=turnstile` and `PETLENS_CAPTCHA_SECRET` after you choose it |
| Separate worker | PARTIAL | Command exists. Not run against the live sheet in this review |
| Docker web and worker targets | NEEDS VERIFICATION | Dockerfile defines them. Docker is not installed here |
| Host and backup restore | PARTIAL | `scripts/restore-drill.sh` restored `petlens_test` into `petlens_restore_drill` (12 migrations, then `0013`). No host selected. The live database was not overwritten |
| OAuth secret rotation | BLOCKED | Rotate outside chat. Testing-mode tokens expire in 7 days |
| Automatic approval or file moves | NOT STARTED | Intentionally absent |
