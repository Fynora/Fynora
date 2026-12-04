# People Part 7a: Split a bill (equally, by amount, by parts) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From any plain bill, the user splits it among people (equally, by amount or by parts). Saving lowers their spending straight away. Each person's part shows as paid or waiting, can be marked paid with a credit or cash, can be let go, and the whole split can be edited or undone.

**Architecture:** Three new tables: `bill_splits`, `split_parts` and `split_payments`. `PeopleLedger.build` reads them beside shares and loan entries. A part lowers the bill (it goes into `sharedByBillId`) and raises the person's balance on the bill's date. A payment closes the part: its credit is dropped from income with a PAID_BACK reading, and the balance goes down. Nothing is copied into a figure. `PeopleService` gets split endpoints under `/api/v1/people`. The web `PeopleModal` and the phone `PeopleTransactionSection` gain "Split this", which opens a Split screen.

**Tech Stack:**
- Java 25, Spring Boot, Flyway, Postgres.
- React with react-query (web, Vitest).
- React Native / Expo (phone, Jest).

**Spec:** `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md` §6 Part 7 and §10, plus Sid's decisions of 12-04:
- Part 7 ships as 3 PRs, and this is 7a.
- A split bill reopens filled in, and Save replaces its parts:
  - no part may go below what that person has already paid;
  - removing a person who has paid is refused, with a reason.
- "Add someone" can type a new name, with the same-name hint from Part 5.

7b (suggesting that a credit pays a part) and 7c (Repeat every month, and Coming up) are out of scope.

## Global Constraints

- **Older apps:** new fields are optional and existing endpoints keep their shape.
  - The person timeline shows split items under existing kinds: a part reads as `LENT` and a payment as `PAID_BACK`, with `entryId` null.
  - A new optional `splitBillId` lets new apps word these items differently. An older app shows "You lent ₹X" and "Paid back ₹X", which is true.
- **Names:** labels come only from `PersonNames`, and `PersonLabelGuardTest` must stay green.
- **Person keys:**
  - Every key goes through `PersonKeys` and `PayeeJoins.mainOf`.
  - `PayeeKeyCarry` carries `split_parts.person_key` when a key is replaced.
- **Tables and their wiring:**
  - Migration `V353__bill_splits.sql`. Re-check that this is the next free version against origin/main before committing.
  - The new tables join `PeopleData` (purge and export), the `ChangeStampService` stamp and `PayeeKeyCarry`.
- **Rounding:** paise left over from dividing go to the user's share, never to a person.
- **Which bills:** only a plain bill (`PeopleLedger.isBill`) can be split. A bill with a loan answer (LENT/REPAID/LET_GO entry) cannot be split, and a split bill cannot take a LENT answer.
- **Total:** shares and parts together never exceed the bill. Explicit shares are counted first; parts are capped at read time in position order.
- **Platforms:** web and phone change together. The phone change is JavaScript only.
- **Commits:** scope `shared`, lowercase subject, header of 100 characters or fewer, and no AI trailer.
- **Node:** use `npx -y node@22`.
  - Phone jest runs with `NODE_OPTIONS=--experimental-vm-modules`.

## Review Focus

1. **A split bill that is also partly linked as a share.** The parts plus the share must never lower the bill past zero. The user's share is shown as the bill minus both.
2. **A credit that pays a part and is also linked as a share, or has a loan entry.** Its used amount counts both, the leftover question still asks about the rest, and it is never counted twice.
3. **Editing a split after a payment.**
   - The paid person's part can't drop below what they paid.
   - A paid person can't be removed (TXN_034).
   - Moving to a mode that recomputes the amounts still respects both rules.
4. **Undo after a partial payment and a let-go.** Every part, payment and let-go goes, the bill is back to full, and the credit is unanswered again (no `creditDecision`, not dropped).
5. **The bill or credit row goes away** (a re-upload marks it superseded or duplicate). The split and its payments vanish from every figure, with no orphan balance.

---

### Task 1: Tables, entities, repositories, purge/export/stamp/carry

**Files:**
- Create: `backend/src/main/resources/db/migration/V353__bill_splits.sql`
- Create: `backend/src/main/java/com/finora/entity/{BillSplit,SplitPart,SplitPayment}.java`
- Create: `backend/src/main/java/com/finora/repository/{BillSplitRepository,SplitPartRepository,SplitPaymentRepository}.java`
- Modify:
  - `people/PeopleData.java`: delete these rows; export them as `splits` in `PeopleExport`, counted in `size()`.
  - `service/ChangeStampService.java`: add the three tables.
  - `service/PayeeKeyCarry.java`: carry `split_parts.person_key`.
- Test:
  - `DataExportServiceTest`: the purge-to-export guard.
  - The existing `ChangeStampService` and `PayeeKeyCarry` ITs: add one case each.

