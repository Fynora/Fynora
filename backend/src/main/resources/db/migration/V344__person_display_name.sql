-- People Part 8: the name a user gives someone ("Rahul" for the bank's "RAHUL KUMAR S"). Null: the
-- bank's name, from the newest payment, as before. Every people label reads it through PersonNames.
ALTER TABLE person_settings ADD COLUMN display_name VARCHAR(60);
