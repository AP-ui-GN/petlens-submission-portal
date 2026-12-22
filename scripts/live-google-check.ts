import { loadLocalEnv } from "../src/server/env-file";

loadLocalEnv(process.env.PETLENS_DISPOSABLE_ENV_FILE ?? ".env.disposable.local");

async function main() {
  const { runDisposablePreflight } = await import("../src/server/google/disposable-preflight");
  const result = await runDisposablePreflight();
  console.log(JSON.stringify({ status: "READ_ONLY", ...result }));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "The Google check failed.";
  console.log(JSON.stringify({ status: "FAILED", liveCalls: "attempted", message }));
  process.exit(1);
});
