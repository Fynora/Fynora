# Same payee: joining two spellings of one payee

Date: 2026-12-01. Status: draft, waiting for Sid's approval. Code facts below were read on `main` at
fd67d2e71.

Decided by Sid:
- 2026-11-27 (People design, D4): joining is by hand; no suggested pairs at first.
- 2026-12-01: a join counts everywhere for that customer, not only in People.
- 2026-12-01: approach A, a list of joins applied when Fynora reads (section 4).

This replaces the "Same person as…" tool of Part 5 in `2026-11-27-people-feature-fixes-design.md`,
and its `person_aliases` table. Part 5's other two tools (saying who an unclear-id payment was, and
people typed in by name) stay in Part 5 and are not designed here.

## 1. Intent

Banks print one payee in more than one way: a UPI id on one payment and a name on another, or two
spellings of a name. Fynora gives each its own key (`CounterpartyIdentity.keyOf`), so the customer
sees two payees, answers twice, and each balance is half a story. This lets the customer say "these
are the same", once, and take it back.

Evidence: a read-only production count on 2026-11-28 found 22 person groups with two or more keys (173
payments, deleted accounts left out) and 3 business groups (10 payments, from the first count, which
still included deleted accounts). It counted only identical printed names, and covered 7 customers, 3 of them with 20 or more
payments. Treat it as direction, not proof. Different spellings are not in it.

## 2. Goals, non-goals, anti-goals

Goals
- The customer joins two payees from the person page or from a payment, on web and phone.
- Everything that is per customer and per payee treats the joined keys as one (section 6).
- Undo gives back exactly what was there, if nothing was answered in between. Where something was,
  section 8 says what stays.
- A saved "who" answer, join, loan entry, split rule or person setting survives a change of key rule
  (section 9).

Non-goals (v1)
- Suggesting pairs, or joining automatically or by AI.
- Joining weak keys (`masked:`, `cut:`, gateway ids, rail-only names, blank). They mix strangers.
- Anything grouped by merchant text or merchant rather than payee key. `RecurringService` groups by
  `merchant`, and merchant reports group by merchant, so **a join does not merge recurring payments,
  Top merchants or the merchant report**. A saved recurring answer already knows several names and
  ids of one payee (`CategoryRule.payeeAliases`); it is left as it is. If customers expect more, that
  is a separate piece of work.
- Changing the order in which a category is suggested. The payee's saved category is read after the
  shared corpus (`CategorizationService`), so an earlier match still wins for a joined payee, as it does
  today for one key. The confirm wording in section 7 must not promise more than that.
- Re-sorting payments already sorted.
- Joining across customers.

Anti-goals (failure even if it technically works)
- One customer's join changing another customer's suggestions: a shared-corpus vote, AI understanding
  or AI suggestion read or saved under a key the bank did not print on that payment.
- A join changing a figure without the customer confirming it.
- An undo that leaves a saved answer lost or a payment under the wrong payee.
- A payment counted twice because both spellings are read and then added up.
- A screen that silently still shows two payees. Failing that way is safe, but a test must catch it.

## 3. How it works today

- `Transaction.counterpartyKey` is derived from the narration by `applyCounterpartyTyping` and by the
  backfill sweep. It is a pure function of the narration and the key rules.
- Per-customer data keyed on it: `user_counterparty_answers`, `user_merchant_category_resolution`
  (with a direction), `sender_inflow_rules`, `loan_entries.person_key`, `split_rules.sender_key` and
  `bill_payee_key`, `person_settings.person_key`.
- Data shared by all customers, keyed on it: `shared_merchant_category`,
  `counterparty_category_observation` (votes), `shared_merchant_category_ai_suggestion`,
  `merchant_understanding`.
- In-progress People work touches the same classes: Part 8 (`feature/people-part8`, V344, adds
  `person_settings.display_name` and `PersonNames`). `2026-11-28-people-relationships-design.md` on
  `feature/relationships` adds a tag to `person_settings` and pins a category per payee. Both must be
  re-read before PR 2.

## 4. Approaches considered

