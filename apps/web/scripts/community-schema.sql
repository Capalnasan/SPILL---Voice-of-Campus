BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS spill_user_handle ON "user" (lower(name));

CREATE TABLE IF NOT EXISTS spill_post (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  content text NOT NULL CHECK (char_length(btrim(content)) BETWEEN 1 AND 500),
  anonymous boolean NOT NULL DEFAULT true,
  content_note text CHECK (char_length(content_note) <= 100),
  poll_options text[] CHECK (cardinality(poll_options) BETWEEN 2 AND 4),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS spill_post_feed ON spill_post (created_at DESC, id DESC) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS spill_post_image (
  post_id uuid PRIMARY KEY REFERENCES spill_post(id) ON DELETE CASCADE,
  bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 786432)
);

CREATE TABLE IF NOT EXISTS spill_reply (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  author_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  parent_id uuid,
  content text NOT NULL CHECK (char_length(btrim(content)) BETWEEN 1 AND 280),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (post_id, id),
  FOREIGN KEY (post_id, parent_id) REFERENCES spill_reply(post_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS spill_reply_post ON spill_reply (post_id, created_at, id);

CREATE TABLE IF NOT EXISTS spill_post_reaction (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, post_id)
);

CREATE INDEX IF NOT EXISTS spill_reaction_post ON spill_post_reaction (post_id);

CREATE TABLE IF NOT EXISTS spill_bookmark (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, post_id)
);

CREATE TABLE IF NOT EXISTS spill_vote (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  option_index smallint NOT NULL CHECK (option_index BETWEEN 0 AND 3),
  PRIMARY KEY (user_id, post_id)
);

CREATE INDEX IF NOT EXISTS spill_vote_post ON spill_vote (post_id);

CREATE TABLE IF NOT EXISTS spill_report (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  reporter_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('Targeted harassment', 'Personal information', 'Spam', 'Other')),
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  reviewer_id text REFERENCES "user"(id) ON DELETE SET NULL,
  reviewed_at timestamptz
);

ALTER TABLE spill_report ALTER COLUMN post_id DROP NOT NULL;
ALTER TABLE spill_report ADD COLUMN IF NOT EXISTS reply_id uuid REFERENCES spill_reply(id) ON DELETE CASCADE;
ALTER TABLE spill_report ADD COLUMN IF NOT EXISTS account_id text REFERENCES "user"(id) ON DELETE CASCADE;
ALTER TABLE spill_post ADD COLUMN IF NOT EXISTS removed_by_report uuid;
ALTER TABLE spill_reply ADD COLUMN IF NOT EXISTS removed_by_report uuid;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'spill_report_target_check' AND conrelid = 'spill_report'::regclass) THEN
    ALTER TABLE spill_report ADD CONSTRAINT spill_report_target_check CHECK (
      (post_id IS NOT NULL AND account_id IS NULL) OR
      (post_id IS NULL AND reply_id IS NULL AND account_id IS NOT NULL)
    );
    ALTER TABLE spill_report ADD CONSTRAINT spill_report_reply_post_fk
      FOREIGN KEY (post_id, reply_id) REFERENCES spill_reply(post_id, id) ON DELETE CASCADE;
  END IF;
END $$;

DROP INDEX IF EXISTS spill_open_report;
CREATE UNIQUE INDEX IF NOT EXISTS spill_open_report_target
  ON spill_report (reporter_id, post_id, reply_id, account_id) NULLS NOT DISTINCT WHERE status = 'open';
CREATE INDEX IF NOT EXISTS spill_report_queue ON spill_report (created_at DESC) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS spill_account_status (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  suspended_by_report uuid,
  deleted_at timestamptz
);

CREATE TABLE IF NOT EXISTS spill_moderation_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  report_id uuid NOT NULL,
  moderator_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('remove', 'dismiss', 'suspend', 'restore')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS spill_moderation_event_report ON spill_moderation_event (report_id, id DESC);

CREATE TABLE IF NOT EXISTS spill_write_limit (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  action text NOT NULL,
  window_start timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (user_id, action)
);

CREATE TABLE IF NOT EXISTS spill_campus_issue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('Teaching quality', 'Exams and grading', 'Administration', 'Infrastructure', 'Safety', 'Communication')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  details text NOT NULL CHECK (char_length(btrim(details)) BETWEEN 1 AND 2000),
  sensitive boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'in_review', 'resolved', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS spill_campus_issue_reporter ON spill_campus_issue (reporter_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS spill_campus_issue_queue ON spill_campus_issue (updated_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS spill_campus_issue_update (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  issue_id uuid NOT NULL REFERENCES spill_campus_issue(id) ON DELETE CASCADE,
  moderator_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('in_review', 'resolved', 'closed')),
  note text NOT NULL CHECK (char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS spill_campus_issue_updates ON spill_campus_issue_update (issue_id, id DESC);

CREATE TABLE IF NOT EXISTS spill_preference (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  anonymous_by_default boolean NOT NULL DEFAULT true,
  display_name text CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 40),
  bio text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 160)
);
ALTER TABLE spill_preference ADD COLUMN IF NOT EXISTS reaction_notifications boolean NOT NULL DEFAULT true;
ALTER TABLE spill_preference ADD COLUMN IF NOT EXISTS reply_notifications boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS spill_muted_word (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  word text NOT NULL CHECK (char_length(word) BETWEEN 1 AND 60),
  PRIMARY KEY (user_id, word)
);

CREATE TABLE IF NOT EXISTS spill_account_filter (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  handle text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('muted', 'blocked')),
  PRIMARY KEY (user_id, handle, kind)
);

