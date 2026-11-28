# "Who is this?" — customer answers for who was on the other side

Date: 2026-11-28
Status: design, awaiting Sid's approval
Decisions by Sid (2026-11-28): build it; save the answer and use it in People and reports; store it
by stamping the rows (option B below); show the report split as its own card titled "Who you paid",
placed below "Where your money went"; build the card now rather than later, with a clean UI and UX
(Sid weighed leaving it to a later phase and chose now); approved the card design in section 9.1.

## 1. Intent

Every transaction carries a counterparty type, which says who was on the other side: PERSON,
BUSINESS, FINANCIAL_INSTITUTION, GOVERNMENT or UNKNOWN (`CounterpartyType`). Today it is only ever
derived from the narration text (`CounterpartyTyping.of`). The customer can't supply it when it is
UNKNOWN, and can't correct it when it is wrong.

This feature lets the customer answer "Who is this?" once per payee. The answer is saved, it always
beats the automatic one, and it is used everywhere the type is read today: People suggestions, the
ledger badge, brand logos and the merchant report. It also feeds a new Reports card, "Who you paid",
that splits money out into people, shops, banks and government.

Why: about a fifth of rows are UNKNOWN, and a small number of repeat payees carry most of them. Asking
about those payees once each removes a large share of the unknowns, and the new card is where the
customer sees the answer pay off.

## 2. Evidence (production, read-only, aggregates only, 2026-11-28)

Customer accounts only (`account_scope='USER' AND internal_account=false`), live rows on live
accounts. The sample is small: 2,940 rows across 6 customers, 3 of whom have 20 or more rows. Read
these numbers as direction, not proof.

- Type shares: PERSON 47.9%, BUSINESS 31.2%, UNKNOWN 18.0%, FINANCIAL_INSTITUTION 2.9%, GOVERNMENT
  under 0.1%.
- UNKNOWN rows grouped by (customer, key): 30 payees seen 3 or more times hold 255 of 528 UNKNOWN
  rows (48%). 26 payees are seen twice (52 rows), 132 once, and 89 rows have no key.
- Key strength: `name:` keys on 92.7% of rows, `vpa:` on 3.7%, none on 3.0%, `cut:` on 0.6%. This is
  not a reading gap. Every row whose narration prints an `@handle` already gets a `vpa:` key. 83.6% of
  rows carry UPI wording with no `@` printed. Name keys are therefore the normal case, and this design
  must work well on them.
- 400 of 528 UNKNOWN rows are still waiting to be sorted (`needs_category_review`), so Quick sort
  already reaches most of them.

Queries live in the session scratchpad and are not committed. Rerun them before and after release
(section 11).

## 3. Goals, non-goals, anti-goals

Goals
- A customer can say who a payee is, once, from Quick sort or from the transaction itself.
- The answer covers every live row of that customer with the same key, past and future imports, and
  never leaks to another customer.
- The answer survives classifier version bumps, the backfill sweep, statement refresh and re-import.
- People and every existing type reader pick up the answer with no change to those readers.
- Reports gains a "Who you paid" card whose total equals the "Where your money went" total for the
  same month (section 9.1).

Non-goals (v1)
- Merging two keys that are the same payee (the split-payee gap). That is a separate piece of work.
- Sharing answers across customers, or using them as votes for the shared corpus.
- Tapping a "Who you paid" row to open a filtered transaction list.
- A filter by type on the transaction list.
- Asking the category question again for payees already sorted. The who-only entry (section 8.2)
  asks who, never what for.

Anti-goals (failure even if it technically works)
- An answer that silently disappears after a rule change, a refresh or a re-import.
- One answer re-typing a different payee's money. The rules of `CounterpartyIdentity.identifiesOnePayee`
  apply.
- "Who you paid" totals that don't match the category card for the same month.
- A second question that asks the same thing twice about one payee in one Quick sort visit.
- A promise in the copy that the app will ask again later. It won't, once a row is sorted.

## 4. Approaches considered

- A. Separate answers table, overlaid at read time. Rows keep the automatic type, and every reader
  checks the answers table first. Safe from the sweep by construction. Rejected: there are many
  readers (People, both report services, DTOs, review grouping, phone), and missing one means the
  customer's answer is ignored in that place.
- **B. Stamp the answer on the rows, protected by a flag. Chosen by Sid.** Save the answer per
  (customer, key) and write it onto every matching row, marked as set by the customer. Writers skip
  marked rows, and new rows read the saved answer. Every reader works unchanged. It follows the
  existing `category_manually_set` pattern. Cost: every writer must respect the mark, and a test pins
  that.
