-- SPDX-License-Identifier: AGPL-3.0-only
-- Bank formats, imports and the transactions they bring in. Categories and base-currency amounts arrive with the
-- features that use them.

CREATE TABLE import_profiles (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name                 VARCHAR(100) NOT NULL,
  encoding             VARCHAR(20) NOT NULL,
  delimiter            CHAR(1) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  quote_char           CHAR(1) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  skip_rows            SMALLINT UNSIGNED NOT NULL,
  has_header           BOOLEAN NOT NULL,
  date_format          VARCHAR(20) NOT NULL,
  decimal_separator    CHAR(1) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  -- VARCHAR, because CHAR drops a trailing space and a space is a valid separator.
  thousands_separator  VARCHAR(1) CHARACTER SET ascii COLLATE ascii_bin NULL,
  amount_mode          ENUM('signed','debit_credit','amount_indicator') NOT NULL,
  invert_sign          BOOLEAN NOT NULL DEFAULT FALSE,
  column_map           JSON NOT NULL,
  created_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_import_profiles_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The profile that worked last time for an account, so later imports skip the mapping step.
ALTER TABLE accounts
  ADD COLUMN default_import_profile_id BIGINT UNSIGNED NULL AFTER owner_user_id,
  ADD CONSTRAINT fk_accounts_import_profile FOREIGN KEY (default_import_profile_id) REFERENCES import_profiles (id) ON DELETE SET NULL;

-- One uploaded file for one account. The file's S3 key is worked out from the id.
CREATE TABLE import_batches (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  account_id         BIGINT UNSIGNED NOT NULL,
  profile_id         BIGINT UNSIGNED NULL,
  original_filename  VARCHAR(255) NOT NULL,
  file_sha256        CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  status             ENUM('awaiting_upload','awaiting_format','reading','ready_for_review',
                          'committed','rolled_back','failed','cancelled') NOT NULL DEFAULT 'awaiting_upload',
  rows_total         INT UNSIGNED NULL,
  rows_staged        INT UNSIGNED NULL,
  rows_duplicate     INT UNSIGNED NULL,
  rows_invalid       INT UNSIGNED NULL,
  error_report       JSON NULL,
  created_by         BIGINT UNSIGNED NOT NULL,
  created_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  committed_at       DATETIME(3) NULL,
  rolled_back_at     DATETIME(3) NULL,
  KEY ix_import_batches_account_status (account_id, status),
  CONSTRAINT fk_import_batches_account FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT fk_import_batches_profile FOREIGN KEY (profile_id) REFERENCES import_profiles (id) ON DELETE SET NULL,
  CONSTRAINT fk_import_batches_user FOREIGN KEY (created_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Rolling back an import deletes its rows, so there's no state for that.
CREATE TABLE transactions (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  account_id             BIGINT UNSIGNED NOT NULL,
  import_batch_id        BIGINT UNSIGNED NOT NULL,
  posted_date            DATE NOT NULL,
  description_raw        TEXT NOT NULL,
  description_norm       VARCHAR(500) NOT NULL,
  amount                 DECIMAL(19,4) NOT NULL,
  currency               CHAR(3) NOT NULL,
  balance                DECIMAL(19,4) NULL,
  bank_reference         VARCHAR(255) NULL,
  dedupe_hash            CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  dup_of_transaction_id  BIGINT UNSIGNED NULL,
  state                  ENUM('staged','committed') NOT NULL DEFAULT 'staged',
  created_at             DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at             DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_transactions_dedupe (account_id, dedupe_hash),
  KEY ix_transactions_account_date (account_id, posted_date),
  KEY ix_transactions_date (posted_date),
  KEY ix_transactions_description (description_norm(64)),
  CONSTRAINT fk_transactions_account FOREIGN KEY (account_id) REFERENCES accounts (id),
  CONSTRAINT fk_transactions_batch FOREIGN KEY (import_batch_id) REFERENCES import_batches (id),
  CONSTRAINT fk_transactions_duplicate FOREIGN KEY (dup_of_transaction_id) REFERENCES transactions (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
