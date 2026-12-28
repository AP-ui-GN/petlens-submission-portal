import { writeFile } from "node:fs/promises";
import { productionPublicUrlProblem } from "../src/server/env";

async function main() {
  const problem = productionPublicUrlProblem(process.env.PETLENS_PUBLIC_URL);
  if (problem) {
    throw new Error("Set PETLENS_PUBLIC_URL to the approved HTTPS origin before writing a production CORS file.");
  }
  const origin = process.env.PETLENS_PUBLIC_URL!.trim().replace(/\/$/, "");
  const policy = [
    {
      AllowedOrigins: [origin],
      AllowedMethods: ["GET", "PUT", "HEAD"],
      AllowedHeaders: ["Content-Type", "Content-Length", "Range"],
      ExposeHeaders: ["ETag", "Content-Length", "Content-Type", "Content-Range", "Accept-Ranges"],
      MaxAgeSeconds: 3600,
    },
  ];
  const output = process.argv[2] ?? "/tmp/petlens-r2-cors.json";
  await writeFile(output, `${JSON.stringify(policy, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: true, origin, output })}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : "CORS file was not written."}\n`);
  process.exit(1);
});