- C. Store it in `UserMerchantCategoryResolution`. Rejected: that table is keyed by direction and is
  about categories. A "who" answer stored per direction could disagree with itself, which is the
  "Paid a Person" mistake V123 made.

## 5. Data

One Flyway migration. V341 is the next free number on `origin/main` at the time of writing. Re-check
before adding it (repo rule).

- `transactions.counterparty_type_set_by_customer BOOLEAN NOT NULL DEFAULT false`.
- New table `user_counterparty_answers`:
  - `id UUID PK`, `user_id UUID NOT NULL` (FK to users),
  - `counterparty_key VARCHAR(120) NOT NULL` (same width as `transactions.counterparty_key`, V142),
  - `counterparty_type VARCHAR(32) NOT NULL`, stored as a plain string like V142 so an unknown value
    degrades rather than breaks; a CHECK limits it to the four non-UNKNOWN types,
  - `created_at`, `updated_at`, and `UNIQUE (user_id, counterparty_key)`.
- No direction column. Who someone is does not depend on which way the money moved.

## 6. Writing an answer

One service, for example `CounterpartyAnswerService`, owns every customer write.

`answer(userId, transactionId, type)`, where `type` is PERSON, BUSINESS, FINANCIAL_INSTITUTION or
GOVERNMENT:
- Load the row and check it belongs to the user and sits on a live account.
- If `identifiesOnePayee(row.counterpartyKey)`: upsert `user_counterparty_answers` for (user, key),
  then set `counterparty_type = type` and the flag on every live row of that user with that key,
  in both directions.
- Otherwise: set type and flag on this one row only, and save no answer row. A weak key must never
  carry an answer to other rows.
- This is a customer edit, not a backfill. Rows it changes must bump `updated_at` (and the optimistic
  `version` where an entity save is used), so the phone's change stamp (`ChangeStampService`) refreshes.
- Report how many rows changed, for the payoff line.

`reset(userId, transactionId)`, "Use automatic": delete the answer row for that key if there is one,
clear the flag on the affected rows (all rows of the key, or the one row), and re-derive each with
`CounterpartyTyping.of(description)`.

"Not sure" writes nothing.

## 7. Protecting the answer (every writer)

Writers today: `Transaction.applyCounterpartyTyping` (import confirm in `ImportService`, both paths in
`StatementRefreshService`, create and edit in `TransactionService`), and `CounterpartyBackfillSweepService`
through `TransactionRepository.findRowsNeedingCounterpartyTyping` and
`TransactionRepository.applyCounterpartyTyping`.

Rule for any write that derives a typing for a row:
1. Derive key and type from the narration as today.
2. If the user has a saved answer for the derived key, use the answer's type and set the flag.
3. Otherwise, if the row is flagged and its key did not change, keep the row's type and flag (a
   one-row answer on a weak key).
4. Otherwise, clear the flag and use the derived type.

So a new import of a payee the customer already answered arrives already answered. An edited
narration that moves a row to a different key follows the new key's answer, or the automatic type.

Specifics:
- The entity method has no repository access. Callers load the user's answers once, as a map from key
  to type (once per import, refresh or request), and pass it in.
- The sweep query excludes flagged rows, and the bulk update adds `AND counterparty_type_set_by_customer
  = false`, so a row flagged mid-batch is not overwritten. When the sweep re-keys an unflagged row onto
  a key with a saved answer, it applies the answer (rule 2).
- Update the `CounterpartyClassifier.VERSION` comment that says the first correction feature must add
  its own exclusion to `findRowsNeedingCounterpartyTyping`: this is that feature.
- Extend `CounterpartyWiringTest` (or a sibling) so every writer is pinned to respect the flag and the
  saved answer.

## 8. Asking

### 8.1 Quick sort (web and phone)

- A question gets a "Who is this?" step when its anchor row is UNKNOWN and not flagged.
- The step comes first: Person / Shop / Bank / Not sure. Government is not offered here; it is rare
  (under 0.1%) and stays available under "Change".
