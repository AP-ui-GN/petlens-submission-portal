import { createServer } from "node:http";
import { assertProductionRuntime } from "@/server/env";
import { missingStorageEnv } from "@/server/storage/config";
import { verifyStorageConnectivity } from "@/server/storage/connectivity";
import { loadLocalEnv } from "@/server/env-file";
import { getPool } from "@/server/db/pool";
import { log } from "@/server/log";
import { workerLoop } from "@/server/jobs/handlers";

async function main() {
  loadLocalEnv();
  assertProductionRuntime();
  const connectivity = await verifyStorageConnectivity();
  log("info", "worker.storage", { missing: missingStorageEnv(), status: connectivity.status, ok: connectivity.ok });
  startHealthServer();
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  log("info", "worker.start", {});
  await workerLoop({ signal: controller.signal });
  log("info", "worker.stop", {});
}

function startHealthServer() {
  const port = Number(process.env.PETLENS_WORKER_HEALTH_PORT ?? "");
  if (!Number.isInteger(port) || port <= 0) return;
  const server = createServer((request, response) => {
    if (request.url !== "/health") {
      response.writeHead(404);
      response.end();
      return;
    }
    void Promise.all([getPool().query("SELECT 1"), verifyStorageConnectivity()])
      .then(([, connectivity]) => {
        const production = process.env.PETLENS_ENV === "production";
        const ok = connectivity.ok && (!production || connectivity.status === "operational");
        response.writeHead(ok ? 200 : 503, { "content-type": "application/json" });
        response.end(JSON.stringify({ ok, database: "ok", storage: connectivity.status }));
      })
      .catch(() => {
        response.writeHead(503, { "content-type": "application/json" });
        response.end(JSON.stringify({ ok: false, database: "down", storage: "unknown" }));
      });
  });
  server.listen(port);
}

if (process.argv[1]?.endsWith("worker.ts")) {
  main().catch((error) => {
    log("error", "worker.crash", { error: error instanceof Error ? error.message : "worker failed" });
    process.exit(1);
  });
}
