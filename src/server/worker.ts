import { createServer } from "node:http";
import { assertProductionRuntime } from "@/server/env";
import { missingStorageEnv } from "@/server/storage/config";
import { loadLocalEnv } from "@/server/env-file";
import { getPool } from "@/server/db/pool";
import { log } from "@/server/log";
import { workerLoop } from "@/server/jobs/handlers";

async function main() {
  loadLocalEnv();
  assertProductionRuntime();
  log("info", "worker.storage", { missing: missingStorageEnv() });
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
    void getPool()
      .query("SELECT 1")
      .then(() => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ ok: true, database: "ok" }));
      })
      .catch(() => {
        response.writeHead(503, { "content-type": "application/json" });
        response.end(JSON.stringify({ ok: false, database: "down" }));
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
