-- SPDX-License-Identifier: AGPL-3.0-only
-- Household accounts. default_import_profile_id arrives with import_profiles.

CREATE TABLE accounts (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name                  VARCHAR(100) NOT NULL,
  institution           VARCHAR(100) NULL,
  type                  ENUM('transaction','savings','credit','other') NOT NULL,
  currency              CHAR(3) NOT NULL,
  opening_balance       DECIMAL(19,4) NULL,
  opening_balance_date  DATE NULL,
  visibility            ENUM('shared','private') NOT NULL DEFAULT 'shared',
  owner_user_id         BIGINT UNSIGNED NULL,
  archived_at           DATETIME(3) NULL,
  created_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_accounts_name (name),
  CONSTRAINT fk_accounts_owner FOREIGN KEY (owner_user_id) REFERENCES users (id),
  CONSTRAINT ck_accounts_opening_balance CHECK ((opening_balance IS NULL) = (opening_balance_date IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
