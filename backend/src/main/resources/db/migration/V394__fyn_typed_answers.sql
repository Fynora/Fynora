-- Ask Fyn: typed questions answered with the same figures and cards as tapped ones
-- (docs/superpowers/specs/2026-12-25-ask-fyn-redesign-design.md, sections 5 and 13).
--
-- ai_replay: what a later question in the same chat tells the AI about this answer: what was looked up, and the
-- words with placeholders in them. Never the words the person read, which can name shops and accounts. NULL for
-- a question and for every row written before this column.
ALTER TABLE chat_messages ADD COLUMN ai_replay JSONB;

INSERT INTO feature_flags (key, description, enabled) VALUES
    ('FYN_TYPED_ANSWERS',
     'Typed Ask Fyn questions are answered with cards and figures the server worked out. Needs FYN_ANSWERS as well. '
     'When off, a typed question gets the current answer in words.',
     false);
