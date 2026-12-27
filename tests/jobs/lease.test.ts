import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { claimJobs, finishJob, recoverStuckJobs, renewJobLease } from "../../src/server/jobs/queue";
import { resetDatabase } from "../helpers/db";

describe("job leases", () => {
  it("completes and fails only the owning lease", async () => {
    await resetDatabase();
    await getPool().query("INSERT INTO jobs (kind, payload) VALUES ('upload.expire', '{}')");
    const claimed = await claimJobs(1, "worker-a");
    assert.equal(claimed.length, 1);
    assert.equal(await finishJob(claimed[0]?.id ?? 0, "worker-b"), false);
    const still = await getPool().query<{ status: string }>("SELECT status FROM jobs WHERE id = $1", [claimed[0]?.id]);
    assert.equal(still.rows[0]?.status, "running");
    assert.equal(await finishJob(claimed[0]?.id ?? 0, "worker-a"), true);
    const done = await getPool().query<{ status: string }>("SELECT status FROM jobs WHERE id = $1", [claimed[0]?.id]);
    assert.equal(done.rows[0]?.status, "succeeded");

    await getPool().query("INSERT INTO jobs (kind, payload, max_attempts) VALUES ('upload.expire', '{}', 1)");
    const failing = await claimJobs(1, "worker-a");
    assert.equal(await finishJob(failing[0]?.id ?? 0, "worker-a", "probe failed"), true);
    const failed = await getPool().query<{ status: string; last_error: string }>("SELECT status, last_error FROM jobs WHERE id = $1", [failing[0]?.id]);
    assert.equal(failed.rows[0]?.status, "failed");
    assert.equal(failed.rows[0]?.last_error, "probe failed");
  });

  it("renews a live lease and reclaims only an expired lease", async () => {
    await resetDatabase();
    await getPool().query("INSERT INTO jobs (kind, payload) VALUES ('sheets.sync', '{}')");
    const claimed = await claimJobs(1, "worker-a");
    await getPool().query("UPDATE jobs SET locked_at = now() - interval '1 hour' WHERE id = $1", [claimed[0]?.id]);
    assert.equal(await renewJobLease(claimed[0]?.id ?? 0, "worker-a"), true);
    await recoverStuckJobs();
    const live = await getPool().query<{ status: string; lease_owner: string }>("SELECT status, lease_owner FROM jobs WHERE id = $1", [claimed[0]?.id]);
    assert.equal(live.rows[0]?.status, "running");
    assert.equal(live.rows[0]?.lease_owner, "worker-a");

    await getPool().query("UPDATE jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1", [claimed[0]?.id]);
    await recoverStuckJobs();
    const expired = await getPool().query<{ status: string }>("SELECT status FROM jobs WHERE id = $1", [claimed[0]?.id]);
    assert.equal(expired.rows[0]?.status, "queued");
    const reclaimed = await claimJobs(1, "worker-b");
    assert.equal(reclaimed[0]?.leaseOwner, "worker-b");
    assert.equal(await finishJob(claimed[0]?.id ?? 0, "worker-a"), false);
    const owned = await getPool().query<{ status: string; lease_owner: string }>("SELECT status, lease_owner FROM jobs WHERE id = $1", [claimed[0]?.id]);
    assert.equal(owned.rows[0]?.status, "running");
    assert.equal(owned.rows[0]?.lease_owner, "worker-b");
  });

  it("claims archive extraction and sheet sync before a backlog of probes", async () => {
    await resetDatabase();
    await getPool().query("INSERT INTO jobs (kind, payload) VALUES ('video.probe', '{}'), ('video.analyze', '{}'), ('archive.extract', '{}')");
    const first = await claimJobs(1, "worker-a");
    const second = await claimJobs(1, "worker-b");
    assert.equal(first[0]?.kind, "archive.extract");
    assert.equal(second[0]?.kind, "video.probe");
  });

  it("lets only one worker claim the same queued job", async () => {
    await resetDatabase();
    await getPool().query("INSERT INTO jobs (kind, payload) VALUES ('sheets.sync', '{}')");
    const [first, second] = await Promise.all([claimJobs(1, "worker-a"), claimJobs(1, "worker-b")]);
    assert.equal(first.length + second.length, 1);
  });
});
