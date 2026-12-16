import { missingGoogleEnv } from "@/server/env";
import { loadLocalEnv } from "@/server/env-file";
import { log } from "@/server/log";
import { workerLoop } from "@/server/jobs/handlers";

async function main() {
  loadLocalEnv();
  log("info", "worker.google", { missing: missingGoogleEnv() });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  log("info", "worker.start", {});
  await workerLoop({ signal: controller.signal });
  log("info", "worker.stop", {});
}

if (process.argv[1]?.endsWith("worker.ts")) {
  main().catch((error) => {
    log("error", "worker.crash", { error: error instanceof Error ? error.message : "worker failed" });
    process.exit(1);
  });
}
