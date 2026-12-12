-- FYN-05 phase 3a, the rest of the import group: an encrypted copy beside the uploaded file's name
-- (four tables), the failure text and table headings kept about a read (an error can quote the
-- statement), and the notes in a held
-- statement's history. Same rules as V372: written only for tables named in
-- FINORA_ROW_ENCRYPTION_TABLES, empty by default; nothing reads them yet; NULL means "no copy".
ALTER TABLE import_sessions ADD COLUMN file_name_enc TEXT;
ALTER TABLE statement_imports ADD COLUMN file_name_enc TEXT;
ALTER TABLE import_jobs
    ADD COLUMN file_name_enc  TEXT,
    ADD COLUMN last_error_enc TEXT;

ALTER TABLE statement_analysis_sessions
    ADD COLUMN file_name_enc          TEXT,
    ADD COLUMN failure_detail_enc     TEXT,
    ADD COLUMN table_headers_json_enc TEXT;

-- Whose statement the event is about, so the note can be encrypted under that customer's key. The
-- same value as held_statements.user_id, which never changes. No foreign key of its own: the row
-- already goes with its held statement. NULL only for a row an older build wrote during the deploy.
ALTER TABLE held_statement_events
    ADD COLUMN user_id   UUID,
    ADD COLUMN notes_enc TEXT;

UPDATE held_statement_events e
   SET user_id = h.user_id
  FROM held_statements h
 WHERE h.id = e.held_statement_id;
