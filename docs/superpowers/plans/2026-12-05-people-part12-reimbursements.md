# People Part 12: Office reimbursements — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (Native, inline). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Mark a bill "Reimbursable". The employer owes it, the bill is out of spending while waiting, a payout (or part of a salary credit) closes it, and "Not reimbursed" puts it back into spending.

**Architecture:** A reimbursable bill is a 7a split with a flag (`bill_splits.reimburse`) and exactly one part, the employer's.
- **Whole bill:** mode PARTS with `userParts = 0` and the employer on 1 part, so a repeat re-divides the new amount.
- **Typed amount:** mode AMOUNT.

`PeopleLedger` lowers the bill as for any part, but a reimbursement part opens no person balance. A payout from a credit takes only the paid amount off that credit's income, through `RefundNetting.reportableAmount`.

**Tech Stack:** Spring Boot / JPA / Flyway, React + React Query (web), React Native (phone).

**Spec:** `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md` §7 Part 12 (and §10).

## Global Constraints

- **Sid's decisions, 2026-12-05:**
  - **Employer kept out of People:** no list entry, balance, person page or settle question. A waiting reimbursement shows on the bill ("Reimbursable · waiting ₹2,400") and as a line in Coming up.
  - **Not mixed:** a bill is either split with friends or reimbursable, not both.
  - **Payout picker:** any plain credit dated from 14 days before the bill to 180 days after, salary included. Part of a credit can be taken by typing the amount.
  - **Repeat every month** works on reimbursable bills.
- **Already decided:**
  - D8: out of spending while waiting.
  - D7: "Not reimbursed" returns the amount to the bill's own category.
  - D9: wording stands.
- **Older apps:**
  - New fields are optional.
  - An older app opening a reimbursable bill sees an ordinary one-part split. It cannot edit the split into a friends split: the server refuses that (see Task 3).
