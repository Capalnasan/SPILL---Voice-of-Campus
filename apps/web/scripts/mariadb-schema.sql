-- Better Auth tables for MariaDB 11.4. Keep these aligned with getMigrations().
CREATE TABLE IF NOT EXISTS `user` (
  id VARCHAR(36) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  emailVerified BOOLEAN NOT NULL,
  image TEXT,
  createdAt TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY spill_user_handle (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS `session` (
  id VARCHAR(36) PRIMARY KEY,
  expiresAt TIMESTAMP(3) NOT NULL,
  token VARCHAR(255) NOT NULL UNIQUE,
  createdAt TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt TIMESTAMP(3) NOT NULL,
  ipAddress TEXT,
  userAgent TEXT,
  userId VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  KEY session_userId_idx (userId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS `account` (
  id VARCHAR(36) PRIMARY KEY,
  accountId TEXT NOT NULL,
  providerId TEXT NOT NULL,
  userId VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  accessToken TEXT,
  refreshToken TEXT,
  idToken TEXT,
  accessTokenExpiresAt TIMESTAMP(3) NULL,
  refreshTokenExpiresAt TIMESTAMP(3) NULL,
  scope TEXT,
  password TEXT,
  createdAt TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt TIMESTAMP(3) NOT NULL,
  KEY account_userId_idx (userId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS verification (
  id VARCHAR(36) PRIMARY KEY,
  identifier VARCHAR(255) NOT NULL,
  value TEXT NOT NULL,
  expiresAt TIMESTAMP(3) NOT NULL,
  createdAt TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY verification_identifier_idx (identifier)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS `rateLimit` (
  id VARCHAR(36) PRIMARY KEY,
  `key` VARCHAR(255) NOT NULL UNIQUE,
  count INTEGER NOT NULL,
  lastRequest BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

-- SPILL application tables.

CREATE TABLE IF NOT EXISTS spill_post (
  id UUID PRIMARY KEY DEFAULT (LOWER(CONCAT(HEX(RANDOM_BYTES(4)), '-', HEX(RANDOM_BYTES(2)), '-4', SUBSTRING(HEX(RANDOM_BYTES(2)), 2), '-8', SUBSTRING(HEX(RANDOM_BYTES(2)), 2), '-', HEX(RANDOM_BYTES(6))))),
  author_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  content text NOT NULL CHECK (char_length(trim(content)) BETWEEN 1 AND 500),
  anonymous boolean NOT NULL DEFAULT true,
  content_note text CHECK (char_length(content_note) <= 100),
  poll_options JSON CHECK (JSON_LENGTH(poll_options) BETWEEN 2 AND 4),
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  deleted_at DATETIME(6),
  removed_by_report UUID,
  category VARCHAR(32) NOT NULL DEFAULT 'community'
    CHECK (category IN ('teaching_quality', 'exams_and_grading', 'administration', 'infrastructure', 'safety', 'communication', 'community')),
  KEY spill_post_feed (deleted_at, created_at DESC, id DESC),
  KEY spill_post_category (deleted_at, category, created_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_post_image (
  post_id UUID PRIMARY KEY REFERENCES spill_post(id) ON DELETE CASCADE,
  bytes MEDIUMBLOB NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 786432)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_reply (
  id UUID PRIMARY KEY DEFAULT (LOWER(CONCAT(HEX(RANDOM_BYTES(4)), '-', HEX(RANDOM_BYTES(2)), '-4', SUBSTRING(HEX(RANDOM_BYTES(2)), 2), '-8', SUBSTRING(HEX(RANDOM_BYTES(2)), 2), '-', HEX(RANDOM_BYTES(6))))),
  post_id UUID NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  author_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  parent_id UUID,
  content text NOT NULL CHECK (char_length(trim(content)) BETWEEN 1 AND 280),
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  deleted_at DATETIME(6),
  UNIQUE KEY spill_reply_post_id (post_id, id),
  FOREIGN KEY (post_id, parent_id) REFERENCES spill_reply(post_id, id) ON DELETE CASCADE,
  removed_by_report UUID,
  KEY spill_reply_post (post_id, created_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_post_reaction (
  user_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  post_id UUID NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, post_id),
  KEY spill_reaction_post (post_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_bookmark (
  user_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  post_id UUID NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, post_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_vote (
  user_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  post_id UUID NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  option_index smallint NOT NULL CHECK (option_index BETWEEN 0 AND 3),
  PRIMARY KEY (user_id, post_id),
  KEY spill_vote_post (post_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_report (
  id UUID PRIMARY KEY DEFAULT (LOWER(CONCAT(HEX(RANDOM_BYTES(4)), '-', HEX(RANDOM_BYTES(2)), '-4', SUBSTRING(HEX(RANDOM_BYTES(2)), 2), '-8', SUBSTRING(HEX(RANDOM_BYTES(2)), 2), '-', HEX(RANDOM_BYTES(6))))),
  post_id UUID REFERENCES spill_post(id) ON DELETE CASCADE,
  reporter_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('Targeted harassment', 'Personal information', 'Spam', 'Other')),
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  status VARCHAR(60) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  reviewer_id VARCHAR(36) REFERENCES `user`(id) ON DELETE SET NULL,
  reviewed_at DATETIME(6),
  reply_id UUID,
  account_id VARCHAR(36) REFERENCES `user`(id) ON DELETE CASCADE,
  open_target VARCHAR(80) AS (
    CASE WHEN status = 'open' THEN
      CASE WHEN account_id IS NOT NULL THEN CONCAT('account:', account_id)
        WHEN reply_id IS NOT NULL THEN CONCAT('reply:', reply_id)
        ELSE CONCAT('post:', post_id) END
    END
  ) PERSISTENT,
  CONSTRAINT spill_report_target_check CHECK (
    (post_id IS NOT NULL AND account_id IS NULL) OR
    (post_id IS NULL AND reply_id IS NULL AND account_id IS NOT NULL)
  ),
  CONSTRAINT spill_report_reply_post_fk
    FOREIGN KEY (post_id, reply_id) REFERENCES spill_reply(post_id, id) ON DELETE CASCADE,
  UNIQUE KEY spill_open_report_target (reporter_id, open_target),
  KEY spill_report_queue (status, created_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_account_status (
  user_id VARCHAR(36) PRIMARY KEY REFERENCES `user`(id) ON DELETE CASCADE,
  suspended_by_report UUID,
  deleted_at DATETIME(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_moderation_event (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  report_id UUID NOT NULL,
  moderator_id text NOT NULL,
  action VARCHAR(60) NOT NULL CHECK (action IN ('remove', 'dismiss', 'suspend', 'restore', 'warn')),
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  KEY spill_moderation_event_report (report_id, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_write_limit (
  user_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  action VARCHAR(60) NOT NULL,
  window_start DATETIME(6) NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (user_id, action)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_campus_issue (
  id UUID PRIMARY KEY DEFAULT (LOWER(CONCAT(HEX(RANDOM_BYTES(4)), '-', HEX(RANDOM_BYTES(2)), '-4', SUBSTRING(HEX(RANDOM_BYTES(2)), 2), '-8', SUBSTRING(HEX(RANDOM_BYTES(2)), 2), '-', HEX(RANDOM_BYTES(6))))),
  reporter_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  category VARCHAR(60) NOT NULL CHECK (category IN ('Teaching quality', 'Exams and grading', 'Administration', 'Infrastructure', 'Safety', 'Communication')),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  details text NOT NULL CHECK (char_length(trim(details)) BETWEEN 1 AND 2000),
  `sensitive` boolean NOT NULL DEFAULT false,
  status VARCHAR(60) NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'in_review', 'resolved', 'closed')),
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY spill_campus_issue_reporter (reporter_id, created_at DESC, id DESC),
  KEY spill_campus_issue_queue (updated_at DESC, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_campus_issue_update (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  issue_id UUID NOT NULL REFERENCES spill_campus_issue(id) ON DELETE CASCADE,
  moderator_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE RESTRICT,
  status VARCHAR(60) NOT NULL CHECK (status IN ('in_review', 'resolved', 'closed')),
  note text NOT NULL CHECK (char_length(note) <= 500),
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY spill_campus_issue_updates (issue_id, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_preference (
  user_id VARCHAR(36) PRIMARY KEY REFERENCES `user`(id) ON DELETE CASCADE,
  anonymous_by_default boolean NOT NULL DEFAULT true,
  display_name text CHECK (char_length(trim(display_name)) BETWEEN 1 AND 40),
  bio text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 160),
  reaction_notifications BOOLEAN NOT NULL DEFAULT true,
  reply_notifications BOOLEAN NOT NULL DEFAULT true
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_muted_word (
  user_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  word VARCHAR(60) NOT NULL CHECK (char_length(word) BETWEEN 1 AND 60),
  PRIMARY KEY (user_id, word)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_account_filter (
  user_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  handle VARCHAR(60) NOT NULL,
  kind VARCHAR(60) NOT NULL CHECK (kind IN ('muted', 'blocked')),
  PRIMARY KEY (user_id, handle, kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_follow (
  follower_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  author_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  PRIMARY KEY (follower_id, author_id),
  CHECK (follower_id <> author_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_hidden_post (
  user_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  post_id UUID NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, post_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_reply_reaction (
  user_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  reply_id UUID NOT NULL REFERENCES spill_reply(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, reply_id),
  KEY spill_reply_reaction_reply (reply_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_notification (
  id UUID PRIMARY KEY DEFAULT (LOWER(CONCAT(HEX(RANDOM_BYTES(4)), '-', HEX(RANDOM_BYTES(2)), '-4', SUBSTRING(HEX(RANDOM_BYTES(2)), 2), '-8', SUBSTRING(HEX(RANDOM_BYTES(2)), 2), '-', HEX(RANDOM_BYTES(6))))),
  user_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  actor_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE CASCADE,
  post_id UUID REFERENCES spill_post(id) ON DELETE CASCADE,
  reply_id UUID REFERENCES spill_reply(id) ON DELETE CASCADE,
  kind VARCHAR(60) NOT NULL CHECK (kind IN ('reply', 'like', 'safety')),
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  read_at DATETIME(6),
  message TEXT NOT NULL DEFAULT '' CHECK (char_length(message) <= 300),
  href TEXT,
  social_target VARCHAR(80) AS (
    CASE WHEN kind IN ('reply', 'like') THEN CONCAT(post_id, ':', COALESCE(CAST(reply_id AS CHAR), '')) END
  ) PERSISTENT,
  UNIQUE KEY spill_notification_social_unique (user_id, actor_id, kind, social_target),
  KEY spill_notification_user (user_id, created_at DESC, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_identity_reveal_request (
  id UUID PRIMARY KEY DEFAULT (LOWER(CONCAT(HEX(RANDOM_BYTES(4)), '-', HEX(RANDOM_BYTES(2)), '-4', SUBSTRING(HEX(RANDOM_BYTES(2)), 2), '-8', SUBSTRING(HEX(RANDOM_BYTES(2)), 2), '-', HEX(RANDOM_BYTES(6))))),
  report_id UUID NOT NULL REFERENCES spill_report(id) ON DELETE CASCADE,
  post_id UUID NOT NULL REFERENCES spill_post(id) ON DELETE CASCADE,
  requested_by VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (char_length(trim(reason)) BETWEEN 10 AND 500),
  certificate_ref text CHECK (certificate_ref IS NULL OR char_length(certificate_ref) <= 120),
  status VARCHAR(60) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  resolved_at DATETIME(6),
  active_report UUID AS (CASE WHEN status IN ('pending', 'approved') THEN report_id END) PERSISTENT,
  UNIQUE KEY spill_identity_reveal_active_report (active_report)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_sealed_identity (
  user_id VARCHAR(36) PRIMARY KEY REFERENCES `user`(id) ON DELETE CASCADE,
  original_handle text NOT NULL,
  original_email text NOT NULL,
  sealed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_identity_reveal_approval (
  request_id UUID NOT NULL REFERENCES spill_identity_reveal_request(id) ON DELETE CASCADE,
  approver_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE RESTRICT,
  decision VARCHAR(60) NOT NULL CHECK (decision IN ('approve', 'reject')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (request_id, approver_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS spill_identity_reveal_audit (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  request_id UUID NOT NULL REFERENCES spill_identity_reveal_request(id) ON DELETE CASCADE,
  actor_id VARCHAR(36) NOT NULL REFERENCES `user`(id) ON DELETE RESTRICT,
  event VARCHAR(60) NOT NULL CHECK (event IN ('requested', 'approved', 'rejected', 'revealed', 'viewed')),
  detail text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 500),
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY spill_identity_reveal_audit_request (request_id, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;
