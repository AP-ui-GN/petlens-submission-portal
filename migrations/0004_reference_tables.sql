CREATE TABLE IF NOT EXISTS surface_types (
  code text PRIMARY KEY,
  label text NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS camera_angles (
  code text PRIMARY KEY,
  label text NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS gait_types (
  code text PRIMARY KEY,
  label text NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS document_categories (
  code text PRIMARY KEY,
  label text NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0
);

-- Example rows only. PetLens must replace these with the approved lists (decision D11).
INSERT INTO surface_types (code, label, sort_order) VALUES
  ('treadmill', 'Treadmill', 1),
  ('grass', 'Grass', 2)
ON CONFLICT (code) DO NOTHING;
INSERT INTO camera_angles (code, label, sort_order) VALUES
  ('side', 'Side', 1),
  ('front', 'Front', 2)
ON CONFLICT (code) DO NOTHING;
INSERT INTO gait_types (code, label, sort_order) VALUES
  ('walk', 'Walk', 1),
  ('trot', 'Trot', 2)
ON CONFLICT (code) DO NOTHING;
INSERT INTO document_categories (code, label, sort_order) VALUES
  ('protocol', 'Protocol', 1),
  ('paper', 'Paper', 2)
ON CONFLICT (code) DO NOTHING;
