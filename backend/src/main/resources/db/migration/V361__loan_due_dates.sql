-- People Part 13: an optional due date on a Lent or Borrowed loan and on a split part. The settle
-- question waits for the day after it instead of the fixed 60 days.
ALTER TABLE loan_entries ADD COLUMN due_date DATE;
ALTER TABLE split_parts ADD COLUMN due_date DATE;
