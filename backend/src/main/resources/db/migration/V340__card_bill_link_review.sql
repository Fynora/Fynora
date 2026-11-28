-- A card bill linked to its card statement stops waiting for a category.
--
-- Reconciliation links a payment to the card statement it pays with CC_PAYMENT edges, and a live
-- link takes the payment out of spending (TransactionGraphService.ccPaymentFromTransactionIds).
-- It kept needs_category_review, though, so Quick sort, the Needs review list and "Sort with AI"
-- kept asking about it and the Ledger badged it -- what V324 fixed for own-account transfers.
-- card_bill_linked mirrors whether a live link exists (kept by ReconciliationService at the end of
-- every run); review_cleared_by_card_bill_link remembers that the link cleared the flag, so an
-- unlink gives back exactly that flag (Transaction.setCardBillLinked).
--
-- Constant defaults: no table rewrite on PostgreSQL 11+.
ALTER TABLE transactions
    ADD COLUMN IF NOT EXISTS card_bill_linked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE transactions
    ADD COLUMN IF NOT EXISTS review_cleared_by_card_bill_link BOOLEAN NOT NULL DEFAULT FALSE;

-- Rows linked before this change: marked as linked, and those still waiting cleared the way a link
-- now clears them (a row already linked as a transfer keeps V324's handling). updated_at is bumped
-- so client caches that compare it pick the change up, as V324 did.
--
-- Safe to run again: a marked row no longer matches.
UPDATE transactions t
SET card_bill_linked = TRUE,
    review_cleared_by_card_bill_link = (t.needs_category_review AND NOT t.is_transfer),
    needs_category_review = (t.needs_category_review AND t.is_transfer),
    updated_at = now()
WHERE NOT t.card_bill_linked
  AND t.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM transaction_relationships r
              WHERE r.from_transaction_id = t.id
                AND r.relationship_type = 'CC_PAYMENT'
                AND r.status <> 'REJECTED'
                AND r.superseded_by IS NULL);
