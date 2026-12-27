# PetLens Google OAuth recovery

Superseded. PetLens no longer uses Google OAuth at runtime. Do not restore Google credentials for the current application.

The current refresh token is expired or revoked. Google returns `invalid_grant` with `Token has been expired or revoked.` Both `.env.local` and `.env.disposable.local` use that same token. Do not paste the token, the client secret, or the authorization code into chat.

A consent screen left in Testing expires refresh tokens after seven days. Publishing the consent screen is a Google verification decision. Until that decision is made, a new token will expire again.

## What you need to do

1. Open the Google Cloud OAuth client already used by PetLens.
2. Check the OAuth consent screen status. If it is Testing, either keep reissuing tokens or decide whether to publish the app.
3. Add this authorized redirect URI if it is not already registered:

```text
http://127.0.0.1:53682/callback
```

4. On the machine that holds the gitignored env file, run:

```bash
PETLENS_OAUTH_ENV_FILE=.env.disposable.local npx tsx scripts/recover-google-oauth.ts authorize
```

5. Open the URL written to `/tmp/petlens-oauth-url.txt`. Sign in as `petlens.app@gmail.com` and approve Drive and Sheets access.
6. The script writes the new refresh token back to the env file and prints only `TOKEN_OK` or a blocked status. `TOKEN_OK` means the refreshed token succeeded for both Drive and Sheets. A written token alone is not enough.
7. Repeat the check for `.env.local` only if that file should use the same new token:

```bash
PETLENS_OAUTH_ENV_FILE=.env.local npx tsx scripts/recover-google-oauth.ts check
```

If `.env.local` still holds the revoked token, run the authorize command again with `PETLENS_OAUTH_ENV_FILE=.env.local`.

8. Tell the agent that recovery is finished. Do not paste the new token.

## After recovery

```bash
npx tsx scripts/recover-google-oauth.ts check
npx tsx scripts/controlled-google-integration.ts
```

The preflight must pass as `petlens.app@gmail.com` against `PetLens Disposable Test Dataset` and `PetLens Disposable Test Sheet` before any upload or sheet write.

Production secrets belong in the host secret store, not in chat and not in git.
