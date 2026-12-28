import { migrate } from "../../src/server/db/migrate";
import { getMigratePool, getPool } from "../../src/server/db/pool";
import { createResearchSubmission } from "../../src/server/services/submissions";

let ready = false;

export async function resetDatabase() {
  if (!process.env.DATABASE_MIGRATE_URL) {
    process.env.DATABASE_MIGRATE_URL = "postgres://postgres:postgres@127.0.0.1:5432/petlens_test";
  }
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = "postgres://petlens_app:petlens_app@127.0.0.1:5432/petlens_test";
  }
  if (!ready) {
    await migrate();
    ready = true;
  }
  await getMigratePool().query(`
    TRUNCATE TABLE
      access_grants, dataset_exports, api_tokens, review_decisions, admin_mfa_challenges, admin_mfa_recovery_codes, admin_sessions, admin_users,
      jobs, storage_daily_usage, sheet_sync_state, video_technical_metadata,
      video_ai_frames, video_ai_analyses, video_classification_reviews, video_classification_history,
      dataset_shares, download_events, password_reset_tokens, portal_sessions, organization_memberships, portal_accounts,
      owner_submission_details, upload_parts, storage_import_records, institutional_connections, bulk_downloads,
      documents, videos, archives, dog_match_candidates, dog_entries, dogs,
      upload_chunks, upload_sessions, storage_objects, storage_containers, consent_records,
      submissions, organizations, researchers, audit_events, id_counters
    RESTART IDENTITY CASCADE
  `);
  await getMigratePool().query("DELETE FROM usage_permission_types WHERE code !~* '^(placeholder|example)'");
}

export async function consentProof() {
  const consent = await getPool().query<{ id: string; body_sha256: string }>(
    "SELECT id, encode(body_sha256, 'hex') AS body_sha256 FROM consent_versions WHERE version_label = 'placeholder-not-for-production'",
  );
  return {
    consentVersionId: Number(consent.rows[0]?.id),
    consentBodySha256: consent.rows[0]?.body_sha256 ?? "",
    consentAccepted: true as const,
  };
}

export async function sampleSubmission(suffix = "1") {
  return createResearchSubmission({
    fullName: "Ruth Chen",
    email: `r.chen.${suffix}@northbank.edu`,
    organizationName: "Northbank",
    fieldOfResearch: "Gait",
    researchDetails: "Side-view trot trials.",
    notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
    idempotencyKey: crypto.randomUUID(),
    ...(await consentProof()),
  });
}