- The category buttons that follow match the who answer: Person gives `PERSON_DEFAULTS`, Shop gives
  `SHOP_DEFAULTS`, Bank gives a bank list, and Not sure gives today's list. The builder picks the bank
  list from category names that really exist (verify against the category seed; don't assume names),
  for example charges, interest and transfer.
- `QuickSortDto.AnswerRequest` gains an optional `who`. The server saves the who answer through
  `CounterpartyAnswerService.answer` before filing the category, in the same transaction, using the
  question's anchor row. A request without `who` behaves exactly as today, so old phone builds keep
  working.
- The question carries enough for the client to switch button lists without a round trip (for example
  a list per who answer). The exact shape is the builder's call.
- Payoff line: when a who answer was saved for a one-payee key, reuse the existing remembered line
  wording style. Never promise to ask again.
- Metrics: count who answers by type next to the existing `QuickSortMetrics.answered`
  (`com.finora.observability.QuickSortMetrics`).
- Clients: web Quick sort and phone `QuickSortPanel` both gain the step.

### 8.2 Who-only entry ("Tell us who")

Opened from the "Who you paid" card (section 9.1), on web and phone.
- It lists the customer's UNKNOWN, unflagged payees whose key identifies one payee, whether or not
  their rows are still waiting to be sorted. They are ranked by money out in the report's month,
  then all time, then latest payment, the same ranking idea as Quick sort.
- Each item shows only the who step (Person / Shop / Bank / Not sure) with the existing pattern line
  and sample payments. No category question follows. Answering saves through
  `CounterpartyAnswerService.answer` and moves to the next payee.
- "Not sure" skips the payee for this visit only.
- It reuses the Quick sort question component, with a mode that shows the who step alone. The card's
  count ("4 payees not known yet") is the size of this list for the month.
- The server offers it as a batch endpoint next to Quick sort's (for example
  `GET /quick-sort/who`). The exact shape is the builder's call.

### 8.3 "Change" on the transaction

- Phone, `TransactionDetailSheet`: the "Counterparty" row becomes "Paid to" for money out and
  "Received from" for money in. It shows the label (Person, Business, Bank, Government, or "Not known")
  and a Change control. Change offers the four types plus "Use automatic" when the row is flagged.
- Web: put the same control in `EditTransactionModal`, the web's existing per-transaction edit
  surface (a function inside `frontend/src/pages/Ledger.tsx`).
- API: `PUT /transactions/{id}/counterparty` with `{ "type": "PERSON" | ... | null }`, where `null`
  means reset.
- `TransactionDto` gains `counterpartySetByCustomer` so a client can show "You said" and offer
  "Use automatic". `counterpartyKey` stays off the wire, as today.
- Copy: when the key does not identify one payee, the confirmation says it applies to this payment
  only.

## 9. Using the answer

- People: `PeopleSuggestions.isPerson` reads the row type, so answered persons start appearing with no
  change.
- Ledger badge, brand logo (`TransactionDto`, `AdvancedReportService`) and review grouping read the row
  type, so they need no change.
- Shared corpus: `recordObservation` records `counterpartyTypeAtVote` from the row, which will now
  include customer answers. That is acceptable: it is metadata on the customer's own vote, not a
  shared answer. The builder confirms no shared read uses it as a type source.

### 9.1 Reports: "Who you paid" card

- Web `Reports.tsx` and phone `ReportsScreen.tsx`: a new card titled "Who you paid", placed directly
  below the existing "Where your money went" (`CategoryBreakdown`) card, with the same month selection
  and the same skeleton rhythm.
- Server: `ReportService.forMonth` feeds the category card. `byCategory` there is built from `txns`
  filtered by `spend::countsAsSpend`, amounts through `spend::spendAmount`, then
  `RefundNetting.withSpendLeft`, which drops any category whose refunds cancel or exceed its spend.
  `ReportDto` gains a who split built from exactly those rows and amounts, so it totals the same:
  1. Take the categories the card shows (the keys `withSpendLeft` keeps) and each one's amount.
  2. Share each category's amount across counterparty types in proportion to that category's
     purchases (expense rows' `spendAmount`) by type, rounded to the paisa, with the remainder going
     to the category's largest part. A refund carries no reliable "who", so it reduces a category's
     parts in proportion, never the type its own narration reads as.
  3. Sum per type. The parts add up to the card's total exactly, and none can be negative.
  (Builder's ruling, 2026-11-28: the first version folded a negative type into Not sure and then
  dropped a negative Not sure, which could break the equality. This replaces it.)
  A test pins the equality, including a month where one category nets negative and one type nets
  negative.
- Parts: People (PERSON), Shops (BUSINESS), Banks (FINANCIAL_INSTITUTION), Government (shown only when
  above zero), Not sure (UNKNOWN).
- The server also returns, for the month, how many payees the who-only entry (section 8.2) would
  list.

Look and behaviour (approved by Sid, 2026-11-28):
- Same card frame and header style as the category card above it. Header: "Who you paid" on the
  left, the month's money-out total on the right in secondary text.
- One horizontal split bar, not a list of bars, so it can't read as the category card twice. One
  segment per part, in the order People, Shops, Banks, Government, Not sure, with a small gap between
  segments. Not sure is the neutral grey of the theme. The other parts take the app's existing theme
  colors, never hard-coded hex, and work in dark mode.
- Under the bar, a legend: a color swatch, the part's name, its amount and its share, one row per
  part. Not sure's row is in secondary text. The bar has an accessible label listing every part and
  share, so nothing relies on color alone.
- Amounts follow the category card's formatting and ink rules (rounded rupees in lists; expense ink
  as the category card uses it).
