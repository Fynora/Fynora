# People Part 3: Paying Back What You Borrowed — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A user who owes someone can record paying them back (`REPAID`), be asked about it in Insights, and settle in cash from either side.

**Architecture:** The ledger learns two mirror rules: `REPAID` moves a balance the user owes toward zero (as `PAID_BACK` does for one they are owed), and a cash settle can close either side. The cash settle's side is stored as a boolean on the entry, so the timeline still reads `CASH_SETTLED` for older apps. Two new Insights questions (`REPAY_CHECK`, `SETTLE_OWED`) are sent only to apps that ask for them, because older apps crash on a kind they don't know.

**Tech Stack:** Spring Boot + Flyway + Postgres, React + Vitest (`frontend/`), React Native + Jest (`mobile/`).

**Spec:** `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md`, Part 3 (P4), §10.

## Global Constraints

- Older installed apps: new fields optional, endpoints keep their shape. **Older apps must never receive a suggestion kind they don't know:** in both apps `PeopleQuestion` / `PeopleLookAtRow` switch on `kind` with no default, so `choices.map` throws on an unknown kind and takes down Insights.
- "They let it go" for a debt the user owes is not included (D2).
- Ledger rule (spec): `REPAID` mirrors `PAID_BACK`. It moves a balance the user owes toward zero, and past zero the excess counts the other way. With nothing owed it does not touch the balance. The payment still leaves spending.
- Migration takes the next free Flyway version after fetching main at build time (V341 at planning; renumbered V342 because open PR #2663 took V341).
- Web and phone change together. Phone changes are JavaScript only.
- Figures verified at value level: borrow → repay → balance and spending before/after; settle in cash when owing.
- Commit scopes: backend / web / mobile / shared. Subjects lower-case. No AI trailer.

## Review Focus

1. A repayment larger than what is owed flips the balance (the user is now owed the excess), as `PAID_BACK` does in reverse (Task 1 `repaidPastWhatIsOwedFlipsTheBalance`).
2. `REPAID` with nothing owed changes no balance, but the payment still leaves spending (Task 1 `repaidWithNothingOwedLeavesTheBalanceAlone`; Task 2 IT checks month spend).
3. An older app must get none of the new kinds, from `/people/suggestions` without `also` or from `/look-at` (Task 3 `newKindsOnlyWhenAsked`; Task 3 controller IT).
4. "Got it" on a new kind must save. The acknowledgement table's CHECK constraint and both DTO patterns list the kinds (Task 3 IT acknowledges `REPAY_CHECK` and `SETTLE_OWED`).
5. A row with a `LENT` or `REPAID` answer shows neither Lent nor Paid them back, only the answer and its Undo. Otherwise the row offers to overwrite one with the other (Task 5 and 6 tests).

---

### Task 1: Ledger rules (backend)

**Files:**
- Create: `backend/src/main/resources/db/migration/V342__loan_entry_cash_side_and_repay_kinds.sql`
- Modify: `backend/src/main/java/com/finora/entity/LoanEntry.java`, `backend/src/main/java/com/finora/people/PeopleLedger.java`, `backend/src/main/java/com/finora/people/PeopleData.java` (export gains `cashFromUser`)
- Test: `backend/src/test/java/com/finora/people/PeopleLedgerTest.java`

**Interfaces:**
- Produces: `loan_entries.cash_from_user BOOLEAN NOT NULL DEFAULT FALSE`; `LoanEntry.isCashFromUser()` / `setCashFromUser(boolean)`. The migration also re-creates `insight_acknowledgements_kind_check` with `'REPAY_CHECK', 'SETTLE_OWED'` added.
- Ledger caps: `REPAID` → new `Cap.WHILE_OWING`: skipped when total ≥ 0, else applied in full. `CASH_SETTLED` with `cashFromUser` → signed `+amount`, new `Cap.UP_TO_ZERO`: skipped when total ≥ 0, else `min(amount, -total)`.

- [ ] **Step 1: Write failing `PeopleLedgerTest` tests:**
  - `repaidMovesWhatTheUserOwesTowardZero`: BORROWED 500 then REPAID 300 → owedToUser −200.
  - `repaidPastWhatIsOwedFlipsTheBalance`: BORROWED 500, REPAID 700 → +200.
  - `repaidWithNothingOwedLeavesTheBalanceAlone`: REPAID 400 alone → no balance; the bill is in `droppedIds()`.
  - `cashFromUserClosesWhatTheUserOwes`: BORROWED 500, CASH_SETTLED 500 with `cashFromUser` → no balance.
  - `cashFromUserNeverCrossesZero`: BORROWED 500, CASH_SETTLED 800 with `cashFromUser` → no balance (not +300).
  - `cashFromUserIgnoredWhenNothingOwed`: LENT 500, CASH_SETTLED 200 with `cashFromUser` → +500.
- [ ] **Step 2: Run** `./mvnw -q test -Dtest=PeopleLedgerTest`; expect compile failure, then FAIL once `setCashFromUser` exists.
- [ ] **Step 3: Implement** the migration, the entity field and the two caps. Leave `signed()` as is for REPAID (+). For the cash side, negate the sign when `cashFromUser`.
- [ ] **Step 4: Run, expect PASS**, plus the whole `PeopleLedgerTest`.
- [ ] **Step 5: Commit** `feat(backend): the ledger moves what the user owes when they repay or settle in cash`

### Task 2: Settle either side, and the row knows the balance (backend)

**Files:**
- Modify: `PeopleService.java` (`settle`, `paymentPeople`), `PeopleDtos.java` (`PaymentPeopleDto` gains `BigDecimal owedToUser`)
- Test: `PeopleServiceIT.java`, `controller/PeopleControllerIT.java`

**Interfaces:**
- `settle(CASH)`: balance > 0 → as today. Balance < 0 → saves `CASH_SETTLED`, amount `|balance|`, `cashFromUser = true`. Zero or none → `PEOPLE_NOTHING_OWED`. `settle(LET_GO)` with balance ≤ 0 → `PEOPLE_NOTHING_OWED` (D2).
- `PaymentPeopleDto(boolean trackable, PersonRefDto person, EntryDto answer, BigDecimal shared, BigDecimal owedToUser)`: the person's balance, or 0 when untrackable or none.

- [ ] **Step 1: Write failing ITs:**
  - `borrowThenRepayClosesTheBalanceAndRepayingIsNotSpending`: credit 500 BORROWED → owed −500; bill 500 REPAID → people empty; month spend unchanged by the bill.
  - `settleInCashWhenTheUserOwesClosesIt`: BORROWED 500, settle CASH → people empty; the timeline has CASH_SETTLED 500.
  - `letGoWhenTheUserOwesIsRefused`: BORROWED 500, settle LET_GO → `PEOPLE_NOTHING_OWED`.
  - `undoCashFromUserReopensWhatTheUserOwes`: delete that entry → owed −500.
  - `paymentPeopleSaysWhatThePersonIsOwed`: after BORROWED 500, a bill to that person → `owedToUser` −500.
  - Controller: `settleCashWhenOwingOverHttp` returns 2xx, and `/transactions/{id}` JSON has `owedToUser`.
- [ ] **Step 2: Run** `./mvnw verify -Dit.test='People*IT' -Dtest=none -Dsurefire.failIfNoSpecifiedTests=false`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(backend): settle in cash from either side; the payment row knows the balance`

### Task 3: Insights asks about repaying, only when the app asks for it (backend)

**Files:**
- Modify: `PeopleSuggestions.java` (`Input` gains `Set<String> also`; `KINDS` adds the two new kinds), `PeopleService.suggestions(UUID, Set<String> also)` (the old one-argument form passes an empty set, so `LookAtService` gets no new kinds), `PeopleController` (`@RequestParam(required=false) Set<String> also`, keeping only `REPAY_CHECK` and `SETTLE_OWED`), `InsightAcknowledgementDto` and `AiInsightDtos.WhyRequest` patterns
- Test: `PeopleSuggestionsTest.java`, `PeopleControllerIT.java`

**Interfaces:**
- `REPAY_CHECK`: a bill to an identifiable, non-family person whose balance is < 0, unanswered, not dropped, no shares, within `ASK_WITHIN_DAYS`, fewer than 3 months paid, not filed under a spending category the user chose. `owed` = `-balance`. Asked in place of `LENT_CHECK` for that bill when `also` has `REPAY_CHECK`. Shares the `MAX_LENT_CHECKS` cap.
- `SETTLE_OWED`: a person with balance < 0, `since` ≥ `SETTLE_AFTER_DAYS` ago, not family. Ack key as SETTLE. `owed` = `-balance`.

- [ ] **Step 1: Write failing `PeopleSuggestionsTest` tests:** `repayCheckReplacesLentCheckWhenTheUserOwes`; `newKindsOnlyWhenAsked` (same input, empty `also` → a LENT_CHECK and no SETTLE_OWED); `settleOwedAfterTheWait`; `noRepayCheckForFamily`.
- [ ] **Step 2: Controller IT** `newKindsOnlyForAnAppThatAsks`: without `also` → no new kinds, with `also=REPAY_CHECK,SETTLE_OWED` → present. Then POST `/insights/acknowledgements` with kind `REPAY_CHECK` and with `SETTLE_OWED` → 2xx.
- [ ] **Step 3: Run, expect FAIL. Step 4: implement. Step 5: run, expect PASS.**
- [ ] **Step 6: Commit** `feat(backend): ask about repaying a person the user owes, for apps that ask`

### Task 4: Types

- [ ] Regenerate `openapi.json` and the three `generated-types.ts` files (the Part 2 script). In both `endpoints.ts`:
  - `PaymentPeople.owedToUser?: number`;
  - the suggestion kind union adds `'REPAY_CHECK' | 'SETTLE_OWED'`;
  - `peopleApi.suggestions()` always sends `params: { also: 'REPAY_CHECK,SETTLE_OWED' }`. Every caller shares the `['people','suggestions']` cache, so they all must ask the same way.
- [ ] Commit with Task 5.

### Task 5: Web

**Files:** `frontend/src/components/people/PeopleModal.tsx` (+test), `frontend/src/components/people/PeopleQuestion.tsx` (+test), `frontend/src/api/endpoints.ts`

- [ ] **Failing tests:**
  - row: a payment to a person the user owes (`owedToUser: -500`) offers `Paid them back`, calling `addEntry(id, 'REPAID')`, and no `Lent`;
  - row: an answer of LENT or REPAID shows neither loan button;
  - row: owed ≥ 0 still offers Lent;
  - question: REPAY_CHECK reads `₹500 to Priya on 3 Oct.` / `Paying back what you borrowed? You owe Priya ₹500.`, and `Yes, paid back` calls `addEntry(txnId, 'REPAID')`;
  - question: SETTLE_OWED reads `You owe Priya ₹500, 20 days.` with `Paid them in cash` (`settle(key, 'CASH')`) and `Keep it open` (got it);
  - `peopleApi.suggestions` sends `also`.
- [ ] Implement, run `vitest run` on those files, commit `feat(web): pay back what you borrowed, and settle what you owe`.

### Task 6: Phone

Same as Task 5 in `mobile/src/components/people/PeopleTransactionSection.tsx` and `mobile/src/components/insights/PeopleLookAtRow.tsx` (+tests), with the same copy. Commit `feat(mobile): pay back what you borrowed, and settle what you owe`.

### Task 7: Full verification

- [ ] Backend `./mvnw verify`, web `vitest run` + `tsc -b` + lint, phone `jest` + `tsc` + lint, admin `tsc`, OpenAPI drift clean, `check-fixture-hygiene.sh --each`.
- [ ] Self-review the whole diff for bugs and gaps (no agents).
