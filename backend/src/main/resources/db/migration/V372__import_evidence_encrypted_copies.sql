-- FYN-05 phase 3a, first group: an encrypted copy beside each column that holds statement text taken
-- at import, or the team's notes on a held statement. Each copy is encrypted under the customer's own
-- key (user_data_keys) and is written only for tables named in FINORA_ROW_ENCRYPTION_TABLES, which is
-- empty by default. Nothing reads these columns yet. NULL means "no copy", never "no value".
ALTER TABLE import_sessions
    ADD COLUMN staged_rows_json_enc         TEXT,
    ADD COLUMN detected_account_json_enc    TEXT,
    ADD COLUMN sections_json_enc            TEXT,
    ADD COLUMN layout_metadata_json_enc     TEXT,
    ADD COLUMN credit_card_summary_json_enc TEXT,
    ADD COLUMN verification_report_json_enc TEXT;

ALTER TABLE statement_imports
    ADD COLUMN layout_metadata_json_enc TEXT;

ALTER TABLE held_statements
    ADD COLUMN trigger_summary_enc        TEXT,
    ADD COLUMN engineer_notes_enc         TEXT,
    ADD COLUMN root_cause_enc             TEXT,
    ADD COLUMN ai_suggested_diagnosis_enc TEXT;