- **A. A list of joins, mapped when reading. Chosen by Sid.** "key 2 belongs to key 1" is one row;
  payments keep their own key. Undo deletes the row. Re-imports and the sweep cannot undo it by
  accident. Cost: every per-customer reader must map keys; a missed one shows two payees. A guard test
  pins that.
- B. A second, joined key column stored on payments. Simple searches. But every writer keeps two
  columns right, join and undo rewrite rows, and the six per-customer tables still need A's mapping.
- C. Overwrite `counterparty_key`. Fewest reader changes, but the shared corpus would read the joined
  key, which is the first anti-goal. Ruled out.

## 5. Data

One Flyway migration, next free version at build time (V344 is taken by Part 8's branch, so not that).

`payee_joins`
- `id`, `user_id` (FK to users, ON DELETE CASCADE, as `loan_entries`), `payee_key VARCHAR(200)`,
  `main_key VARCHAR(200)`, `who_type VARCHAR(32) NULL`, `created_at`, `updated_at`.
- UNIQUE (`user_id`, `payee_key`); CHECK `payee_key <> main_key`; index on (`user_id`, `main_key`).
- `who_type` holds the "who" answer given while joining (section 7). It lives here, not in
  `user_counterparty_answers`, so undo removes it and each key's own answer is untouched.

Rules
- A key has at most one main. Joins may chain (A to B, then B to C); reading follows the chain to its
  end, so undoing B to C leaves A joined to B.
- Writing a join is refused when it would make a loop, when either key fails `identifiesOnePayee`, or
  when either key has no live payment of that customer. Writers take the same per-user lock as
  `PeopleService.oneWriteAtATime`.
- Nothing is copied or moved in other tables when joining.
- `payee_joins` goes into Download My Data and `AccountPurgeSweepService`.
- A join or an undo must move the change-sync stamp, so phones refetch. Verify how `ChangeStampService`
  sees the new table when building; don't assume it does.

## 6. Reading: one helper

`PayeeJoins` is an immutable value loaded once per request, import or user (as `CounterpartyAnswers`
is), with an empty instance that changes nothing:
- `mainOf(key)`: the end of the chain, or the key itself. Null and blank come back unchanged.
- `keysOf(key)`: every key in the same group, including itself. Used for searches (`IN`).
- `same(a, b)`: both non-null and in one group.

Grouping and comparing use `mainOf`; looking rows or saved data up uses `keysOf`. Anything counted is
read once over the whole group, never per key and then added.

**Per customer, must map**
- People: `PeopleLedger`, `PeopleLedgerService`, `PeopleService`, `PeopleSuggestions`, `PeopleData`,
  person names (Part 8), the "already answered" item keys of Insights questions.
- `QuickSortService`, `UnknownPayees` (so both the "Tell us who" list and the card's count), the payee
  filter behind "See all" (`payeeKey` in the transaction search), `TransactionService.samePayeeRows`.
- `CounterpartyAnswerService` and every `CounterpartyAnswers` loader (`ImportService`,
  `StatementRefreshService`, `TransactionService`, the sweep).
- `UserMerchantCategoryResolutionService.resolveReadOnly`, `pin` and the cached-answer read, and
  `ResolutionIndex`. `CategorySuggestionSweepService` (`anyChosenByHandForPayee`,
  `deleteChosenAnswer`).
- `CategorizationService` and `FynCategorizationFallbackService` pass one key to both sides: the saved
  category is mapped, the shared corpus and AI get the bank's own key. This is the easiest place to
  break the first anti-goal.
- `InflowKindService`, `InflowReviewService`, `InflowChoices`, `InflowChoiceService`.
- `TransactionGroupingService`, `AiSortService` and `AiSortRunner` (grouping only),
  `AiInsightRowSheetBuilder`, `RecurringService.sharedWith`.
- The person key in a web or phone link: `GET /people/person` and the other person endpoints accept any
  key in the group and answer for the main one, so an old link or an older app keeps working.

**Shared by all customers, must keep the bank's own key**
- `SharedCorpusService.recordObservation` and its reads, `MerchantUnderstandingService`,
  `SharedMerchantCategoryAiSuggestion`.
- When AI is asked about a joined payee, the key and the narration sent down must come from the **same
  payment**. Passing the main key with another spelling's narration would save one shop's
  understanding under another key, for every customer. Only the per-customer saved category is mapped.

**Left alone on purpose:** `RuleEngineService` and `RecurringAnswerService` (saved recurring answers keep
their own aliases, section 2), `SharedCorpusRetentionSweepService`, and Download My Data, which exports
each row under the key it is saved with, plus the joins.

**Guard test.** A test in the style of `CounterpartyWiringTest` and Part 8's `PersonLabelGuardTest`
lists the only classes that may read `getCounterpartyKey()` or a `…CounterpartyKey…` repository method
without `PayeeJoins`, with a reason for each. A new reader fails the build until it is placed on one
side. A second test shows no shared-table class can see `PayeeJoins`.

## 7. Joining

Where
- Person page: "Same person as…".
- A payment (phone transaction sheet, web edit window), next to Change: "Same payee as…", for shops too.
  Not shown when the payment's key is not a clear one.
- The customer picks from their other clear-key payees, most recent first, with search, showing name
  and number of payments. Never the raw key. The payee picked becomes the main one.

Phone: the picker opens inside the sheet, not as a second native modal (stacked modals freeze iOS).

Confirm step. It says how many payments will be read as one payee, and lists what changes:
- **Who they are.** If the two do not show the same type, or have different saved answers, it asks
  "Who is this?" with the main payee's current type preselected. The choice is saved in `who_type`. "Not
  sure" saves nothing: the rows keep the types they have, and the rule below decides for new ones.
- **Remembered categories differ:** "For these payees Fynora will remember <category>." The main one's applies, per
  direction; where only one spelling has one, it applies to both.
- **A remembered money-in kind (for example Paid back) on one side:** it will apply to both, so income
  or balances can change. Where both have one, the main one's applies. Say the resulting income and
  balance change in rupees before the customer confirms.
- **Family:** if either was marked family, the joined person is family (as in Part 5).
- **Name (Part 8) and tag (relationships):** the main one's, else the other's.
- **Balances:** shows the joined balance before confirming. A joined balance can differ from the sum of
  the two, because paid-back money is capped at zero per person.

"Who" answer order for a row: the `who_type` given while joining its person (it covers every spelling,
the main key included; along the row's own chain the one nearest the main wins); else the main key's
saved answer; else the row's own key's saved answer; else another key's in the group (in key order); else
the automatic type.

On saving, stamp the resulting type on the group's live rows (flagged, as `stampCounterpartyAnswer`),
then reconcile once, as `CounterpartyAnswerService.answer` does. Rows already typed by hand under their
own key are restored on undo from their own saved answer. Nothing else on a payment is written.

## 8. While joined, and undo

While joined
- A new "who" answer or Change applies to the whole group: saved for every key in it, and `who_type` is
  cleared on the group's joins. "Use automatic" clears all of them.
- A category, money-in kind, family mark, name or tag saved while joined is saved for every key in the
  group; removing one removes it from every key.
- A loan entry or split rule made on a payment keeps that payment's own key, as today.
- A balance settled in cash, or let go without a payment, has no payment to belong to, so it is saved on
  the main key.

Undo: "Not the same person" / "Not the same payee", on both screens, beside the list of joined
spellings. Deletes one join.
- With nothing answered in between, everything reads exactly as before: types are re-derived for rows
  flagged by the join, from each key's own saved answer or else the narration. Reconcile once.
- Answers saved while joined stay on both.
- A cash settlement or let-go made while joined stays with the main payee, so the two balances can
  differ from before. The undo screen shows both resulting balances first and says why. It never
  refuses.
- A payment let go while joined stays with its own payment's key.

## 9. Key-rule changes (fix for "Who is this?")

Found while designing, traced in code, not reproduced: when the classifier version changes a row's key,
`CounterpartyBackfillSweepService` carries `sender_inflow_rules` and
`user_merchant_category_resolution` to the new key and nothing else.
- `findRowsNeedingCounterpartyTyping` skips customer-typed rows, so they keep the old key while new
  payments get the new one. The saved answer stays on the old key, so the customer is asked again. This
  breaks an anti-goal of the approved "Who is this?" design.
- `loan_entries`, `split_rules` and `person_settings` are not carried, so a person can split in two.

Fix
- Customer-typed rows are re-keyed and re-versioned too, keeping their type and flag.
- Saved answers and person settings are copied to the new key unless it has its own, as the two existing
  carries do.
- A loan entry with a payment follows that payment's new key.
- Split rules, loan entries without a payment, and joins (both columns) move to the new key when the old
  key has no live rows left (the sweep never re-keys a deleted row, so counting those would mean never
  moving). If a move would make a join loop or join a key to
  itself, the join is dropped: the key rule has made the two one payee. Its `who_type`, if any, is then
  saved as that key's answer unless it has one.
- One old key splitting into two new ones leaves those rows where they are until the last row moves;
  then they go to whichever of that pass's new keys has the most live rows, ties to the smaller key. Not exact, and logged by count
  only.
- Only clear keys receive anything, and nothing is copied or moved from a key that mixes strangers.
- Found while building PR 1: saved recurring answers (`category_rules.payee_aliases`) and answered
  Insights questions (`insight_acknowledgements.item_key`) hold payee keys too, and are carried.
- Accepted: an answer reset on the new key while old-key rows still wait can be copied back by the same
  drain (as the two existing carries could). And an old key whose last row moves to a weak key, in a
  later pass than its others, leaves its cash lines behind.
- A payment imported between the rule change and the sweep already has the new key and the automatic
  type. When an answer is carried, that key's rows are stamped with it.
- Saving an edit whose narration did not change no longer re-derives the key (`TransactionService.update`
  does today), or an edit in that window would drop the customer's answer.

This has to be merged before the next `CounterpartyClassifier.VERSION` bump. A test fails if a table
with a per-customer payee key is not in the sweep's list.

## 10. Privacy

Joins are per customer and never read across customers. Logs carry counts and ids, never keys, names or
narrations (a key contains a name or a UPI id). Synthetic fixtures only. The admin portal does not show
joins in v1.

## 11. Order and release

| PR | What | Waits for |
|----|------|-----------|
| 1 | Section 9 fix, without joins | Nothing |
| 2 | Table, helper, guard test (readers PR 3 will map listed as pending), endpoints, People, person page (web and phone) | Part 8 merged |
| 3 | Quick sort, "who" answers and the stamping in section 7, remembered categories, money-in kinds, the rest; "Same payee as…" on a payment (web and phone) | PR 2 |

- Joins are not offered to customers after PR 2 alone: the buttons stay off until PR 3, or People would
  say "one person" while Quick sort asks about two. The switch is a server flag on the person response,
  so no phone build is needed to turn it on.
- This moves one of Part 5's tools earlier than the People design's order (after Part 8, before Parts 9,
  10, 4 and 11). The rest of that order is unchanged.
- Phone parts are JavaScript only and ship with the next store build. New response fields are optional.

## 12. Verification

- Backend: full `verify`. Integration tests join, import a statement with both spellings, re-run the
  sweep after a forced version bump, refresh a statement, undo, and compare Reports totals, balances,
  types and saved data at value level with the state before. Exact equality.
- The join-and-undo scenario is repeated with each kind of saved data on one side, then on both, and
  with a chain of three keys undone in both orders.
- Cross-customer: two customers, one joins; every shared table is identical before and after the join,
  a category change and an AI sort.
- No join saved: every existing test passes unchanged, and the number of queries grows by at most one
  per request or import.
- Tap-through on web and the iOS simulator against a local backend. Android with the store build.
- Two to four weeks after release: joins per customer, joins undone, and re-run of the split count.

## 13. Left to the builder

Endpoint and field names, how the helper is passed (argument or request-scoped), whether the "IN"
searches need an index change, exact wording within section 7, and test layout.

## 14. Calls made by the designer, not by Sid

- The payee picked becomes the main one.
- The "who" question appears only when the two differ, and its answer is kept on the join.
- A remembered money-in kind spreads to the joined payee, with the rupee change shown first.
- Answers saved while joined stay on both after undo; cash settlements stay with the main payee.
- The buttons stay off until PR 3.
- Recurring payments and merchant reports are out (section 2).
- The admin portal does not show joins.
