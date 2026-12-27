-- A person's unfinished answers on the import check screen (which rows to add, categories, which account), so
-- leaving and coming back does not lose them. Shown back to that person only; confirming an import never reads them.
--
-- encrypted_review_answers: JSON encrypted under the person's own key (RowEncryptor). There is no readable copy.
-- Cleared when the import is added; deleted with the row when it is discarded or expires.
-- review_answers_revision: goes up by one on each save, so a save from an older tab is refused.
ALTER TABLE import_sessions ADD COLUMN encrypted_review_answers TEXT;
ALTER TABLE import_sessions ADD COLUMN review_answers_revision INTEGER NOT NULL DEFAULT 0;
