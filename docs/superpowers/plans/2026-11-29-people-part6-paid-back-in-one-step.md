# People Part 6: "Yes, paid back" in one step — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "Yes, paid back" saves the earlier payment as Lent and this one as Paid back together, or saves neither.

**Architecture:** `POST /people/entries` takes an optional `lentTxnId`. In one transaction, the server answers that payment LENT and then this credit PAID_BACK. Any refusal rolls back both. The response gains `lentEntryId`, so an app can tell that the server did both. An older server ignores the unknown field and returns no `lentEntryId`; the app then falls back to today's separate LENT call.

**Tech Stack:** Spring Boot (backend), React + Vitest (web), React Native + Jest/RNTL (phone), openapi-typescript generated types.

**Spec:** `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md`, Part 6 (P10).

## Global Constraints

- Commit subjects are lowercase, with scope backend/web/mobile/shared/docs, and no AI trailer.
- Node via `npx node@22`. Phone jest needs `NODE_OPTIONS=--experimental-vm-modules`.
- Regenerate `backend/openapi/openapi.json` and the three `generated-types.ts` files after a DTO change (the drift check).
- New error code: `TXN_018`.
- No PR (Sid, 2026-11-29). Commit on `feature/people-part6` only.

## Review Focus

1. **The second half is refused** (the credit is already a bill's share, `TXN_017`): the lent answer must not stay. Nothing is saved, and the previous state is untouched.
2. **The lent half is refused** (that bill is shared, `TXN_014`; not a plain payment, `TXN_016`): the paid-back half is not saved either.
3. **`lentTxnId` belongs to another person, is the same payment, is money in, or comes with a direction other than PAID_BACK:** refused before anything is written.
4. **New app, older server** (no `lentEntryId` in the reply): the app still saves LENT, as today.
5. **A stale question:** either payment was answered another way while the question was on screen. Refused with `TXN_019`; the user's answer stays, and both apps reload the questions on a server refusal so the stale one is replaced. Found in the gap passes. The same answers again (a retry) are accepted. Every Insights question's answer now sends `fromQuestion: true` (Sid asked: also the single-payment answers), so none replaces an answer given since; the payment row and person page still replace, which is how an answer changes.
6. **Double tap:** two concurrent requests end with one LENT and one PAID_BACK, not duplicates (`oneWriteAtATime` plus the upsert).

---

### Task 1: Server — one transaction for both answers

**Files:**
- Modify: `backend/src/main/java/com/finora/people/PeopleDtos.java` (`EntryRequest` + `UUID lentTxnId`, last and nullable; `EntryDto` + `UUID lentEntryId`, last and nullable)
- Modify: `backend/src/main/java/com/finora/people/PeopleService.java:203-247`
- Modify: `backend/src/main/java/com/finora/exception/ErrorCode.java` (new `PEOPLE_NOT_THE_SAME_PERSON("TXN_018", 422, "That earlier payment went to someone else.")`)
- Test: `backend/src/test/java/com/finora/people/PeopleServiceIT.java`, `backend/src/test/java/com/finora/controller/PeopleControllerIT.java`

**Interfaces:**
- Produces: `EntryRequest(UUID txnId, Direction direction, BigDecimal amount, UUID lentTxnId)`, `EntryDto(UUID id, String personKey, UUID txnId, Direction direction, BigDecimal amount, UUID lentEntryId)`. Existing callers pass `null` for the new fields.

- [ ] **Step 1: Write the failing tests (PeopleServiceIT)**
  - `paidBackWithLentTxnSavesBothInOneStep`: lent payment 2000 → friend, credit 2000 ← friend; `addEntry(credit, PAID_BACK, null, lent)` → LENT entry on `lent`, PAID_BACK on `credit`, `lentEntryId` = the LENT entry id, friend owes 0.
  - `paidBackRefusedKeepsNoLentAnswer`: the credit is linked as a bill's share (so PAID_BACK in full throws `TXN_017`) → `addEntry(credit, PAID_BACK, null, lent)` throws `TXN_017`, and `lent` has no entries.
  - `lentHalfRefusedSavesNeither`: `lent` is a bill with a share linked (`TXN_014`) → throws `TXN_014`, and `credit` has no entries.
  - `lentTxnForAnotherPersonIsRefused`: `lent` paid to `vpa:other.p` → `TXN_018`, nothing saved.
  - `lentTxnMustBeMoneyOutAndOnlyWithPaidBack`: `lentTxnId` is a credit → `TXN_008`. `lentTxnId` with direction BORROWED → `TXN_008`. `lentTxnId` = `txnId` → `TXN_008`. Nothing saved in any case.
  - Without `lentTxnId`: `lentEntryId` is null (existing tests pass with the new nulls).
- [ ] **Step 2: Run** `./mvnw -q verify -Dit.test='PeopleServiceIT#*InOneStep+*KeepsNoLent*+*SavesNeither+*AnotherPerson*+*OnlyWithPaidBack' -Dtest=NoSuchTest -Dsurefire.failIfNoSpecifiedTests=false`. Expected: compile failure, then FAIL once the record fields exist.
- [ ] **Step 3: Implement.** Move today's body into `private LoanEntry answer(UUID userId, Transaction t, Direction d, BigDecimal amount)`. In `addEntry`, when `lentTxnId != null`, check before any write:
  - direction == PAID_BACK, `lentTxnId` ≠ `txnId`, else `TXN_008`;
  - the lent row is owned, plain (`TXN_016`), money out (`TXN_008`), and has the same counterparty key as the credit (`TXN_018`).

  Then call `answer(lent, LENT, null)` and `answer(credit, PAID_BACK, amount)` in the same `@Transactional`. Any `ApiException` rolls back both.
- [ ] **Step 4: Controller IT** `paidBackWithLentTxnOverHttp`: POST with `lentTxnId` → 200, and `data.lentEntryId` is non-null. A body without it → `lentEntryId` is null.
- [ ] **Step 5: Run** the people ITs and `PeopleLedgerTest`. Expected: PASS.
- [ ] **Step 6: Regenerate** the spec and the three `generated-types.ts` files. Commit `feat(backend): yes, paid back saves the loan and the repayment together`.

### Task 2: Web — one call, with a fallback

**Files:**
- Modify: `frontend/src/api/endpoints.ts` (`addEntry(txnId, direction, amount?, lentTxnId?)`, `LoanEntry.lentEntryId?: string | null`, the `FieldsOf` check)
- Modify: `frontend/src/components/people/PeopleQuestion.tsx:120-133`
- Test: `frontend/src/components/people/PeopleQuestion.test.tsx`

- [ ] **Step 1: Failing tests:**
  - `yes paid back sends one request with the lent payment`: one `addEntry('c1','PAID_BACK',undefined,'l1')` call; the mock returns `lentEntryId: 'e1'`; no LENT call.
  - `falls back to a separate lent answer on an older server`: the mock returns no `lentEntryId` → a second call `addEntry('l1','LENT')`.
  - `with no related payment it sends paid back alone`.
- [ ] **Step 2: Run** `npx node@22 node_modules/.bin/vitest run src/components/people/PeopleQuestion.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the write. Then run vitest, `tsc -b` and eslint. Commit `feat(web): yes, paid back saves in one step`.

### Task 3: Phone — the same

**Files:**
- Modify: `mobile/src/api/endpoints.ts`, `mobile/src/components/insights/PeopleLookAtRow.tsx:140-152`
- Test: `mobile/src/components/insights/PeopleLookAtRow.test.tsx`

- [ ] **Step 1:** The same three tests as web, in RNTL.
- [ ] **Step 2: Run** `NODE_OPTIONS=--experimental-vm-modules npx node@22 node_modules/.bin/jest src/components/insights/PeopleLookAtRow.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Then run jest, `tsc --noEmit` and eslint. Commit `feat(mobile): yes, paid back saves in one step`.

### Task 4: Whole-branch checks

- [ ] Backend `./mvnw verify`, web vitest + tsc + eslint, admin tsc, phone jest + tsc + eslint, PII scan (`bash scripts/check-fixture-hygiene.sh --each`).
- [ ] Bug-and-gap pass over the diff against the Review Focus list. Fix anything found, test first.
- [ ] No PR: report the branch and the commits.
