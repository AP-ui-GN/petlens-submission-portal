import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { recoverStuckJobs, requeueFailedJob } from "../../src/server/jobs/queue";
import { resetDatabase } from "../helpers/db";

describe("worker recovery", () => {
  it("returns a stuck running job to the queue and lets an operator retry a failed job", async () => {
    await resetDatabase();
    const stuck = await getPool().query<{ id: string }>(
      `INSERT INTO jobs (kind, payload, status, locked_at) VALUES ('sheets.sync', '{}', 'running', now() - interval '1 hour') RETURNING id`,
    );
    const failed = await getPool().query<{ id: string }>(
      `INSERT INTO jobs (kind, payload, status, attempts, max_attempts) VALUES ('sheets.sync', '{}', 'failed', 8, 8) RETURNING id`,
    );
    await recoverStuckJobs();
    const stuckStatus = await getPool().query("SELECT status FROM jobs WHERE id = $1", [stuck.rows[0]?.id]);
    assert.equal(stuckStatus.rows[0]?.status, "queued");
    assert.equal(await requeueFailedJob(Number(failed.rows[0]?.id)), true);
    const failedStatus = await getPool().query("SELECT status FROM jobs WHERE id = $1", [failed.rows[0]?.id]);
    assert.equal(failedStatus.rows[0]?.status, "queued");
  });
});