- Footer, shown when the who-only list is not empty: "N payees not known yet" and a secondary
  "Tell us who" button that opens the who-only entry. N is singular-aware ("1 payee").
- Mostly unknown: when Not sure is half or more of the month's money out, the legend and footer are
  replaced by one line, "Fynora can't tell yet who got most of this month's money.", a secondary line
  "N payees you pay often aren't known. It takes about a minute.", and a "Tell us who they are"
  button. The bar still shows above them. If the who-only list is empty in this state, the button is
  left out and the second line is not shown.
- Hidden when the month has no spend, as the category card is.
- After the customer answers in the who-only entry and returns, the card refreshes (the report query
  is invalidated) so the bar visibly moves.
- Phone: the same layout in `ReportsScreen`, same states, and the button opens the same who-only
  entry.
- Old phone builds ignore the new fields.
- Same access as the Reports page today, with no new entitlement.

## 10. Privacy and data lifecycle

- `user_counterparty_answers` is per customer and never read across users.
- Add it to `DataExportService` ("Download My Data") and to `AccountPurgeSweepService`. The purge
  deletes per table, and nothing cascades from `users`.
- No customer value appears in code, comments, tests or commits. Use synthetic fixtures (see the
  fixture placeholder rules).

## 11. Verification and rollout

- Unit and integration tests: the answer applies to all rows of a one-payee key and only to the one
  row of a weak key; the sweep, import confirm, both refresh paths, create and narration edit respect
  the flag and the saved answer; reset re-derives; purge and export include the table; the who-split
  total equals the category total; old-shape Quick sort answers still work; the card's three states
  (normal, mostly unknown at exactly half and just under, hidden with no spend); the footer count
  matches the who-only list; the card refreshes after answers; the who-only entry never files a
  category.
- Look at both card states on web (light and dark, phone width) and on the phone before calling the
  UI done.
- Value-level check on Sid's own local statements: import, answer, re-import, refresh, bump the
  classifier version in a test, and confirm types are unchanged where answered.
- Edge cases to check: a key that is answered and then a narration edit moves the row off it; two
  quick answers for the same key (the unique constraint plus upsert); an answer on a row whose account
  is later deleted; a key with both directions; a weak key in Quick sort (the group is one row).
- Release: backend and web first. The phone parts ship with the next store build (no OTA for native
  changes). Old phone builds keep working without the who step.
- Measure 2–4 weeks after release with the same read-only queries: UNKNOWN share, answers per payee,
  and how many answered payees were later changed.

## 12. Left to the builder

- Exact API and DTO shapes, and the per-who answer list shape in the Quick sort question.
- Entity save versus bulk update in `answer`, provided `updated_at` changes.
- The bank answer list, from category names verified to exist.
- Placement of the web Change control within `EditTransactionModal`.

## 13. Calls made by the designer, not by Sid

Check these while reading:
- One answer covers both directions of a payee (no direction column).
- A weak key (`identifiesOnePayee` false) gets a one-row answer and no saved answer.
- Government is offered only under "Change", not in the Quick sort step.
- "Not sure" saves nothing, and the app never promises to ask again.
- A narration edit that moves a row to another key follows that key's answer, or the automatic type.
- A refund reduces its category's parts in proportion, not its own narration's type (section 9.1).
- The "mostly unknown" state starts at Not sure being half or more of money out.
- In the who-only entry, "Not sure" skips a payee for that visit only.
- `counterpartyTypeAtVote` on shared-corpus votes may now carry a customer answer.
- Splitting into PRs (suggested: backend and migration; web; phone).
- The who-only entry's endpoint shape and how the shared question component switches to who-only
  mode.
