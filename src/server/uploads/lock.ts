import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";

const locks = new Map<string, Promise<void>>();

/** Serializes work for one submission in this process, and across processes via an exclusive directory. */
export async function withSubmissionLock<T>(submissionId: string, work: () => Promise<T>): Promise<T> {
  const safe = submissionId.replace(/[^A-Za-z0-9-]/g, "");
  if (!safe) throw new Error("The submission id is missing.");
  const previous = locks.get(safe) ?? Promise.resolve();
  let release: () => void = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const gate = previous.then(() => current);
  locks.set(safe, gate);
  await previous;
  const directory = path.join(tmpdir(), "petlens-locks");
  const lockDir = path.join(directory, safe);
  await mkdir(directory, { recursive: true });
  const started = Date.now();
  while (true) {
    try {
      await mkdir(lockDir);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (Date.now() - started > 15000) throw new Error("The submission is busy. Try again.");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  try {
    return await work();
  } finally {
    await rm(lockDir, { recursive: true, force: true });
    release();
    if (locks.get(safe) === gate) locks.delete(safe);
  }
}
