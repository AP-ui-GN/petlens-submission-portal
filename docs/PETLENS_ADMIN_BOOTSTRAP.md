# PetLens platform-owner bootstrap

The designated primary administrator email is `petlens.app@gmail.com`.

The existing highest role is `owner`. That role is the platform-owner role.

## Secure setup

1. Apply migrations through `0025` on the target database after a backup.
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

The platform owner must then enroll an authenticator at `/admin/mfa`. Password-only sessions cannot open `/admin/storage` or other administrator APIs.

## MFA

- Enrollment shows a QR code and a manual setup key for a standard TOTP authenticator.
- The TOTP secret is stored encrypted with `PETLENS_DATA_KEY`.
- Sign-in after enrollment requires the authenticator code. The server checks the code before issuing a full administrator session.
- Eight one-time recovery codes are shown once after enrollment.
- A recovery code signs the owner in, disables the old authenticator, revokes sessions, and requires enrollment again.
- The owner role is preserved during enrollment and recovery.

If both the authenticator and the recovery codes are lost, an operator who has verified the owner can reset MFA:

```bash
PETLENS_MFA_RECOVERY=1 npm run admin:mfa-recover
```

That command refuses the operational database unless `PETLENS_BOOTSTRAP_OPERATIONAL=1` is also set after a backup. It never prints secrets.

## Protections

- The designated platform owner cannot be demoted or suspended.
- The last active owner cannot be removed.
- Public researcher or owner signup cannot create an administrator.
- MFA is enforced on the server. A frontend screen alone is not enough.

## Recovery

Use the existing password-reset token flow for a forgotten password. Do not paste reset tokens, passwords, authenticator secrets, or recovery codes into chat or logs.
