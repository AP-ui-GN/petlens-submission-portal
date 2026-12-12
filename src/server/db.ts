import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const schema = `
CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  organization TEXT NOT NULL,
  field_of_research TEXT NOT NULL,
  research_details TEXT NOT NULL,
  notes TEXT NOT NULL,
  consent_accepted_at TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reserved_bytes INTEGER NOT NULL DEFAULT 0,
  stored_bytes INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  relative_path TEXT NOT NULL,
  category TEXT NOT NULL,
  size INTEGER NOT NULL,
  mime_type TEXT NOT NULL,
  storage_status TEXT NOT NULL,
  drive_file_id TEXT,
  drive_session_url TEXT,
  uploaded_bytes INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  upload_date TEXT,
  expires_at TEXT NOT NULL,
  temp_path TEXT
);
CREATE TABLE IF NOT EXISTS sync_jobs (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  last_error TEXT,
  last_attempt TEXT,
  completed_at TEXT
);
`;

let singleton: DatabaseSync | null = null;

export function openDatabase(file = process.env.PETLENS_DB_PATH || path.join(process.cwd(), "data", "petlens.sqlite")) {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(schema);
  return db;
}

export function getDatabase() {
  if (!singleton) singleton = openDatabase();
  return singleton;
}

export function setDatabaseForTests(db: DatabaseSync | null) {
  singleton = db;
}
