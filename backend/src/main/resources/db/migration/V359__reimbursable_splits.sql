-- People spec Part 12: office reimbursements. A reimbursable bill is a split (V353) whose one part is
-- the employer's; it lowers the bill like any part but opens no balance with a person. A repeat (V356)
-- of a reimbursable split makes reimbursable splits.
ALTER TABLE bill_splits ADD COLUMN reimburse BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE split_repeats ADD COLUMN reimburse BOOLEAN NOT NULL DEFAULT FALSE;
