import { loadLocalEnv } from "../src/server/env-file";
import { runStorageProbe, verifyStorageConnectivity } from "../src/server/storage/connectivity";

loadLocalEnv();

const role = process.argv.includes("--worker") ? "worker" : "web";

async function main() {
  const bucket = await verifyStorageConnectivity();
  const probe = await runStorageProbe();
  const report = {
    role,
    bucket,
    probe,
  };
  process.stdout.write(`${JSON.stringify(report)}\n`);
  if (!probe.ok) process.exit(1);
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : "The storage probe failed.";
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
