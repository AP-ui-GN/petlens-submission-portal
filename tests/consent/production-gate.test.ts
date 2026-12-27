import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { POST } from "../../src/app/api/submissions/route";
import { getMigratePool, getPool } from "../../src/server/db/pool";
import { CONSENT_EXAMPLE_HEADER, consentInstallProblem, insertConsentVersion } from "../../src/server/services/consent-install";
import { effectivePermission } from "../../src/server/services/identity";
import { insertPermissionType, permissionInstallProblem, setVideoUsagePermission } from "../../src/server/services/permissions";
import { createResearchSubmission } from "../../src/server/services/submissions";
import { reserveUpload } from "../../src/server/uploads/sessions";
import { consentProof, resetDatabase } from "../helpers/db";

const notes = "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.";
const approvedBody = "Automated test consent text. This sentence is not approved PetLens legal wording and exists only to prove the insert path.";

describe("consent and permission gate", () => {
  it("rejects placeholder, empty, and example consent before touching a new version", () => {
    assert.match(consentInstallProblem("placeholder-approved", approvedBody) ?? "", /placeholder/);
    assert.match(consentInstallProblem("2026-approved", "short") ?? "", /too short/);
    assert.match(consentInstallProblem("2026-approved", `${CONSENT_EXAMPLE_HEADER}\n${approvedBody}`) ?? "", /example/);
    assert.equal(consentInstallProblem("2026-approved", approvedBody), null);
    assert.match(permissionInstallProblem({ example: true, code: "suite-review", label: "Review", description: "A long enough description.", disposition: "limited" }) ?? "", /example/);
    assert.match(permissionInstallProblem({ code: "Bad Code", label: "Review", description: "A long enough description.", disposition: "granted" }) ?? "", /code/);
    assert.match(permissionInstallProblem({ code: "suite-review", label: "Review", description: "A long enough description.", disposition: "unspecified" }) ?? "", /disposition/);
  });

  it("keeps the production gate closed until consent and a permission catalog exist", async () => {
    await resetDatabase();
    await getMigratePool().query("UPDATE consent_versions SET retired_at = now() WHERE version_label LIKE 'test-suite-%' AND retired_at IS NULL");
    await getMigratePool().query("DELETE FROM usage_permission_types WHERE code IN ('suite-limited', 'suite-denied')");
    const previous = process.env.PETLENS_ENV;
    const proof = await consentProof();
    const record = {
      fullName: "Ruth Chen",
      email: "ruth.gate@northbank.edu",
      organizationName: "Northbank",
      fieldOfResearch: "Gait",
      researchDetails: "Side-view trot trials.",
      notes,
    };
    try {
      delete process.env.PETLENS_ENV;
      const dev = await createResearchSubmission({ ...record, idempotencyKey: crypto.randomUUID(), ...proof });
      const original = await getPool().query<{ consent_version_id: string }>(
        `SELECT c.consent_version_id::text
         FROM consent_records c JOIN submissions s ON s.id = c.submission_id
         WHERE s.public_id = $1`,
        [dev.submissionId],
      );
      process.env.PETLENS_ENV = "production";
      await assert.rejects(
        () => createResearchSubmission({ ...record, email: "prod.blocked@northbank.edu", idempotencyKey: crypto.randomUUID(), ...proof }),
        /not been approved for production/,
      );
      const blocked = await postCreate(record, proof);
      assert.equal(blocked.status, 400);
      const blockedBody = (await blocked.json()) as { message?: string };
      assert.match(blockedBody.message ?? "", /not been approved for production/);
      assert.doesNotMatch(blockedBody.message ?? "", /not connected/);

      const inserted = await insertConsentVersion(`test-suite-${crypto.randomUUID()}`, `${approvedBody} ${crypto.randomUUID()}`);
      assert.match(inserted.id, /^\d+$/);
      const still = await getPool().query<{ consent_version_id: string }>(
        `SELECT c.consent_version_id::text
         FROM consent_records c JOIN submissions s ON s.id = c.submission_id
         WHERE s.public_id = $1`,
        [dev.submissionId],
      );
      assert.equal(still.rows[0]?.consent_version_id, original.rows[0]?.consent_version_id);
      await assert.rejects(
        () => insertConsentVersion(inserted.label, `${approvedBody} ${crypto.randomUUID()}`),
        /already exists/,
      );
      const approvedProof = { consentVersionId: Number(inserted.id), consentBodySha256: inserted.sha256, consentAccepted: true as const };
      await assert.rejects(
        () => createResearchSubmission({ ...record, email: "prod.permission@northbank.edu", idempotencyKey: crypto.randomUUID(), ...approvedProof }),
        /Usage permissions have not been configured/,
      );

      const permission = await insertPermissionType({
        code: "suite-limited",
        label: "Suite limited",
        description: "Disposable test permission. Not an official PetLens code.",
        disposition: "limited",
      });
      assert.equal(permission.allowsDatasetAccess, false);
      await insertPermissionType({
        code: "suite-denied",
        label: "Suite denied",
        description: "Disposable denied test permission. Not an official PetLens code.",
        disposition: "denied",
      });
      const opened = await createResearchSubmission({
        ...record,
        email: "prod.opened@northbank.edu",
        idempotencyKey: crypto.randomUUID(),
        ...approvedProof,
      });
      assert.match(opened.submissionId, /^PL-/);
      const google = {
        id: process.env.GOOGLE_OAUTH_CLIENT_ID,
        secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
        token: process.env.GOOGLE_OAUTH_REFRESH_TOKEN,
        sheet: process.env.GOOGLE_SHEET_ID,
      };
      process.env.GOOGLE_OAUTH_CLIENT_ID = "";
      process.env.GOOGLE_OAUTH_CLIENT_SECRET = "";
      process.env.GOOGLE_OAUTH_REFRESH_TOKEN = "";
      process.env.GOOGLE_SHEET_ID = "";
      const ready = await postCreate({ ...record, email: "prod.api@northbank.edu" }, approvedProof);
      process.env.GOOGLE_OAUTH_CLIENT_ID = google.id;
      process.env.GOOGLE_OAUTH_CLIENT_SECRET = google.secret;
      process.env.GOOGLE_OAUTH_REFRESH_TOKEN = google.token;
      process.env.GOOGLE_SHEET_ID = google.sheet;
      assert.equal(ready.status, 503);
      delete process.env.PETLENS_ENV;

      const session = await reserveUpload({
        submissionId: opened.submissionId,
        clientFileKey: crypto.randomUUID(),
        name: "clip.mp4",
        relativePath: "clip.mp4",
        category: "video",
        size: 4,
        mimeType: "video/mp4",
        maxSubmissionBytes: 1000,
      });
      const video = await getPool().query<{ id: string }>(
        "SELECT v.id::text FROM videos v JOIN upload_sessions u ON u.storage_object_id = v.storage_object_id WHERE u.id = $1",
        [session.id],
      );
      const videoId = Number(video.rows[0]?.id);
      const beforeConsent = await getPool().query("SELECT body_sha256 FROM consent_records WHERE submission_id = (SELECT id FROM submissions WHERE public_id = $1)", [opened.submissionId]);
      await assert.rejects(() => setVideoUsagePermission(videoId, "not-a-code", "tester"), /not configured/);
      const limited = await setVideoUsagePermission(videoId, "suite-limited", "tester");
      const denied = await setVideoUsagePermission(videoId, "suite-denied", "tester");
      assert.equal(limited.disposition, "limited");
      assert.equal(denied.disposition, "denied");
      assert.equal(limited.allowsDatasetAccess, false);
      assert.equal(denied.allowsDatasetAccess, false);
      const unset = await effectivePermission(videoId + 999999);
      assert.equal(unset.allowsDatasetAccess, false);
      const history = await getPool().query<{ before: { code?: string } }>(
        "SELECT before FROM audit_events WHERE action = 'video.permission' AND entity_id = $1 ORDER BY id",
        [String(videoId)],
      );
      assert.equal(history.rows[1]?.before?.code, "suite-limited");
      const afterConsent = await getPool().query("SELECT body_sha256 FROM consent_records WHERE submission_id = (SELECT id FROM submissions WHERE public_id = $1)", [opened.submissionId]);
      assert.equal(afterConsent.rows[0]?.body_sha256?.toString("hex"), beforeConsent.rows[0]?.body_sha256?.toString("hex"));
    } finally {
      if (previous === undefined) delete process.env.PETLENS_ENV;
      else process.env.PETLENS_ENV = previous;
      const migrate = getMigratePool();
      await migrate.query("UPDATE consent_versions SET retired_at = now() WHERE version_label LIKE 'test-suite-%' AND retired_at IS NULL");
      await migrate.query(
        `UPDATE videos SET usage_permission_code = NULL, usage_permission_status = 'not_provided'
         WHERE usage_permission_code IN ('suite-limited', 'suite-denied')`,
      );
      await migrate.query("DELETE FROM usage_permission_types WHERE code IN ('suite-limited', 'suite-denied')");
    }
  });

  it("runs the insertion script against the disposable database and rejects the example file", async () => {
    await resetDatabase();
    const directory = await mkdtemp(path.join(tmpdir(), "petlens-consent-"));
    const file = path.join(directory, "approved.txt");
    const scriptBody = `${approvedBody} Script run ${crypto.randomUUID()}.`;
    await writeFile(file, scriptBody);
    const example = path.join(directory, "example.txt");
    await writeFile(example, `${CONSENT_EXAMPLE_HEADER}\n${approvedBody}`);
    try {
      const label = `test-suite-script-${crypto.randomUUID()}`;
      const rejected = runScript("scripts/insert-consent.ts", { CONSENT_FILE: example, CONSENT_LABEL: label });
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /example/);
      const inserted = runScript("scripts/insert-consent.ts", { CONSENT_FILE: file, CONSENT_LABEL: label });
      assert.equal(inserted.status, 0, inserted.stderr);
      const body = JSON.parse(inserted.stdout) as { id: string; label: string };
      assert.equal(body.label, label);
      assert.match(body.id, /^\d+$/);
      const again = runScript("scripts/insert-consent.ts", { CONSENT_FILE: file, CONSENT_LABEL: label });
      assert.notEqual(again.status, 0);
      assert.match(again.stderr, /already exists/);
      assert.doesNotMatch(`${inserted.stdout}${inserted.stderr}`, /postgres:\/\//);
    } finally {
      await rm(directory, { recursive: true, force: true });
      await getMigratePool().query("UPDATE consent_versions SET retired_at = now() WHERE version_label LIKE 'test-suite-script-%' AND retired_at IS NULL");
    }
  });
});

function postCreate(
  record: { fullName: string; email: string; organizationName: string; fieldOfResearch: string; researchDetails: string; notes: string },
  proof: { consentVersionId: number; consentBodySha256: string; consentAccepted: true },
) {
  return POST(new Request("http://localhost/api/submissions", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost" },
    body: JSON.stringify({ intent: "create", record, idempotencyKey: crypto.randomUUID(), ...proof }),
  }));
}

function runScript(script: string, values: Record<string, string>) {
  return spawnSync(process.execPath, ["--import", "tsx", script], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: { ...process.env, ...values },
  });
}
