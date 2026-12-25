-- A third kind of AI text: ANSWER, a question's answer on the Insights page in AI's words
-- (docs/superpowers/specs/2026-12-24-insights-redesign-design.md, section 12). Its subject is the
-- question's name, such as 'HIGHER'. It uses the "Why?" allowance, so ai_insight_usage does not change.
ALTER TABLE ai_insight_texts DROP CONSTRAINT ai_insight_texts_kind_check;
ALTER TABLE ai_insight_texts ADD CONSTRAINT ai_insight_texts_kind_check CHECK (kind IN ('STORY', 'WHY', 'ANSWER'));
