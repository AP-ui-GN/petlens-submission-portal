import { loadLocalEnv } from "../src/server/env-file";
import { resetAdminMfa } from "../src/server/auth/mfa";
import { PLATFORM_OWNER_EMAIL } from "../src/server/auth/platform-owner";
import { closePool, databaseUrl } from "../src/server/db/pool";

loadLocalEnv();

async function main() {
  if (process.env.PETLENS_MFA_RECOVERY !== "1") {
    throw new Error("Set PETLENS_MFA_RECOVERY=1 only after the operator has verified the platform owner.");
  }
  const url = databaseUrl();
  const database = url.split("/").pop()?.split("?")[0] ?? "";
  if (database === "petlens" && process.env.PETLENS_BOOTSTRAP_OPERATIONAL !== "1") {
    throw new Error("Refusing to reset MFA on the operational database. Set PETLENS_BOOTSTRAP_OPERATIONAL=1 only after a backup and explicit authorization.");
  }
  const result = await resetAdminMfa(PLATFORM_OWNER_EMAIL);
  process.stdout.write(`${JSON.stringify({ ok: true, email: result.email, role: result.role, totpEnabled: result.totpEnabled })}\n`);
}

main()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "MFA recovery failed."}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });
