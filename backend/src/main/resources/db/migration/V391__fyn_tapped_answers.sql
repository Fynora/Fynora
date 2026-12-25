-- Ask Fyn: questions a person taps, answered by the server without any AI
-- (docs/superpowers/specs/2026-12-25-ask-fyn-redesign-design.md, sections 4, 5 and 13).
--
-- answer_json: the figures shown under an answer, kept as they were given. NULL for a typed question and
-- for every row written before this column. Both rows of a tapped turn have outcome TAPPED (V389).
ALTER TABLE chat_messages ADD COLUMN answer_json JSONB;

INSERT INTO feature_flags (key, description, enabled) VALUES
    ('FYN_ANSWERS',
     'The new Ask Fyn: its opening screen, questions to tap that are answered without AI, and past chats. When off, '
     'the apps keep the current Ask Fyn.',
     false);
