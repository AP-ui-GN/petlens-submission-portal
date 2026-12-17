import { createServer } from "node:http";
import { missingGoogleEnv } from "@/server/env";
import { loadLocalEnv } from "@/server/env-file";
import { log } from "@/server/log";
import { workerLoop } from "@/server/jobs/handlers";

async function main() {
  loadLocalEnv();
  log("info", "worker.google", { missing: missingGoogleEnv() });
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
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
  });
  server.listen(port);
}

if (process.argv[1]?.endsWith("worker.ts")) {
  main().catch((error) => {
    log("error", "worker.crash", { error: error instanceof Error ? error.message : "worker failed" });
    process.exit(1);
  });
}
