-- The column headers of the table(s) the reader located on an upload, in reading order, as a JSON
-- array of strings. They are the names the layout fingerprint is hashed from, so they say what a
-- fingerprint stands for; when a read fails, they show which row the reader took for the header.
--
-- Header names only, never a cell value (header names stay unmasked, decided 2026-10-22). Null
-- when no table was located, and on every row before this column. Cleared with file_name and
-- failure_detail when the account is deleted (StatementAnalysisSessionRepository.anonymizeByUserId),
-- because a wrongly picked header row is whatever text the reader took for one.
ALTER TABLE statement_analysis_sessions ADD COLUMN table_headers_json TEXT;
