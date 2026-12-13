import { workerOnce } from "@/server/jobs/handlers";

async function main() {
  const count = await workerOnce();
  console.log(`Processed ${count} job${count === 1 ? "" : "s"}.`);
}

if (process.argv[1]?.endsWith("worker.ts")) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
