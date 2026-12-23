-- Institutional gait-research fields. Unknown stays a status, not a guessed catalog code.
-- Existing camera code `side` is kept so historical recordings remain valid.

INSERT INTO camera_angles (code, label, sort_order) VALUES
  ('rear', 'Rear', 3),
  ('left_side', 'Left side', 4),
  ('right_side', 'Right side', 5),
  ('lateral', 'Lateral', 6),
  ('other', 'Other', 7)
ON CONFLICT (code) DO NOTHING;

INSERT INTO gait_types (code, label, sort_order) VALUES
  ('run', 'Run', 3),
  ('other', 'Other', 4)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS movement_directions (
  code text PRIMARY KEY,
  label text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS camera_positions (
  code text PRIMARY KEY,
  label text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS video_qualities (
  code text PRIMARY KEY,
  label text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS lighting_conditions (
  code text PRIMARY KEY,
  label text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0
);

INSERT INTO movement_directions (code, label, sort_order) VALUES
  ('toward_camera', 'Toward camera', 1),
  ('away_from_camera', 'Away from camera', 2),
  ('left_to_right', 'Left to right', 3),
  ('right_to_left', 'Right to left', 4),
  ('other', 'Other', 5)
ON CONFLICT (code) DO NOTHING;
INSERT INTO camera_positions (code, label, sort_order) VALUES
  ('ground_level', 'Ground level', 1),
  ('elevated', 'Elevated', 2),
  ('handheld', 'Handheld', 3),
  ('other', 'Other', 4)
ON CONFLICT (code) DO NOTHING;
INSERT INTO video_qualities (code, label, sort_order) VALUES
  ('usable', 'Usable', 1),
  ('limited', 'Limited', 2),
  ('unusable', 'Unusable', 3)
ON CONFLICT (code) DO NOTHING;
INSERT INTO lighting_conditions (code, label, sort_order) VALUES
  ('adequate', 'Adequate', 1),
  ('low', 'Low', 2),
  ('mixed', 'Mixed', 3),
  ('backlit', 'Backlit', 4),
  ('other', 'Other', 5)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE videos
  ADD COLUMN IF NOT EXISTS movement_direction_code text REFERENCES movement_directions (code),
  ADD COLUMN IF NOT EXISTS movement_direction_status field_status NOT NULL DEFAULT 'not_provided',
  ADD COLUMN IF NOT EXISTS visible_limbs text,
  ADD COLUMN IF NOT EXISTS visible_limbs_status field_status NOT NULL DEFAULT 'not_provided',
  ADD COLUMN IF NOT EXISTS whole_dog_visible boolean,
  ADD COLUMN IF NOT EXISTS whole_dog_visible_status field_status NOT NULL DEFAULT 'not_provided',
  ADD COLUMN IF NOT EXISTS camera_position_code text REFERENCES camera_positions (code),
  ADD COLUMN IF NOT EXISTS camera_position_status field_status NOT NULL DEFAULT 'not_provided',
  ADD COLUMN IF NOT EXISTS video_quality_code text REFERENCES video_qualities (code),
  ADD COLUMN IF NOT EXISTS video_quality_status field_status NOT NULL DEFAULT 'not_provided',
  ADD COLUMN IF NOT EXISTS lighting_code text REFERENCES lighting_conditions (code),
  ADD COLUMN IF NOT EXISTS lighting_status field_status NOT NULL DEFAULT 'not_provided',
  ADD COLUMN IF NOT EXISTS recording_device text,
  ADD COLUMN IF NOT EXISTS recording_device_status field_status NOT NULL DEFAULT 'not_provided';

ALTER TABLE videos DROP CONSTRAINT IF EXISTS videos_movement_direction_provided;
ALTER TABLE videos ADD CONSTRAINT videos_movement_direction_provided
  CHECK ((movement_direction_status = 'provided') = (movement_direction_code IS NOT NULL));
ALTER TABLE videos DROP CONSTRAINT IF EXISTS videos_visible_limbs_provided;
ALTER TABLE videos ADD CONSTRAINT videos_visible_limbs_provided
  CHECK ((visible_limbs_status = 'provided') = (visible_limbs IS NOT NULL));
ALTER TABLE videos DROP CONSTRAINT IF EXISTS videos_whole_dog_visible_provided;
ALTER TABLE videos ADD CONSTRAINT videos_whole_dog_visible_provided
  CHECK ((whole_dog_visible_status = 'provided') = (whole_dog_visible IS NOT NULL));
ALTER TABLE videos DROP CONSTRAINT IF EXISTS videos_camera_position_provided;
ALTER TABLE videos ADD CONSTRAINT videos_camera_position_provided
  CHECK ((camera_position_status = 'provided') = (camera_position_code IS NOT NULL));
ALTER TABLE videos DROP CONSTRAINT IF EXISTS videos_video_quality_provided;
ALTER TABLE videos ADD CONSTRAINT videos_video_quality_provided
  CHECK ((video_quality_status = 'provided') = (video_quality_code IS NOT NULL));
ALTER TABLE videos DROP CONSTRAINT IF EXISTS videos_lighting_provided;
ALTER TABLE videos ADD CONSTRAINT videos_lighting_provided
  CHECK ((lighting_status = 'provided') = (lighting_code IS NOT NULL));
ALTER TABLE videos DROP CONSTRAINT IF EXISTS videos_recording_device_provided;
ALTER TABLE videos ADD CONSTRAINT videos_recording_device_provided
  CHECK ((recording_device_status = 'provided') = (recording_device IS NOT NULL));

CREATE TABLE IF NOT EXISTS submission_contributors (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint NOT NULL REFERENCES submissions (id),
  full_name text NOT NULL,
  email citext,
  role text NOT NULL CHECK (role IN ('principal_investigator', 'contributor', 'research_assistant')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, full_name, role)
);

GRANT SELECT ON movement_directions, camera_positions, video_qualities, lighting_conditions TO petlens_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON submission_contributors TO petlens_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO petlens_app;
