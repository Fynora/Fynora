# Card bills named "<issuer> Bank Credit…": file them as Transfer

Status: approved by Sid 2026-11-15 (option A for card bills, "Build both fixes", option B for linked transfers). Idea 4 of the categorization roadmap, redirected
with Sid's agreement.

## Why

Idea 4 was "seed the shared corpus from a curated merchant list". Production counts (2026-11-15,
read-only, kept out of this repo) showed that would barely help:

- The shared corpus has never fired: no shop has the three voters it needs.
- It can only answer shops paid by UPI ID, which are a small slice of the payments waiting for a
  category. Most of those are shops only one customer uses.

The biggest single group of money waiting under "Other" among payments to banks was credit card
bills paid from a savings account. No rule caught them, because the bank text names the
payee rather than saying "credit card payment":

- The Paytm app: `UPI/ICICI Bank Cred/<ref>/Sent using Payt…`. Paytm cuts the payee "ICICI Bank
  Credit Card" to about 15 letters. The same shape appears for SBI, IDFC, Axis, HDFC and Yes Bank.
- ICICI net banking: `BIL/<ref>/ICICI BANK CREDIT CA/<ref>`.

A card bill is a month of card purchases paid at once. The existing card-bill rules
(`BankActivityCategory`: "cc billpay", "cred club", "ib billpay" with a masked card number; and
`CategoryRules`' "credit card payment", "card bill payment" and "cc payment") already file such a
payment as Transfer, so it is not counted as spending a second time. These two shapes slip past
them.

## Approaches considered

- **A. A curated list of card-issuing banks** (chosen by Sid). Match the payee only when it reads
  "<known issuer> bank cred…". An unknown "… Bank Credit …" line can't be mistaken for a card
  bill. The cost is that a missing issuer stays uncaught until it is added.
- **B. Any "<word> bank cred…"**. This catches unlisted issuers, but a loose match on these amounts
  could move large non-card payments out of spending.
- (The original idea 4, seeding the shared corpus, was dropped for the reason above.)

## What it does

- `BankActivityCategory` treats a debit as a card bill when its normalized text has
  `<issuer> bank cred`, optionally followed by more letters of "credit card" (cred, credi, credit,
  credit c, credit ca, credit car, credit card), ending at a word boundary.
- The issuer is one word from a curated list.
  - Seen in production: icici, hdfc, sbi, axis, idfc, yes.
  - Added as well-known Indian card issuers (my call): kotak, indusind, rbl, federal, hsbc, citi,
    idbi, canara, pnb, union, bob.
- As today, a payment to a person is never a card bill. The same test feeds
  `BankActivityCategory.of` (category "Transfer") and `paysCardBill` (Insights' card-bill check), so
  the two can't disagree.
- Not caught, on purpose:
  - "HDFC Credila" (an education-loan company): "credila" is not a prefix of "credit card".
  - "State Bank Collect" (a payments portal for fees).
  - Any income row.
- Rows already waiting: raise `CategorizationService.SUGGESTION_VERSION` so the existing
  `CategorySuggestionSweepService` re-checks them. It changes only rows that are waiting, not
  chosen by the customer and still "Other" or the person guess, exactly as a fresh import would,
  and reconciles each changed customer afterwards. It never calls the AI.

## Fix 2: a payment linked as an own-account transfer stops needing review

Found while checking whether these card bills could be linked to card statements: a payment
that reconciliation, a user's rule or the user had linked as a transfer between the customer's
own accounts still kept `needs_category_review`. It already counted as a transfer in totals
(`FlowClassifier` reads `isTransfer`), but it was still treated as waiting:

- Quick sort (full and Dashboard) kept asking about it.
- The Needs review list and its group view listed it.
- "Sort with AI" after an import would send it to the AI.
- The Ledger badged it "Needs review".

Production had a few dozen such payments across a couple of customers.

Sid chose (2026-11-15) to clear the flag when the link is made, rather than skipping such
payments in each reader. Every reader then agrees, including the Ledger badge.

- `Transaction.setTransfer(true)`, on a payment not yet a transfer that is waiting, clears
  `needs_category_review` and records that the link cleared it, in a new column
  `review_cleared_by_transfer`. Every link path calls this setter (reconciliation's pair and
  one-sided passes, a `MARK_TRANSFER` rule, the user marking a pair), and nothing updates the
  transfer flag in bulk. So one place covers them all.
- `setTransfer(false)` (the user's "not a transfer", a statement removed or re-imported, a link
  released) puts the flag back only when the link had cleared it, and only if the user hasn't
  since chosen a category by hand. A payment that wasn't waiting before the link is left as it was.
- While a payment is linked, a later "needs review" decision is held in the same column and
  applied only when it is unlinked. Added during the build: a statement refresh re-decides the
  flag for rows whose text it corrects (`StatementRefreshService.applyCategoryDecision`), and
  without this the flag would come back on a row that is still linked.
- Migration `V324`:
  - adds the column (not null, default false);
  - clears the flag on payments already linked and still waiting, marking them as cleared by the
    link, so undoing those links works the same way;
  - bumps `updated_at`, as V319/V320 did, so client caches see the change.
  - It can safely run again: a cleared row no longer matches.

## Verification (required by the repo rules for categorization changes)

- Unit tests for each shape, each issuer form, the cut-off lengths, and the not-caught cases.
- A check that `CategorizationService` files the production shapes as Transfer end to end, not
  only that the pattern matches.
- Value-level measurement over the real statement corpus before and after, listing every row
  whose category changes. Any change outside these card-bill shapes must be read and explained
  before merge.
- Fix 2:
  - Tests that each link path clears the flag and each unlink path restores it.
  - A payment that wasn't waiting stays untouched on unlink.
  - A category the user chose while the payment was linked survives the unlink.
  - The migration is checked on a local database copy with linked and unlinked rows.

## Non-goals

- No change to the shared corpus or its three-voter rule.
- No new category: card bills stay "Transfer", as the existing rules file them.
- No lender, insurer or EMI list. Production showed no waiting loan or insurance payments to
  institutions.

## Left to the builder

- Where exactly the pattern sits in `BankActivityCategory`, and the test layout.

## Follow-up (2026-11-27, break-test of #2570; Sid: "Fix 1 and 2")

Two gaps, measured with reconciliation against a card statement on real Postgres:

1. **An issuer-named bill could not link to the card statement it pays.** Reconciliation's card-payment
   evidence (`ReconciliationService.hasCardPaymentEvidence`) did not know these shapes. Paytm's
   "UPI/ICICI Bank Cred/..." linked only when paid to the exact amount (through the "cred" rail);
   a part payment, net banking's ".../ICICI BANK CREDIT CA/..." and "<issuer> Bank Credit Card"
   never linked. An unlinked bill stays in spending, so with the card statement imported the month
   was counted twice while the row read "Transfer". Now whatever `BankActivityCategory.paysCardBill`
   reads as a card bill is card-payment evidence, as strong as "credit card payment". The other
   conditions are unchanged: the bill's window, the amount rules, and with two cards a part payment
   must name its card.
2. **A bill linked to its card statement kept "needs review".** The flag-clearing above covered
   own-account transfers (`setTransfer`), not CC_PAYMENT links. `Transaction.setCardBillLinked` now
   does the same for them, kept by reconciliation at the end of every run from the live links (the
   same test spending uses). Migration V340 adds `card_bill_linked` and
   `review_cleared_by_card_bill_link` and marks the rows already linked.

Not changed: issuers missing from the list, and narrations the list may catch that are not card
bills (credit lines, insurance). Whether either occurs in production was not established.

## Follow-up 2 (2026-11-27, Sid: "do this" on the two gaps left above)

- **Not a card bill when a cut name is followed by another word.** A cut payee ("Cred", "Credit",
  "Credit Ca") ends the name, so "ICICI Bank Credit Line" (a credit line repaid) and "HDFC Bank Credit
  Shield" (an insurance premium) are no longer read as card bills. The whole "Credit Card(s)" may be
  followed by anything. "Further word" means in the same field: a hyphen or slash starts the next
  field of a net-banking layout ("... CREDIT CA-NETBANK, MUM-..."), so this one test reads the
  narration with its punctuation kept (no-break spaces count as spaces), and a bank's "Ltd" may sit
  before the product. Found in review: read on the normalized text, the hyphen was gone and such a
  net-banking card bill stopped matching.
- **The listed issuers by their printed names**: "IDFC FIRST Bank", "Citibank", "Bank of Baroda",
  "Union Bank of India", "Punjab National Bank", "AU Small Finance Bank"; and the card companies two
  of them bill through, "SBI Card" ("SBI Cards and Payment Services") and "BOBCARD". A debit card's
  own line ("ATM ... SBI CARD", "POS ...") is never one.
- **"SBI Card" is no longer a person.** It is two words, so the person-to-person detector and the
  counterparty classifier read it as a name, and its bills became "Personal Transfer". Both now read
  a credit card named as the payee as its issuer (`BankActivityCategory.namesCardIssuer`).
  `CounterpartyClassifier.VERSION` 13 → 14 (the backfill re-types stored rows) and
  `SUGGESTION_VERSION` 8 → 9 (the sweep re-files waiting rows).
- Measured on the real corpus (34 PDFs, 1,969 rows), before vs after: no category, counterparty
  type or card-bill reading changes; it holds none of these names. The positive cases rest on
  synthetic tests.
- Not changed: a row already filed "Transfer" by the old, looser rule keeps it. The sweep re-files
  only rows still on "Other" or the person guess; whether any such row exists in production was not
  established.

## Follow-up 3 (2026-11-28, Sid: "Yes, fix it" on the last item above)

- **Rows the loose rule filed "Transfer" are filed again.** `CategorySuggestionSweepService` has a
  second phase. It looks at debits a keyword step filed "Transfer" on its own: no rule, not chosen by
  the user, not a linked own-account transfer, and "bank" then "cred" in the narration. A row whose
  narration the old rule matched (frozen as `PRE_2659_ISSUER`, copied from #2570) is put through the
  current waterfall:
  - if it still gives "Transfer" (a real card bill, or another keyword such as "rtgs"), the row is
    only stamped;
  - otherwise it gets what a fresh import would, normally "Other", back in the review queue.
- The write goes through the entity, so a row marked as a linked card bill keeps that mark's hold on
  its review flag. The reconciliation the sweep runs afterwards for each changed user then decides
  the link again; with no card-payment evidence left, it drops the mark and gives the review back.
- `SUGGESTION_VERSION` stays 9. Imports never stamp the version, so stored rows sit at 0. The rows
  the first phase moved to "Transfer" through the loose rule carry 8, because 9 shipped together
  with the strict rule. Both are below 9.
- The phase stops looking once a pass finds nothing left and nothing failed, until the next
  restart. Unlike the first phase's, its query has no partial index to ride, so it would otherwise
  scan the table every 5 minutes for nothing. No new row can need it: every import after #2659 is
  filed by the strict rule.
- The corpus needs no new run. Its staged categories were identical under the old and new rules
  (Follow-up 2), so no corpus row is both filed "Transfer" by the old rule and refused by the new one.
- **What a confirmed loose row taught is withdrawn too** (Sid: "do this", option "Repair those
  rows"). Confirming an import with the rule's answer untouched saves it as the payee's answer, as
  if the user chose it, and teaches it to the merchant (or, for a row naming nobody, remembers the
  narration). All of these come before any rule. A local probe confirmed a loose row the way the old
  review screen sent it: both answers were saved, and the first version of this phase only stamped
  the row.
  - When the waterfall's "Transfer" is such a learned answer and no keyword says "Transfer" on its
    own, the phase withdraws the payee's saved "Transfer", the merchant's learned "Transfer"
    (`MerchantLearningService.forgetCategory`, audited as UNDONE) and the remembered narration. Then
    it asks the waterfall again.
  - It never does so where the user chose "Transfer" by hand on any row of that payee or merchant,
    where a user's or global rule gives the "Transfer", or where the strict rule calls the row a card
    bill.
  - The merchant's learning goes as a whole. Merchants are grouped loosely: measured locally, a card
    bill of the same bank joined the credit line's merchant, and both confirmations taught it
    "Transfer". Such a card bill keeps its own payee answer and is still a "Transfer" by the rule.
  - The payee's later rows, filed "Transfer" through those answers (LEARNED_PATTERN), are found and
    re-filed too.
- Production, 2026-11-28, counts only (Sid ran the queries): 5 such rows, 1 customer, all filed by
  the keyword step at `suggestion_version` 8. So the first phase moved all five to "Transfer", and it
  saves nothing for the payee. No saved payee answer and no merchant learning of "Transfer" exists
  for them, so this phase re-files all five, with or without the withdrawal above.
