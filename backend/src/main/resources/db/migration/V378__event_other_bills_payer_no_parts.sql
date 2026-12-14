-- People Part 16 PR 3: in a bill a friend paid, split by parts, the payer may take no part of it (they paid
-- but didn't share in it), as the Split screen lets the user do on their own bills. The request already
-- allows 0 (OtherBillRequest.payerParts @Min(0)) and both apps offer it; V377's check refused it.
ALTER TABLE event_other_bills DROP CONSTRAINT event_other_bills_payer_parts_check;
ALTER TABLE event_other_bills
    ADD CONSTRAINT event_other_bills_payer_parts_check CHECK (payer_parts IS NULL OR payer_parts >= 0);
