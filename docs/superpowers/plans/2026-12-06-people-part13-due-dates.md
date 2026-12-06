# People Part 13: Due dates on loans. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (Sid's standing choice: Native, no agents). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Lent and Borrowed loans, and split parts, can carry an optional due date. The settle question then
waits for the day after it instead of the fixed 60 days. The person page shows "Due 5 Dec", or "Was due 5 Dec"
in the warning colour once the date has passed.

**Architecture:** V361 adds `due_date DATE NULL` to `loan_entries` and `split_parts`. The ledger's private
`Event` carries the date of the entry or part that opened it, along with that entry's or part's id. Open
items keep both, so the settle question (`PeopleSuggestions` E) can work out when to ask for each open
item. Two PUT endpoints set or clear a date. `SplitRequest` sets one date for every part. Web and phone
show the date and change it.

**Tech Stack:** Spring Boot 3 / JPA / Flyway, React + Vite (web), React Native / Expo (phone).

**Spec:** `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md`, Part 13 (line 299).

## Global Constraints

- Sid's decisions (2026-12-06):
  - The due date is set on the loan at any time: a "Due date" action on the loan's row on the person page and in the payment's details. The answer chips stay one tap.
  - Split: one optional "Due by" in the Split screen for every part. Each part can be changed later from that person's page.
  - Once the date has passed and the loan is still open: "Was due 5 Dec" in the warning colour. Before that: "Due 5 Dec".
  - A new or changed due date re-asks the settle question the day after that date. An old "Keep waiting" with no due date stays answered.
- Only LENT and BORROWED entries take a due date (spec: "Lent, Borrowed and each split part").
- No reminders outside the app. Part 17 does push.
- Apps must keep working against an older server: every new field is optional. Neither app sends a new request field to an endpoint that would reject it.
- Commits: no AI trailer. commitlint scope is `shared`, header ≤100 characters.
- Phone jest needs `NODE_OPTIONS=--experimental-vm-modules`, and node runs as `npx -y node@22`.
- Test data: invented names and amounts only.

## Rulings (my calls, listed for Sid in the PR)

- **When to ask.** The settle question asks once any open item is due:
  - An item with a due date is due on the day after that date.
  - An item without one is due 60 days after it opened, as before.
  - A due date later than 60 days holds the question back for that item.
- **Bounds.** A due date can't be before the loan's day (TXN_027) or more than 10 years after today (TXN_028).
- **Which entries.**
  - A due date on any entry other than LENT or BORROWED is refused (TXN_029). So is one on a reimbursable split's part, since the employer is not in People.
  - Repeat-every-month copies of a split (7c) don't copy due dates.
- **When the date shows.** Only while that loan is still open. Paid or let go, the row shows no due date.
- **The settle ack key** gains `|due:<date>` only while an open item's due date has passed. The date used is the earliest passed one.
- **The settle row on Insights** says "was due 5 Dec" in place of "N days" when the question was raised by a due date.

## Review Focus

1. A loan partly paid back keeps its due date; the remainder still says "Was due". → Ledger test `partlyPaidLoanKeepsItsDueDate`.
2. A part's person joined to another spelling (payee joins): the due date still reaches the main person's open items. → `dueDateFollowsJoinedPerson`.
3. Two open loans, one with a far due date and one undated and 61 days old: asks (the undated one is due). → `undatedOldLoanStillAsksBesideAFarDueDate`.
4. Clearing a date (null) returns the item to the 60-day rule. → `clearedDueDateFallsBackToSixtyDays`.
5. Saving the split again from an older app (no `setDueDate`) keeps each part's own date. → `olderAppSplitSaveKeepsPartDates`.

---

### Task 1: Migration, entities, ledger due dates and the settle question

**Files:**
- Create: `backend/src/main/resources/db/migration/V361__loan_due_dates.sql`
- Modify:
  - `backend/src/main/java/com/finora/entity/LoanEntry.java`
  - `backend/src/main/java/com/finora/entity/SplitPart.java`
  - `PeopleLedger.java`, `PeopleLedgerService.java` and `PeopleSuggestions.java`, all in `backend/src/main/java/com/finora/people/`
- Test:
  - `backend/src/test/java/com/finora/people/PeopleLedgerTest.java`
  - `backend/src/test/java/com/finora/people/PeopleSuggestionsTest.java`

**Interfaces (produces):**
- `LoanEntry.getDueDate()` and `setDueDate(LocalDate)`, and the same on `SplitPart`.
- `PeopleLedger.PartView` gains `LocalDate dueDate` (the old constructors pass null).
- `LoanEntry` input: the ledger reads `getDueDate()`.
- `PeopleLedger.OpenItem` gains `LocalDate dueDate`, `UUID entryId` and `UUID partId`.
- `PeopleSuggestions.Suggestion` gains `LocalDate dueDate`: the passed due date that raised SETTLE or SETTLE_OWED, otherwise null.

- [ ] **Write failing tests.**
  - Ledger:
    - An open LENT entry's due date appears on its `OpenItem`, together with its `entryId`.
    - A split part's due date and `partId` appear on its `OpenItem`.
    - `partlyPaidLoanKeepsItsDueDate`
    - `dueDateFollowsJoinedPerson`
  - Suggestions:
    - Due 5 Dec: not asked on 5 Dec, asked on 6 Dec, with `dueDate=5 Dec` and ack `p|<entry>|due:2026-12-05`.
    - Due 10 days ahead on a 90-day-old loan: not asked.
    - `undatedOldLoanStillAsksBesideAFarDueDate`
    - `clearedDueDateFallsBackToSixtyDays`
    - No due date: the ack key is unchanged (`p|<entry>`).
