# PetLens platform-owner bootstrap

The designated primary administrator email is `petlens.app@gmail.com`.

The existing highest role is `owner`. That role is the platform-owner role.

## Secure setup

1. Apply migrations through `0024` on the target database after a backup.
2. Store a unique password of at least 12 characters in the host secret manager as `PETLENS_INITIAL_ADMIN_PASSWORD`.
3. Do not use `petlens123`. That value is rejected.
4. Run the bootstrap command explicitly:

```bash
PETLENS_INITIAL_ADMIN_PASSWORD=... npm run admin:bootstrap
```

The command is idempotent. It creates the account if needed, promotes it to `owner`, and requires a password change on first login.

The operational database `petlens` is refused unless `PETLENS_BOOTSTRAP_OPERATIONAL=1` is set after migrations and a backup.

The bootstrap command never prints the password.

## First login

Sign in at `/admin`. If the account still has a temporary password, PetLens requires `/admin/password` before storage administration.

## Protections

- The designated platform owner cannot be demoted or suspended.
- The last active owner cannot be removed.
- Public researcher or owner signup cannot create an administrator.
- MFA columns exist, but TOTP enrollment is not yet required at sign-in.

## Recovery

Use the existing password-reset token flow. Do not paste reset tokens or passwords into chat or logs.
