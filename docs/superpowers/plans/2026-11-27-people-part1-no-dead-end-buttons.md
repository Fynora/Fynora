# People Part 1: No Dead-End Buttons Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every "money with people" button the web and phone apps show can succeed. Where Fynora can't tell who a payment was with, it says why instead of offering Lent / Paid back / Borrowed. Every refusal names its real reason.

**Architecture:** The server gains specific refusal codes, a per-payment endpoint saying whether the payment's person can be tracked and what the user already answered, and a `trackable` flag on each Insights suggestion. Both apps read these to decide which buttons to show. No figure changes: `PeopleLedger` is untouched.

**Tech Stack:** Spring Boot (Java 21, JUnit 5, AssertJ, Testcontainers ITs), React + Vite + Vitest (web, `frontend/`), React Native + Expo + Jest (phone, `mobile/`), openapi-typescript 7.13.0.

**Spec:** `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md`, Part 1 (and §3 P1, P2, P5, P6, P7; decisions D1, D9).

## Global Constraints

- Work in a fresh branch `feature/people-part1` cut from `docs/people-fixes-spec` (so the spec and this plan land with the code), in its own worktree. Never write in `/Users/sid/Downloads/finora`.
- A fresh worktree has no `node_modules`: run `npm ci` at the repo root (the commit-msg hook needs it) and in `frontend/`, `mobile/` and `admin-portal/` before the first test or commit.
- Older installed phone apps must keep working: existing endpoints keep their shape; new fields are optional; new error codes only change a message the old app already shows as-is.
- A new phone app talking to a server without the new endpoint must fall back to today's behaviour, not break.
- No figure may change. `PeopleLedger.java` is not edited.
- Copy (D9, wording stands; Sid edits during PR review). Exact strings:
  - `PEOPLE_NOT_ONE_PAYEE`: "Your bank didn't show who this was clearly enough, so Fynora can't keep track of money with them."
  - `PEOPLE_BILL_ALREADY_SHARED`: "This bill is already split. Undo its shares first to mark it lent."
  - `PEOPLE_ALREADY_LENT`: "This payment is marked as lent. Undo that first to split it."
  - `PEOPLE_NOT_PLAIN`: "This is a transfer, refund or reversal, so it isn't money with a person."
  - `PEOPLE_WRONG_DIRECTION`: "That doesn't fit a payment in this direction."
  - Row reason line, payment out: "Your bank didn't show who this was paid to clearly enough to keep track of a loan."
  - Row reason line, money in: "Your bank didn't show who this came from clearly enough to keep track of a loan."
  - Answer line: `Marked as lent · ₹500`, `Marked as paid back · ₹500`, `Marked as borrowed · ₹500`, `Marked as paid back to them · ₹500` (amount formatted with each app's existing rupee formatter).
- New error codes take the next free `TXN_0xx` numbers after fetching main (on 33d74d1d9 the last is `TXN_013`, so `TXN_014`–`TXN_016`).
- Any controller/DTO change regenerates `backend/openapi/openapi.json` (`backend/scripts/generate-openapi-spec.sh`) and all three `generated-types.ts` (`frontend/`, `mobile/`, `admin-portal/`) with `openapi-typescript@7.13.0`; CI fails on drift. Under local Node 26, install `typescript` with `--no-save` in `mobile/` and run the generator from there.
- Phone and web checks run under Node 22 (`npx node@22`), as CI does.
- Backend: `./mvnw test` runs unit tests only; run one IT with `-Dtest=PeopleServiceIT`; the full run is `./mvnw verify`. Never commit backend files while `verify` runs in the same worktree.
- Commit messages carry no AI-attribution trailer (repo `CLAUDE.md`).

## Review Focus

1. **New phone app, old server:** `GET /people/transactions/{id}` returns 404. The row must show today's buttons (Task 4 and 5 fallback tests).
2. **A credit with a part-answer beside its shares:** the answer line shows the part amount, not the whole credit (Task 2 test `paymentPeopleShowsAPartAnswerAtItsAmount`).
3. **A lent payment later let go:** the payment carries both a LENT and a LET_GO entry; the answer must read LENT (Task 2 test `paymentPeopleIgnoresTheLetGoBesideALoan`).
4. **Unclear payee, but still a bill:** "Split this" must stay, only Lent goes (Task 4 and 5 tests).
5. **A bill already lent or split:** "Split this" must not show on a lent bill, and Lent must not show on a split bill, since the server refuses both (Task 4 and 5 tests).

---

### Task 1: Specific refusal codes

**Files:**
- Modify: `backend/src/main/java/com/finora/exception/ErrorCode.java` (people block, near `PEOPLE_NOT_ONE_PAYEE`)
- Modify: `backend/src/main/java/com/finora/people/PeopleService.java` (`link`, `addEntry`, `addSplitRule`)
- Test: `backend/src/test/java/com/finora/people/PeopleServiceIT.java`

**Interfaces:**
- Produces: `ErrorCode.PEOPLE_BILL_ALREADY_SHARED`, `ErrorCode.PEOPLE_ALREADY_LENT`, `ErrorCode.PEOPLE_NOT_PLAIN` (all `HttpStatus.UNPROCESSABLE_ENTITY`), new copy on `PEOPLE_NOT_ONE_PAYEE` and `PEOPLE_WRONG_DIRECTION`.

- [ ] **Step 1: Change the expected codes in existing tests and add one**

In `PeopleServiceIT`:
- `lendingABillThatHasSharesIsRefused`: expect `PEOPLE_BILL_ALREADY_SHARED`.
- `aPairedRowTakesNoShareAndNoLoanAnswer`: all four refusals expect `PEOPLE_NOT_PLAIN`.
- `linkRefusesTheWrongWayRound` and `aPartialAnswerNeedsSharesBesideIt`: unchanged (`PEOPLE_WRONG_DIRECTION`).
- New:

```java
@Test
void splittingALentBillIsRefusedAsAlreadyLent() {
    Transaction bill = txn(Transaction.Type.EXPENSE, 4000, "vpa:friend.k", rent.getId());
    Transaction credit = txn(Transaction.Type.INCOME, 1000, "vpa:flatmate.a", rent.getId());
    people.addEntry(userId, new PeopleDtos.EntryRequest(bill.getId(), LoanEntry.Direction.LENT));
    assertThatThrownBy(() -> people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null)))
            .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_ALREADY_LENT));
}

@Test
void refusalMessagesNameTheirReason() {
    assertThat(ErrorCode.PEOPLE_NOT_ONE_PAYEE.defaultMessage()).doesNotContain("sender");
    assertThat(ErrorCode.PEOPLE_BILL_ALREADY_SHARED.defaultMessage()).isEqualTo("This bill is already split. Undo its shares first to mark it lent.");
}
```

- [ ] **Step 2: Run them and see them fail**

Run: `cd backend && ./mvnw -q -Dtest=PeopleServiceIT test`
Expected: FAIL (the new constants do not exist yet, so compilation fails).

- [ ] **Step 3: Add the codes and throw them**

`ErrorCode`: add the three constants with the copy from Global Constraints and the next free `TXN_0xx` codes; replace the two existing messages. `PeopleService`:
- `link` and `addSplitRule`: if either row is not `PeopleLedger.isPlain`, throw `PEOPLE_NOT_PLAIN`; otherwise the existing "not a credit and a bill" check keeps `PEOPLE_WRONG_DIRECTION`. In `link`, the "bill already has loan entries" refusal becomes `PEOPLE_ALREADY_LENT`.
- `addEntry`: the `isPlain` refusal becomes `PEOPLE_NOT_PLAIN`; "a bill other people paid shares of" becomes `PEOPLE_BILL_ALREADY_SHARED`; the direction mismatch and the part-answer refusal keep `PEOPLE_WRONG_DIRECTION`.

- [ ] **Step 4: Run them and see them pass**

Run: `cd backend && ./mvnw -q -Dtest=PeopleServiceIT test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/main/java/com/finora/exception/ErrorCode.java backend/src/main/java/com/finora/people/PeopleService.java backend/src/test/java/com/finora/people/PeopleServiceIT.java
git commit -m "fix(people): refusals name their reason instead of 'doesn't fit this payment'"
```

### Task 2: What this payment is, for its row

**Files:**
- Modify: `backend/src/main/java/com/finora/people/PeopleDtos.java`
- Modify: `backend/src/main/java/com/finora/people/PeopleService.java`
- Modify: `backend/src/main/java/com/finora/people/PeopleController.java`
- Modify: `backend/openapi/openapi.json`, `frontend/src/api/generated-types.ts`, `mobile/src/api/generated-types.ts`, `admin-portal/src/api/generated-types.ts` (regenerated)
- Test: `backend/src/test/java/com/finora/people/PeopleServiceIT.java`

**Interfaces:**
- Produces: `PeopleDtos.PaymentPeopleDto(boolean trackable, PersonRefDto person, EntryDto answer)` (`person` null when not trackable; `answer` null when unanswered); `PeopleService.paymentPeople(UUID userId, UUID txnId)`; `GET /api/v1/people/transactions/{txnId}` returning `ApiResponse<PaymentPeopleDto>`, operation id following the controller's `people...` naming (`peoplePaymentPeople`).

- [ ] **Step 1: Write the failing tests**

```java
@Test
void paymentPeopleOnAClearPayee() {
    Transaction bill = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
    PeopleDtos.PaymentPeopleDto p = people.paymentPeople(userId, bill.getId());
    assertThat(p.trackable()).isTrue();
    assertThat(p.person().personKey()).isEqualTo("vpa:friend.k");
    assertThat(p.answer()).isNull();
}

@Test
void paymentPeopleOnAnUnclearPayeeIsNotTrackable() {
    Transaction bill = txn(Transaction.Type.EXPENSE, 500, "cut:abc", null);
    PeopleDtos.PaymentPeopleDto p = people.paymentPeople(userId, bill.getId());
    assertThat(p.trackable()).isFalse();
    assertThat(p.person()).isNull();
}

@Test
void paymentPeopleIgnoresTheLetGoBesideALoan() {
    Transaction bill = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
    people.addEntry(userId, new PeopleDtos.EntryRequest(bill.getId(), LoanEntry.Direction.LENT));
    people.settle(userId, new PeopleDtos.SettleRequest("vpa:friend.k", PeopleDtos.SettleHow.LET_GO));
    assertThat(people.paymentPeople(userId, bill.getId()).answer().direction()).isEqualTo(LoanEntry.Direction.LENT);
}

@Test
void paymentPeopleShowsAPartAnswerAtItsAmount() {
    Transaction bill = txn(Transaction.Type.EXPENSE, 1000, "vpa:owner.b", rent.getId());
    Transaction credit = txn(Transaction.Type.INCOME, 1500, "vpa:flatmate.a", rent.getId());
    people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));
    people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK, new BigDecimal("500")));
    PeopleDtos.EntryDto answer = people.paymentPeople(userId, credit.getId()).answer();
    assertThat(answer.direction()).isEqualTo(LoanEntry.Direction.PAID_BACK);
    assertThat(answer.amount()).isEqualByComparingTo("500");
}

@Test
void paymentPeopleOfAnotherUsersPaymentIsNotFound() {
    Transaction bill = txn(Transaction.Type.EXPENSE, 500, "vpa:friend.k", null);
    assertThatThrownBy(() -> people.paymentPeople(newUser(), bill.getId()))
            .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.TXN_NOT_FOUND));
}
```

- [ ] **Step 2: Run them and see them fail**

Run: `cd backend && ./mvnw -q -Dtest=PeopleServiceIT test`
Expected: FAIL to compile (`paymentPeople` undefined).

- [ ] **Step 3: Implement**

`paymentPeople` is `@Transactional(readOnly = true)`: load with `owned`; `trackable = PeopleLedger.isPlain(t) && CounterpartyIdentity.identifiesOnePayee(t.getCounterpartyKey())`; `person` built as `personOf` builds it, only when trackable; `answer` = the one entry on this txn whose direction is LENT, PAID_BACK, BORROWED or REPAID, via `entryDto`. Add the controller method next to `peoplePersonOf`, with a one-line comment saying what the row reads from it.

- [ ] **Step 4: Run them and see them pass**

Run: `cd backend && ./mvnw -q -Dtest=PeopleServiceIT test`
Expected: PASS.

- [ ] **Step 5: Regenerate the API spec and client types**

Run: `cd backend && ./scripts/generate-openapi-spec.sh`, then the `generate:types` script in `frontend/`, `mobile/` and `admin-portal/` (see Global Constraints for Node 26).
Expected: `git diff --stat` shows `openapi.json` and the three `generated-types.ts` gaining `PaymentPeopleDto` and the new path, and nothing else.

- [ ] **Step 6: Commit**

```bash
git add backend/src/main/java/com/finora/people backend/src/test/java/com/finora/people/PeopleServiceIT.java backend/openapi/openapi.json frontend/src/api/generated-types.ts mobile/src/api/generated-types.ts admin-portal/src/api/generated-types.ts
git commit -m "feat(people): one call says whether a payment's person can be tracked and what was answered"
```

### Task 3: `trackable` on Insights suggestions

**Files:**
- Modify: `backend/src/main/java/com/finora/people/PeopleSuggestions.java` (`Suggestion` record)
- Modify: `backend/openapi/openapi.json` and the three `generated-types.ts` (regenerated)
- Test: `backend/src/test/java/com/finora/people/PeopleSuggestionsTest.java`

**Interfaces:**
- Produces: `Suggestion.trackable()` (boolean), serialized as `trackable`.

- [ ] **Step 1: Write the failing tests**

Next to `shareCheckOnSpendingCategory`, using that test's setup:
- `shareCheckFromAnUnclearSenderIsNotTrackable`: the same credit with counterparty key `"cut:abc"` still yields a `SHARE_CHECK`, and `trackable()` is false.
- `shareCheckFromAClearSenderIsTrackable`: with `"vpa:friend.k"`, `trackable()` is true.

- [ ] **Step 2: Run them and see them fail**

Run: `cd backend && ./mvnw -q -Dtest=PeopleSuggestionsTest test`
Expected: FAIL to compile (`trackable()` undefined).

- [ ] **Step 3: Implement**

Add `boolean trackable` as the record's last component, plus a secondary constructor with today's eleven parameters that sets `trackable = CounterpartyIdentity.identifiesOnePayee(personKey)`. The 28 existing `new Suggestion(...)` calls stay as they are.

- [ ] **Step 4: Run them, and the whole people unit suite, and see them pass**

Run: `cd backend && ./mvnw -q -Dtest='People*Test' test`
Expected: PASS.

- [ ] **Step 5: Regenerate the API spec and client types** (as Task 2 Step 5). Expected diff: `trackable` on `Suggestion` only.

- [ ] **Step 6: Commit**

```bash
git add backend/src/main/java/com/finora/people/PeopleSuggestions.java backend/src/test/java/com/finora/people/PeopleSuggestionsTest.java backend/openapi/openapi.json frontend/src/api/generated-types.ts mobile/src/api/generated-types.ts admin-portal/src/api/generated-types.ts
git commit -m "feat(people): Insights suggestions say whether their person can be tracked"
```

### Task 4: Web: the row and the Insights question

**Files:**
- Modify: `frontend/src/api/endpoints.ts` (people types, `peopleApi`, the `_peopleShapesMatchTheServer` check)
- Modify: `frontend/src/components/people/PeopleModal.tsx`
- Modify: `frontend/src/components/people/PeopleQuestion.tsx`
- Test: `frontend/src/components/people/PeopleModal.test.tsx`, `frontend/src/components/people/PeopleQuestion.test.tsx`

**Interfaces:**
- Consumes: `GET /people/transactions/{txnId}` (Task 2), `Suggestion.trackable` (Task 3).
- Produces: `interface PaymentPeople { trackable: boolean; person: PersonRef | null; answer: LoanEntry | null }`, `peopleApi.paymentPeople(txnId: string): Promise<PaymentPeople>`, `PeopleSuggestion.trackable?: boolean` (optional: older servers omit it). Add `FieldsOf<PaymentPeople, GeneratedSchemas['PaymentPeopleDto']>` to the shape check.

- [ ] **Step 1: Write the failing tests**

`PeopleModal.test.tsx` (mock `peopleApi.paymentPeople` as the file mocks `personOf` today):
- `hides Lent and says why when the payee can't be told apart`: expense, `counterpartyType: 'PERSON'`, `paymentPeople` → `{ trackable: false, person: null, answer: null }`. Expect "Split this" present, no "Lent", and the payment-out reason line text.
- `money in from an unclear sender offers no loan answers`: income from a person, `trackable: false`. Expect no "Paid back" / "Borrowed", the money-in reason line, and "Share of a bill" present.
- `shows what was already answered`: `answer: { direction: 'LENT', amount: 500, ... }`. Expect `Marked as lent · ₹500`, no "Lent" button, and no "Split this".
- `a split bill does not offer Lent`: `billShares` returns one share, `trackable: true`. Expect no "Lent".
- `falls back to today's buttons when the server has no such endpoint`: `paymentPeople` rejects with a 404. Expect "Lent" present for a person expense.

`PeopleQuestion.test.tsx`:
- `"No, it's not a share" from an unclear sender offers only Something else`: a `SHARE_CHECK` with `trackable: false`; after clicking "No, it's not a share", no "They owed you" / "Borrowed", and "Something else" present.
- `an older server's suggestion without trackable still offers both`: `trackable` omitted; both chips present.

- [ ] **Step 2: Run them and see them fail**

Run: `cd frontend && npx node@22 node_modules/vitest/vitest.mjs run src/components/people`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

`PeopleModal`: replace the `personOf` query with one `paymentPeople` query (`retry: false`). When it errors, use today's rules (person expense offers Lent, person income offers Paid back and Borrowed, the "See" link absent). When it succeeds: Lent / Paid back / Borrowed only when `trackable`; otherwise the reason line in their place; the "See {label}" link from `person`; the answer line above the buttons when `answer` is set, and that answer's own button hidden; "Split this" hidden when the answer is LENT or REPAID; Lent hidden when the bill has shares. `PeopleQuestion`: in the not-a-share branch, include `owedOrBorrowed()` only when `item.trackable !== false`.

- [ ] **Step 4: Run them and see them pass**

Run: `cd frontend && npx node@22 node_modules/vitest/vitest.mjs run src/components/people`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/api/endpoints.ts frontend/src/components/people
git commit -m "fix(web): money-with-people buttons only appear where they can work"
```

### Task 5: Phone: the row and the Insights question

**Files:**
- Modify: `mobile/src/api/endpoints.ts` (same additions as the web)
- Modify: `mobile/src/components/people/PeopleTransactionSection.tsx`
- Modify: `mobile/src/components/insights/PeopleLookAtRow.tsx`
- Test: `mobile/src/components/people/PeopleTransactionSection.test.tsx`, `mobile/src/components/insights/PeopleLookAtRow.test.tsx`

**Interfaces:**
- Consumes: Task 2 and 3 server shapes.
- Produces: the same `PaymentPeople`, `peopleApi.paymentPeople`, `PeopleSuggestion.trackable?` as Task 4, in `mobile/src/api/endpoints.ts`.

- [ ] **Step 1: Write the failing tests**

The same seven cases as Task 4 Step 1, written in each file's existing RNTL style (assert absence with `not.toBeOnTheScreen()`, not `toBeNull()` inside `waitFor`).

- [ ] **Step 2: Run them and see them fail**

Run: `cd mobile && NODE_OPTIONS=--experimental-vm-modules npx node@22 node_modules/jest/bin/jest.js src/components/people src/components/insights/PeopleLookAtRow.test.tsx`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

The same rules as Task 4 Step 3, in `PeopleTransactionSection` (keep its `plain` gate) and `PeopleLookAtRow`.

- [ ] **Step 4: Run them and see them pass**

Run: the Step 2 command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add mobile/src/api/endpoints.ts mobile/src/components/people mobile/src/components/insights/PeopleLookAtRow.tsx mobile/src/components/insights/PeopleLookAtRow.test.tsx
git commit -m "fix(mobile): money-with-people buttons only appear where they can work"
```

### Task 6: Full verification

**Files:** none new; fixes go to the task that owns the code.

- [ ] **Step 1: Backend full suite**

Run: `cd backend && ./mvnw -q verify`
Expected: BUILD SUCCESS, with `PeopleServiceIT` among the ITs that ran. Existing figure tests (`linkThenUndoRestoresFigures` and the rest) pass unchanged, which shows no figure moved.

- [ ] **Step 2: Web**

Run: `cd frontend && npx node@22 node_modules/vitest/vitest.mjs run && npm run lint && npx tsc --noEmit`
Expected: all pass, 0 warnings.

- [ ] **Step 3: Phone**

Run: `cd mobile && NODE_OPTIONS=--experimental-vm-modules npx node@22 node_modules/jest/bin/jest.js && npm run lint && npm run typecheck`
Expected: all pass, 0 warnings.

- [ ] **Step 4: Drift**

Run: `cd backend && ./scripts/generate-openapi-spec.sh && git status --short`
Expected: no changes (the committed spec and types are current).

- [ ] **Step 5: In the running web app**

Start the local backend and web app (local database, never production), sign in as a test user whose synthetic statement has: a person payment with a full UPI id, one with only the end of an id (`**1234@ybl`), and money in from each. Check each row: the clear one offers Lent and, after tapping it, shows `Marked as lent · ₹…` with Lent and Split this gone; the unclear one shows Split this and the reason line, and no Lent. Take a screenshot of each for the PR.

- [ ] **Step 6: Commit any fixes** with the owning task's message style, then re-run Steps 1–4.
