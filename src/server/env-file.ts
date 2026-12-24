import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** Load `.env.local` without overriding variables already set in the process. Values are never logged. */
export function loadLocalEnv(file = path.join(process.cwd(), ".env.local")) {
  if (!existsSync(file)) return { loaded: false as const };
  const text = readFileSync(file, "utf8");
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const stripped = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eq = stripped.indexOf("=");
    if (eq <= 0) continue;
    const key = stripped.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (process.env[key] !== undefined) continue;
    let value = stripped.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!value) continue;
    process.env[key] = value;
  }
  return { loaded: true as const };
}
