import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { resetDatabase } from "../helpers/db";

describe("spreadsheet sync removed", () => {
  it("does not keep a runtime spreadsheet queue", async () => {
    await resetDatabase();
    const jobs = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM jobs WHERE kind = 'sheets.sync'");
    assert.equal(jobs.rows[0]?.count, 0);
  });
});
