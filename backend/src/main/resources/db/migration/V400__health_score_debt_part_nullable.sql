-- The card part of the health score can now go unmeasured too, like the four parts in V296: when
-- nothing ever stated what is owed on a card, the part is left out of the score and stored as NULL.
-- It used to be scored 100, as if the customer had no card at all.
ALTER TABLE health_score_snapshot ALTER COLUMN debt_score DROP NOT NULL;
