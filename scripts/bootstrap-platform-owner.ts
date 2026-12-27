import { loadLocalEnv } from "../src/server/env-file";
import { bootstrapPlatformOwner, PLATFORM_OWNER_EMAIL } from "../src/server/auth/platform-owner";
import { closePool, databaseUrl } from "../src/server/db/pool";

loadLocalEnv();

async function main() {
  const url = databaseUrl();
  const database = url.split("/").pop()?.split("?")[0] ?? "";
  if (database === "petlens" && process.env.PETLENS_BOOTSTRAP_OPERATIONAL !== "1") {
    throw new Error("Refusing to bootstrap the operational database. Set PETLENS_BOOTSTRAP_OPERATIONAL=1 only after migrations and a backup.");
  }
  const password = process.env.PETLENS_INITIAL_ADMIN_PASSWORD;
  const result = await bootstrapPlatformOwner({
    password,
    displayName: "PetLens platform owner",
  });
  process.stdout.write(`${JSON.stringify({
    ok: true,
    email: PLATFORM_OWNER_EMAIL,
    created: result.created,
    promoted: result.promoted,
    mustChangePassword: result.mustChangePassword,
  })}\n`);
}

main()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Bootstrap failed."}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    delete process.env.PETLENS_INITIAL_ADMIN_PASSWORD;
    await closePool();
  });
