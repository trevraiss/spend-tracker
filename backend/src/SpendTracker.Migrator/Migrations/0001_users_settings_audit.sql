-- SPDX-License-Identifier: AGPL-3.0-only
-- Users, settings and the audit log. The remaining tables arrive with the features that use them (M2+).
-- Each statement ends with ';' at the end of a line (see MigrationScript.SplitStatements).

CREATE TABLE users (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  cognito_sub   VARCHAR(64)  NOT NULL,
  email         VARCHAR(254) NOT NULL,
  display_name  VARCHAR(100) NULL,
  role          ENUM('admin','member') NOT NULL,
  status        ENUM('active','disabled') NOT NULL DEFAULT 'active',
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_users_cognito_sub (cognito_sub),
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE settings (
  `key`   VARCHAR(64) NOT NULL PRIMARY KEY,
  value   JSON NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE audit_log (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  user_id      BIGINT UNSIGNED NULL,
  action       VARCHAR(64) NOT NULL,
  entity_type  VARCHAR(64) NOT NULL,
  entity_id    VARCHAR(64) NULL,
  detail       JSON NULL,
  KEY ix_audit_log_at (at),
  CONSTRAINT fk_audit_log_user FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