- **Next migration: V359.** V357 (#2746) and V358 (#2747) are taken by open PRs. Re-check `origin/main` and open PRs before pushing.
- **Commits:** commitlint scope `shared`, header ≤100 chars, no AI attribution.

## Review Focus

1. **A salary credit pays part of a reimbursement.** Income drops by that amount only, on every screen: Dashboard, Reports, Analytics and Insights. The credit is not dropped and its reading is not changed to PAID_BACK.
2. **A credit used entirely as a payout:** dropped from income, as a split part's credit is today.
3. **The employer never appears as a person:**
   - No People balance, person page or SETTLE / SETTLE_OWED question.
   - No PART_CHECK suggestion.
   - Not in the "Add someone" list, even when typed in.
4. **Editing:**
   - A reimbursable split cannot be saved as a friends split, nor a friends split as reimbursable, while any payment is on it.
   - Undo clears it fully.
5. **A repeat of a whole-bill reimbursement:** a later bill of a new amount is reimbursable for its whole amount. A typed-amount repeat that doesn't fit asks REPEAT_CHECK, as 7c does.

---

### Task 1: Migration and flag

**Files:**
- `V359__reimbursable_splits.sql`: add `bill_splits.reimburse BOOLEAN NOT NULL DEFAULT FALSE` and `split_repeats.reimburse BOOLEAN NOT NULL DEFAULT FALSE`.
- Entities `BillSplit`, `SplitRepeat`: add the fields.
- `PeopleData`: the export carries the fields.

**Steps:**
- [ ] Extend the PeopleData export IT to assert `reimburse` round-trips. Watch it fail.
- [ ] Add the migration and the entity fields. Watch the IT pass. Commit.

### Task 2: Ledger — no balance, net the payout off income

**Files:** `PeopleLedger`, `PeopleLedgerService` (SplitView gains `reimburse`), `RefundNetting`, `ReportRows`, `FlowTotals` (if needed). Tests: `PeopleLedgerTest`, `RefundNettingTest`.

**Interfaces (produced):**
- `PeopleLedger.SplitView(UUID billId, List<PartView> parts, boolean reimburse)`. Keep the old constructor with `reimburse = false`.
- `Map<UUID, BigDecimal> PeopleLedger.incomeTakenByCredit()`: credit id to the amount of it that paid reimbursements, only for credits not wholly used.
- `List<PeopleLedger.Waiting> PeopleLedger.waitingReimbursements()`, where `Waiting(UUID partId, UUID billId, String employerKey, LocalDate billDate, BigDecimal left)`.
- `RefundNetting withIncomeTaken(Map<UUID, BigDecimal>)`. `reportableAmount` on an INCOME row returns the amount less that figure, floored at 0.

**Behaviour:**
- **A reimbursement part:**
  - Capped and lowers the bill exactly like a part (`splitLowered`, `partStatus`).
  - Adds no `Event`, so there is no balance, no openParts and no person-page interplay.
  - Its payments add to `splitPaidByCredit`, so `usedFromCredit` is right.
- **A credit used by reimbursement payments:**
  - Used in full (reimbursements plus anything else): dropped, decision PAID_BACK, as today.
  - Otherwise: not dropped, no decision; the amount goes to `incomeTakenByCredit`.
- **`ReportRows.netting`:** adds `withIncomeTaken(ledger.incomeTakenByCredit())`.

**Tests:**
- **Ledger:**
  - Bill 2,400 reimbursable whole: shared = 2,400, no balance for the employer, waiting = [2,400].
  - Salary 80,000 pays 2,400: salary not dropped, `incomeTakenByCredit` = 2,400, bill still lowered by 2,400, waiting = [].
  - A payout of exactly 2,400: dropped.
  - Let go (not reimbursed): shared = 0, waiting = [].
- **RefundNetting:** an INCOME row with 2,400 taken reports 77,600; taken over the amount reports 0.

- [ ] RED, then GREEN, then commit.

### Task 3: Service and API

**Files:** `BillSplitService`, `PeopleDtos`, `PeopleController`, `PeopleService` (payer list), `ErrorCode`. Tests: `BillSplitIT` (new cases), `ReimbursementIT`.

**Request and response:**
- `SplitRequest` gains `Boolean reimburse`. When it is true:
  - Exactly one part, else VALIDATION_ERROR.
  - Mode is AMOUNT, or PARTS with `userParts = 0` and part `parts = 1`.
  - The person is a known payer key or a new name.
- `SplitDto` gains `Boolean reimburse`.

**Editing:**
- Switching a split between reimbursable and friends while any part has a payment: new code `PEOPLE_SPLIT_KIND_PAID`, "Undo the payment first to change this."
- A request without `reimburse` (an older app) on a reimbursable split keeps `reimburse = true` and must still pass the one-part rule. A second part is refused with VALIDATION_ERROR.

**Payout and payers:**
- `credits(partId)` on a reimbursement part:
  - Window: bill −14 to +180 days.
  - Ordered by suggested first: the employer's credits within ±14 days of the bill when the credit's left ≥ the part's left; then the employer's other credits; then newest.
- `GET /people/payers`: senders of the user's plain credits, any kind (a company too), with label and last date.
  - Salary-category senders first, then by count; at most 20.
  - Used for the employer picker. Typed-in employers are made with `newTypedPerson`.
- **Typed-in employers:** `PeopleService` keeps reimbursement-only typed keys out of "Add someone". The filter is keys whose every part is on a reimbursable split and that have no loan entry or share.

**Questions and Coming up:**
- `PeopleSuggestionsResult` gains `waitingReimbursements: List<WaitingDto(partId, billId, employerLabel, billLabel, billDate, left)>`.
- SETTLE / PART_CHECK never mention a reimbursement. This comes from the ledger: no Event and no openPart.

**Tests (IT, real server):**
- Save whole-bill reimbursable: Reports spending for the month is down by 2,400, and income is unchanged.
- Pay from a salary credit of 80,000 with amount 2,400: income is 77,600, and the waiting list is empty.
- Not reimbursed: spending is back up, in the bill's own category.
- Undo: everything is back as before.
- The employer is not in `/people` balances, nor in the suggestions.
- Switching the kind with a payment on: refused with `PEOPLE_SPLIT_KIND_PAID`.
- An older-app request (no `reimburse`) with 2 parts on a reimbursable split: refused.

- [ ] RED, then GREEN, then regenerate OpenAPI types (frontend, mobile, admin-portal), then commit.

### Task 4: Repeat every month (7c)

**Files:** `SplitRepeatService`, `SplitRepeatIT`.

- `fromSplit` copies `reimburse`. `apply` saves each new split with it.
- **Tests:**
  - A whole-bill repeat on a later bill of 2,600 gives a reimbursable split of 2,600.
  - A typed 2,400 repeat on a 2,000 bill is DIDNT_FIT.
- [ ] RED, then GREEN, then commit.

### Task 5: Web

**Files:** `SplitBillModal.tsx` (+ test), `PeopleModal.tsx` (+ test), `WithPeopleCard.tsx` (+ test), `lib/people.ts`, `api/endpoints.ts`.

**Split screen:** a "Reimbursable" option beside Equally / By amount / By parts, shown when the server sends `reimburse` (not undefined). Choosing it shows:
- "Who pays you back?": a picker from `/people/payers`, plus "Someone else" (typed name).
- "The whole bill" (default) or "Part of it", which takes a typed amount.
- "Repeat every month".

**Bill summary:**
- Waiting: "Reimbursable · waiting ₹2,400", with Edit, Mark paid (opens the payout list) and Not reimbursed.
- Paid: "Reimbursed ₹2,400".

**Coming up:** lines like "Acme's reimbursement · Taxi, 4 Nov · ₹2,400 waiting".

**Wording:** "Not reimbursed" confirms "₹2,400 goes back into your spending in Travel."

- [ ] Tests first for each, then the code. Then tsc and lint.

### Task 6: Phone

**Files:** `SplitBillSheet.tsx`, `PeopleTransactionSection.tsx`, `insightsFeed.ts` / Coming up, each with an RNTL test.

- Same as web.
- [ ] Tests first, then the code. Then tsc and lint.

### Task 7: Verify

- Backend `./mvnw verify`, the web and phone suites, and tsc and lint in all three apps.
- **Value check:** for a test user, Reports totals before and after the spec §10 scenario "reimbursement paid and not paid".
  - A salary of 80,000 carries 2,400.
  - Expected: spending −2,400, and income −2,400 only once paid.
- Tap through on the local stack in Chrome and on the iPhone simulator (Metro without CI=1).