**Schema (decided here):**

```sql
CREATE TABLE bill_splits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bill_txn_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  mode VARCHAR(10) NOT NULL CHECK (mode IN ('EQUAL','AMOUNT','PARTS')),
  user_parts INT CHECK (user_parts IS NULL OR user_parts >= 0),   -- PARTS only; EQUAL: user always 1
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (bill_txn_id));
CREATE TABLE split_parts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  split_id UUID NOT NULL REFERENCES bill_splits(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  person_key VARCHAR(200) NOT NULL, position INT NOT NULL,
  amount NUMERIC(15,2) NOT NULL CHECK (amount > 0), parts INT CHECK (parts IS NULL OR parts > 0),
  let_go_at TIMESTAMPTZ,
  UNIQUE (split_id, person_key));
CREATE TABLE split_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  part_id UUID NOT NULL REFERENCES split_parts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credit_txn_id UUID REFERENCES transactions(id) ON DELETE CASCADE,  -- null: paid in cash
  amount NUMERIC(15,2) NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (part_id, credit_txn_id));
-- indexes on user_id for all three; split_payments(credit_txn_id)
```

- [ ] Add a guard case to `DataExportServiceTest` and run it. Expected: FAIL, because `PeopleData` does not export splits yet.
- [ ] Write the migration, entities, repositories and `PeopleData` changes. Run `DataExportServiceTest` again. Expected: PASS.
- [ ] Add the stamp IT case (adding a split part changes the stamp) and the carry IT case (a part's key follows a carry). Watch both fail, then implement and watch them pass.
- [ ] Commit `feat(shared): tables for splitting a bill among people`.

### Task 2: The ledger reads splits

**Files:**
- Modify: `people/PeopleLedger.java`, plus the `build(...)` overload taking `Collection<SplitView>`. `PeopleLedgerService` loads the splits.
- Test: `PeopleLedgerTest`.

**Interfaces:**
- Produces:
  - `record SplitView(UUID splitId, UUID billId, List<PartView> parts)`
  - `record PartView(UUID partId, String personKey, int position, BigDecimal amount, boolean letGo, List<PayView> payments)`
  - `record PayView(UUID creditId /*nullable*/, BigDecimal amount, LocalDate cashDay)`
- Produces: ledger accessors.
  - `Map<UUID, PartStatus> partStatus()`, where `PartStatus(BigDecimal counted, BigDecimal paid, BigDecimal left)`. `counted` is what the part lowers the bill by; `left = counted - paid`.
  - `BigDecimal splitPaidFromCredit(UUID creditId)`.
  - `BigDecimal usedFromCredit(UUID creditId)`, which is shares plus split payments.
- The existing `build` overloads pass an empty list.

**Rules (the spec's core rule):**
1. **Order.** Explicit shares run first, as today. Then, for each split on a live plain bill, parts are taken in `position` order. Each part's `counted` is `min(amount, bill left)`.
2. **Let-go part.** `counted` is `min(paid, amount)`, so the unpaid rest returns to the user's share in the bill's own category.
3. **Effect of a part.** Add `counted` to `shared[billId]`. Add an Event of `+counted` for `mainOf(personKey)`, dated the bill's date, with Cap NONE, kind `LENT`, and txnId = the bill.
4. **Payment.**
   - The amount is `min(pay.amount, credit amount − usedFromCredit so far, part left)`. A cash payment has no credit cap and is dated `cashDay`.
   - It adds an Event of `−amount`, Cap NONE, kind `PAID_BACK`, with txnId = the credit, or null for cash.
   - The credit goes into `dropped`, and `decisions[credit] = PAID_BACK` unless already decided.
   - A credit that is not live or not plain drops out, and so does its payment.
5. **Callers.** Callers that measure what a credit has left switch from `sharedFromCredit` to `usedFromCredit`: `PeopleService` link capacity, `linkable`, `entryAmount` (PAID_BACK/BORROWED leftover), and `PeopleSuggestions` LEFTOVER_CHECK. Grep every `sharedFromCredit(` caller and decide each one. Ledger this as a ruling.
6. **Answered credits.** A credit with split payments is "answered" for split rules and the repayment rule, so neither reads it again.

Tests, each written first and watched fail:
- `aSplitLowersTheBillAndRaisesEachBalance`: ₹3,000 bill; Rahul ₹1,200 and Priya ₹800. Expect shared = 2,000, Rahul +1,200 and Priya +800, both dated the bill's date.
- `aPaymentClosesItsPartAndLeavesIncome`: Rahul pays ₹1,200. His balance is absent (zero), the credit is in `droppedIds` with decision PAID_BACK, and shared stays 2,000 (not 3,200).
- `payingLessLeavesTheRestOwed`: a ₹1,000 payment leaves Rahul owing +200. `partStatus.left` = 200.
- `payingMoreUsesOnlyThePart_restIsLeftover`: a ₹1,500 credit gives `splitPaidFromCredit` = 1,200 and `usedFromCredit` = 1,200.
- `letGoReturnsTheUnpaidRestToTheBill`: Priya is let go with ₹300 paid. Shared becomes 1,200 + 300, and Priya's balance is zero.
- `partsNeverPassTheBillAfterShares`: a ₹1,000 explicit share plus ₹2,500 of parts on a ₹3,000 bill. The first part is counted at 2,000 and the next at 0. The bill is never below zero.
- `aGoneBillOrCreditTakesItsSplitWithIt`: a superseded bill gives no balance and no shared amount; a superseded credit makes its payment vanish.
- `cashPaymentClosesThePart`.
- [ ] Run `PeopleLedgerTest` and every existing ledger test. Expected: all pass.
- [ ] Commit `feat(shared): splits lower the bill and open each person's part`.

### Task 3: Split endpoints

**Files:**
- Modify: `PeopleService.java`, `PeopleController.java`, `PeopleDtos.java`, `exception/ErrorCode.java`.
- Test: create `backend/src/test/java/com/finora/people/BillSplitIT.java`.

**Interfaces:**
- `GET /people/bills/{billId}/split` returns `SplitDto`.
  - `SplitDto(UUID billId, BigDecimal billAmount, BigDecimal available, String mode, Integer userParts, BigDecimal yourShare, List<PartDto> parts, boolean canSplit, String cannotSplitReason)`.
  - `available` is the bill minus explicit shares.
  - `parts` is empty when the bill is not split.
  - `PartDto(UUID partId, String personKey, String label, BigDecimal amount, Integer parts, BigDecimal paid, BigDecimal left, boolean letGo, List<PartPaymentDto> payments)`.
  - `PartPaymentDto(UUID creditId, LocalDate date, BigDecimal amount)`.
- `PUT /people/bills/{billId}/split` takes `SplitRequest(@NotNull Mode mode, Integer userParts, @Size(min=1,max=20) List<PartRequest> parts)` and returns `SplitDto`.
  - `PartRequest(String personKey, String newName, BigDecimal amount, Integer parts)`: exactly one of `personKey` or `newName`.
  - **EQUAL:** the server divides `available` among the parts plus the user, one share each.
  - **PARTS:** the server divides by parts, with `userParts` for the user.
  - **AMOUNT:** the client's amounts are used.
  - Leftover paise go to the user. The server's amounts are authoritative.
  - **Edit:** parts are matched by person key. Paid amounts and payments carry over to the new part.
- `DELETE /people/bills/{billId}/split`: undo. It removes the split row; the cascade takes the parts and payments.
- `POST /people/split-parts/{partId}/payments` takes `PartPaymentRequest(UUID creditId, BigDecimal amount)` and returns `SplitDto`.
  - `creditId` null with `amount` set means paid in cash.
  - With a credit, `amount` null means `min(credit left, part left)`.
- `GET /people/split-parts/{partId}/credits` returns `List<PartCreditDto(UUID creditId, String label, LocalDate date, BigDecimal remaining, boolean samePerson)>`.
  - These are plain credits from the bill's date onward, up to 60 days later, with `remaining > 0`, no loan entry, and not already paying this part.
  - The same person comes first, then the newest. At most 20.
- `DELETE /people/split-parts/{partId}/payments?creditId=` (or `&cash=true&paymentId=`) removes one payment and returns `SplitDto`.
- `POST /people/split-parts/{partId}/let-go` and `DELETE` on the same path (to undo it) return `SplitDto`.
- `GET /people/transactions/{txnId}`: `PaymentPeopleDto` gains optional `Boolean canSplit` and `BigDecimal splitTotal`.

**Refusals:**

| Code | Name | When | Message |
|---|---|---|---|
| TXN_033 | `PEOPLE_SPLIT_TOO_MUCH` | Parts exceed `available` | "Those parts add up to more than the bill." |
| TXN_034 | `PEOPLE_SPLIT_PAID_PART` | A part below what that person paid, or removing a paid person | "{label} has already paid ₹X, so their part can't be less than that." |
| TXN_035 | `PEOPLE_SPLIT_HAS_ANSWER` | The bill has a loan answer; or LENT is asked for on a split bill (in `addEntry`) | "This payment is already marked as lent. Undo that first." |
| TXN_036 | `PEOPLE_SPLIT_PART_LET_GO` | A payment to a let-go part | "You let this part go. Undo that first." |

Existing refusals also apply:
- `PEOPLE_NOT_PLAIN` for a bill that is not plain;
- `PEOPLE_NAME_NOT_ALLOWED` for a bad name;
- `PEOPLE_NOT_ONE_PAYEE` for an unknown or unclear key.

All writes go through `oneWriteAtATime(userId)` and are audited as `BILL_SPLIT_SAVED`, `BILL_SPLIT_UNDONE`, `SPLIT_PART_PAID` and `SPLIT_PART_LET_GO`. The audit records counts and modes only, never names or amounts.

Tests, each written first and watched fail:
- Save equally on ₹1,000 with 2 people: ₹333.33 each and yourShare ₹333.34.
- Save by parts with 2:1:1 (user 1) on ₹3,000: 1,500 / 750 / 750.
- Amount over available gives TXN_033.
- Edit below paid gives TXN_034; removing a paid person gives TXN_034.
- A new name creates a `manual:` person with that display name.
- Mark paid by credit and by cash; unpay.
- Let go, then undo the let-go.
- Undo: the credit is unanswered again (`spending-adjustments` no longer lists it).
- Report totals before and after (value level, via the reports endpoint the other people ITs use).
- LENT on a split bill gives TXN_035.
- Another user's bill or part gives 404.
- [ ] Run `BillSplitIT`, `PaymentPeopleIT`, `PersonPaymentsIT`, `PeopleServiceIT` and `PeopleLedgerTest`. Expected: all pass.
- [ ] Regenerate `docs/openapi.json` and the generated types for frontend, mobile and admin-portal (`npm run generate:types` in each).
- [ ] Commit `feat(shared): save, edit, pay, let go and undo a bill's split`.

### Task 4: Web Split screen

**Files:**
- Create: `frontend/src/components/people/SplitBillModal.tsx` (with `.test.tsx`) and `frontend/src/lib/splitMath.ts` (with `.test.ts`).
- Modify:
  - `PeopleModal.tsx`: "Split this" on a plain bill when `canSplit`; on a split bill, a summary line ("Split with 2 · your share ₹1,000") with Edit and Undo split.
  - `pages/Person.tsx`: "Their part of a split bill ₹X" when `splitBillId` is set.
  - `api/endpoints.ts`.

**Interfaces:**
- `splitMath.ts` exports:
  - `divideEqually(total: number, people: number): { each: number[]; yours: number }`
  - `divideByParts(total: number, parts: number[], yourParts: number): { each: number[]; yours: number }`
- Both work in integer paise and match the server. A shared fixture table of the same cases is asserted in both `BillSplitIT` and `splitMath.test.ts`.

**Behaviour:**
- **Modes and rows.** Three mode tabs. The rows are You, then each person, then "+ Add someone".
  - Add someone reuses the WhosePicker list with candidates, the same-name hint and new names.
  - Each row has an amount (By amount) or a parts stepper (By parts).
  - Status chips read "paid ✓", "₹200 left" or "waiting".
- **Total.** The total line reads `Total ₹3,000 ✓` when it fits, else `₹200 over`. Save stays off until it fits.
- **Per-part actions:** Mark paid (credit list or Paid in cash), Let go, and Undo.
- **Link it.** Below the screen, "Money already received from someone? Link it" opens the existing bill-share flow.
- **Errors.** Server refusals show their message inline. On a failed refresh, the screen keeps its data (`isError && !data`).

Tests:
- Equally preview equals the server fixture.
- Save is disabled while over.
- Editing shows the saved parts.
- A refusal message shows.
- Mark paid with a credit.
- Undo split asks to confirm, then calls DELETE.
- [ ] Run the web tests, tsc and lint. Expected: 0 failures.
- [ ] Commit `feat(shared): split a bill on the web`.

### Task 5: Phone Split screen

**Files:**
- Create: `mobile/src/components/people/SplitBillSheet.tsx` (with test) and `mobile/src/lib/splitMath.ts` (with test; it mirrors the web file, and the same fixture cases are asserted).
- Modify: `PeopleTransactionSection.tsx`, `screens/PersonScreen.tsx` and `api/endpoints.ts`.

**Behaviour:**
- The same as web. The sheet is a screen-height modal, without stacking a second native modal (see `stacked-native-modals-freeze-ios`): Add someone and Mark paid swap the sheet's content rather than opening another Modal.
- Each status chip's accessibility label is the full sentence.
- [ ] Run the phone tests, tsc and lint. Expected: 0 failures.
- [ ] Commit `feat(shared): split a bill on the phone`.

### Task 6: Verify and ship

- [ ] Run the full backend `mvn verify`, the full web and phone suites, tsc and lint.
- [ ] Do a value-level check on the local stack (recipe in memory):
  - a test user's Reports total and person balances, before and after each step: split by parts → friend pays less → let go → undo;
  - also a by-amount split with a typed-in friend paying in cash.
- [ ] Tap through in Chrome and on the iPhone simulator. Say that Android was not run, if it wasn't.
- [ ] Open the PR (public repo: open it without asking). Merge only on Sid's yes.