- [ ] **Run them to make sure they fail:** `cd backend && ./mvnw -q test -Dtest='PeopleLedgerTest,PeopleSuggestionsTest'` → compile errors or FAIL.
- [ ] **Implement:**
  - V361: `ALTER TABLE loan_entries ADD COLUMN due_date DATE; ALTER TABLE split_parts ADD COLUMN due_date DATE;`
  - The entity fields.
  - `Event` gains `UUID entryId, UUID partId, LocalDate dueDate`.
  - The open deque keeps the Event, and `OpenItem` copies these fields from it.
  - In E:
    - Each open item is due on `due+1` when it has a due date, otherwise on `date+60`.
    - Ask when the earliest of those days is today or before.
    - The suffix comes from the earliest passed due date.
- [ ] **Run the tests to make sure they pass:** the same command → PASS.
- [ ] **Commit:** `feat(shared): loans and split parts carry a due date; settle question waits for it`

### Task 2: Endpoints, DTOs and the split request

**Files:**
- Modify:
  - In `backend/src/main/java/com/finora/people/`: `PeopleDtos.java`, `PeopleController.java`, `PeopleService.java` and `BillSplitService.java`.
  - `exception/ErrorCode.java` (TXN_027–029).
- Test:
  - `PeopleServiceTest` or the existing people IT (`PeopleControllerIT`).
  - `BillSplitServiceTest`.

**Interfaces (produces):**
- `PUT /people/entries/{id}/due-date` and `PUT /people/split-parts/{partId}/due-date`, both with body `DueDateRequest(LocalDate dueDate)`. Null clears the date. Both return 204.
- `EntryDto` gains `LocalDate dueDate`.
- `TimelineItem` gains `LocalDate dueDate`, `UUID partId` and `Boolean open`:
  - `open` is set on LENT and BORROWED rows (entry and part) and null elsewhere.
  - `dueDate` is set only while the row is open.
- `OpenItemDto` gains `LocalDate dueDate`.
- `PartDto` gains `LocalDate dueDate`.
- `SplitRequest` gains `LocalDate dueDate` and `Boolean setDueDate`:
  - True applies the date to every part (null clears it).
  - Null or false keeps each part's own date. New parts get none.
- Every new DTO component has a back-compatible constructor, as the earlier parts did.

- [ ] **Write failing tests.**
  - Entry endpoint:
    - Sets, clears and refuses: before the loan day (TXN_027), more than 10 years ahead (TXN_028), a PAID_BACK entry (TXN_029), another user's entry (404 as the others do).
  - Part endpoint:
    - The same refusals, plus a reimbursable part (TXN_029).
  - Person detail:
    - An open LENT row carries `dueDate` and `open=true`.
    - Once paid back, `open=false` and `dueDate=null`.
    - A split part row carries `partId`.
  - Split save:
    - `setDueDate=true` sets every part.
    - `olderAppSplitSaveKeepsPartDates`
    - The 7c repeat copy has no date.
- [ ] **Run them to make sure they fail.**
- [ ] **Implement:**
  - Audit the change with the existing people audit action, if entries are audited. Check `PeopleService.add` for its audit call and match it.
- [ ] **Run them to make sure they pass.** Then regenerate the OpenAPI types: `npm run generate:types` in frontend, mobile and admin-portal, as the drift check requires.
- [ ] **Commit:** `feat(shared): set or clear a loan's due date; one due date for a split's parts`

### Task 3: Web

**Files:**
- Modify:
  - `frontend/src/pages/Person.tsx`: the row line and the "Due date" action, with a small dialog: date input, Save, Remove, Cancel.
  - `frontend/src/components/people/PeopleModal.tsx`: payment details for a LENT or BORROWED answer.
  - `frontend/src/components/people/SplitBillModal.tsx`: "Due by (optional)". It's hidden for a reimbursement. With differing part dates it shows "Each person has their own date" until edited.
  - `frontend/src/components/people/PeopleQuestion.tsx`: settle line "was due 5 Dec".
  - The API client.
- Test: the matching `*.test.tsx` files.

- [ ] **Write failing tests:**
  - Person page: "Due 5 Dec" before the date. "Was due 5 Dec" with the warning class after it. No due text on a closed row.
  - The action saves through the right endpoint (entry vs part).
  - The Split modal sends `setDueDate: true` only when the field was touched.
  - The settle line text.
- [ ] **Run them to make sure they fail:** `cd frontend && npx -y node@22 node_modules/.bin/vitest run <files>`.
- [ ] **Implement.**
- [ ] **Make sure they pass,** then check the full web suite, `tsc` and lint.
- [ ] **Commit:** `feat(web): show and set due dates on loans and split bills`

### Task 4: Phone

**Files:**
- Modify:
  - `mobile/src/screens/PersonScreen.tsx`, with a `DateField` sheet.
  - `mobile/src/components/people/PeopleTransactionSection.tsx`
  - `mobile/src/components/people/SplitBillSheet.tsx`
  - `mobile/src/components/insights/PeopleLookAtRow.tsx`
  - `mobile/src/api/endpoints.ts`
- Test: the matching tests.

- [ ] **Do the same cycle as Task 3,** with `NODE_OPTIONS=--experimental-vm-modules npx -y node@22 node_modules/.bin/jest <files>`. Then check the full suite, `tsc` and lint.
- [ ] **Commit:** `feat(mobile): show and set due dates on loans and split bills`

### Task 5: Verify

- [ ] Backend: run `verify` (unit + IT) once. Max 2 heavy processes; never two Maven runs in one target.
- [ ] Value check on a local stack:
  - A ₹1,000 loan to "Kabir Test", due tomorrow.
  - Move the clock: the person page shows "Was due", and the settle question appears on the day after.
- [ ] Tap through in Chrome and on the iPhone sim. Bug pass. Then the PR.
