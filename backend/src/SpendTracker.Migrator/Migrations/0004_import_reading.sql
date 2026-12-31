-- SPDX-License-Identifier: AGPL-3.0-only
-- Reading files. A format is now one JSON document, kept with the account and with each import that used it, so the
-- separate table goes. Nothing has written to that table yet.

ALTER TABLE accounts
  DROP FOREIGN KEY fk_accounts_import_profile,
  DROP COLUMN default_import_profile_id,
  ADD COLUMN import_format JSON NULL AFTER owner_user_id;

-- file_version is the S3 version that was accepted, so a second upload with the same form can't change what is read.
-- detected holds the suggested format and a few sample rows, and is cleared when the import finishes.
ALTER TABLE import_batches
  DROP FOREIGN KEY fk_import_batches_profile,
  DROP COLUMN profile_id,
  ADD COLUMN file_version VARCHAR(1024) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER original_filename,
  ADD COLUMN format JSON NULL AFTER file_sha256,
  ADD COLUMN detected JSON NULL AFTER format,
  ADD COLUMN rows_possible_duplicate INT UNSIGNED NULL AFTER rows_duplicate;

DROP TABLE import_profiles;