CREATE TABLE IF NOT EXISTS spill_follow (
  follower_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  author_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  PRIMARY KEY (follower_id, author_id),
  CHECK (follower_id <> author_id)
);

CREATE TABLE IF NOT EXISTS spill_hidden_post (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, post_id)
);

CREATE TABLE IF NOT EXISTS spill_reply_reaction (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  reply_id uuid NOT NULL REFERENCES spill_reply(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, reply_id)
);

CREATE INDEX IF NOT EXISTS spill_reply_reaction_reply ON spill_reply_reaction (reply_id);

CREATE TABLE IF NOT EXISTS spill_notification (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  actor_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  reply_id uuid REFERENCES spill_reply(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('reply', 'like')),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  UNIQUE NULLS NOT DISTINCT (user_id, actor_id, post_id, reply_id, kind)
);

CREATE INDEX IF NOT EXISTS spill_notification_user ON spill_notification (user_id, created_at DESC, id DESC);

ALTER TABLE spill_post ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'community'
  CHECK (category IN ('teaching_quality', 'exams_and_grading', 'administration', 'infrastructure', 'safety', 'communication', 'community'));
CREATE INDEX IF NOT EXISTS spill_post_category ON spill_post (category, created_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS spill_identity_reveal_request (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES spill_report(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  requested_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 10 AND 500),
  certificate_ref text CHECK (certificate_ref IS NULL OR char_length(certificate_ref) <= 120),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

ALTER TABLE spill_identity_reveal_request
  ADD COLUMN IF NOT EXISTS certificate_ref text CHECK (certificate_ref IS NULL OR char_length(certificate_ref) <= 120);

ALTER TABLE spill_identity_reveal_request DROP CONSTRAINT IF EXISTS spill_identity_reveal_request_report_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS spill_identity_reveal_active_report
  ON spill_identity_reveal_request (report_id)
  WHERE status IN ('pending', 'approved');

CREATE TABLE IF NOT EXISTS spill_sealed_identity (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  original_handle text NOT NULL,
  original_email text NOT NULL,
  sealed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spill_identity_reveal_approval (
  request_id uuid NOT NULL REFERENCES spill_identity_reveal_request(id) ON DELETE CASCADE,
  approver_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  decision text NOT NULL CHECK (decision IN ('approve', 'reject')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, approver_id)
);

CREATE TABLE IF NOT EXISTS spill_identity_reveal_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES spill_identity_reveal_request(id) ON DELETE CASCADE,
  actor_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  event text NOT NULL CHECK (event IN ('requested', 'approved', 'rejected', 'revealed', 'viewed')),
  detail text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS spill_identity_reveal_audit_request ON spill_identity_reveal_audit (request_id, id DESC);

DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
  WHERE conrelid = 'spill_identity_reveal_audit'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%event%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE spill_identity_reveal_audit DROP CONSTRAINT %I', c);
  END IF;
  ALTER TABLE spill_identity_reveal_audit
    ADD CONSTRAINT spill_identity_reveal_audit_event_check
    CHECK (event IN ('requested', 'approved', 'rejected', 'revealed', 'viewed'));
END $$;

ALTER TABLE spill_moderation_event
  ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300);

DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'spill_moderation_event'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%action%'
  LOOP
    EXECUTE format('ALTER TABLE spill_moderation_event DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE spill_moderation_event
    ADD CONSTRAINT spill_moderation_event_action_check
    CHECK (action IN ('remove', 'dismiss', 'suspend', 'restore', 'warn'));
END $$;

ALTER TABLE spill_notification ALTER COLUMN post_id DROP NOT NULL;
ALTER TABLE spill_notification ADD COLUMN IF NOT EXISTS message text NOT NULL DEFAULT '' CHECK (char_length(message) <= 300);
ALTER TABLE spill_notification ADD COLUMN IF NOT EXISTS href text;

DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'spill_notification'::regclass AND contype = 'u'
  LOOP
    EXECUTE format('ALTER TABLE spill_notification DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS spill_notification_social_unique
  ON spill_notification (user_id, actor_id, post_id, reply_id, kind)
  NULLS NOT DISTINCT
  WHERE kind IN ('reply', 'like');

DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'spill_notification'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%kind%'
  LOOP
    EXECUTE format('ALTER TABLE spill_notification DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE spill_notification
    ADD CONSTRAINT spill_notification_kind_check
    CHECK (kind IN ('reply', 'like', 'safety'));
END $$;

COMMIT;
