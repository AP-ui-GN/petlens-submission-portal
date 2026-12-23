import { loadLocalEnv } from "../src/server/env-file";
import { runDisposablePreflight } from "../src/server/google/disposable-preflight";
import { workerOnce } from "../src/server/jobs/handlers";
import { getPool } from "../src/server/db/pool";

loadLocalEnv(".env.disposable.local");

async function counts() {
  const jobs = await getPool().query<{ kind: string; status: string; count: string }>(
    "SELECT kind, status, COUNT(*)::text AS count FROM jobs GROUP BY kind, status ORDER BY kind, status",
  );
  return jobs.rows;
}

async function main() {
  if (process.env.PETLENS_DISPOSABLE_GOOGLE !== "1") throw new Error("Disposable mode is not enabled.");
  await runDisposablePreflight();
  const started = Date.now();
  let processed = 0;
  for (;;) {
    const count = await workerOnce();
    processed += count;
    if (count === 0) break;
    if (processed % 50 === 0) {
      console.log(JSON.stringify({ processed, elapsedMs: Date.now() - started, jobs: await counts() }));
    }
  }
  console.log(JSON.stringify({ done: true, processed, elapsedMs: Date.now() - started, jobs: await counts() }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "drain failed");
  process.exit(1);
});
