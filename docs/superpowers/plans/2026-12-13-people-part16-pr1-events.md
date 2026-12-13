# People Part 16 PR 1: events and tagging (server) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server can hold events ("Goa trip"), tag the user's own payments into them, and answer an
event summary (trip total, you paid, your share, office money, per person owed, bills), without changing
any other figure.

**Architecture:** Two new tables (`events`, `event_bills`) beside the People tables. `EventService` owns
writes and builds the summary by reading the existing `PeopleLedger` and `ReportRows` netting, so every
figure is the same number the rest of the app already shows. New endpoints under `/api/v1/people/events`;
nothing existing changes shape (older phone apps unaffected).

**Tech Stack:** Spring Boot, JPA, Flyway (Postgres), JUnit 5 + Testcontainers (`AbstractIntegrationTest`).

**Spec:** `docs/superpowers/specs/2026-12-13-people-part16-trips-design.md` (sections 5, 7, 8; this PR is
section 9 step 1).

## Global Constraints

- Migration is `V376__events.sql` (latest on main is V375, no open PR adds one; re-check right before push).
- Tagging, moving, removing, archiving and deleting an event change no figure anywhere else (spec 5).
- A bill is in at most one event; moving it is explicit (spec 5).
- Any plain payment of the user's can join, split or not; unsplit = all the user's own share (spec 5).
- Event dates never restrict which bills can be added (spec 5).
- Statuses: `ACTIVE`, `FINISHED`, `ARCHIVED`; "settled" is never stored (spec 5).
- Commit messages: lower-case subject, scope from the commitlint list (`backend`, `docs`), no
  Co-Authored-By or any AI trailer.
- Tests use invented names and amounts only.

## Review Focus

1. Two requests tag the same bill into two events at once: one wins; the other gets TXN_030, never a 500.
2. Another user's bill id or event id: answered as not found (TXN_NOT_FOUND), never revealing it exists.
3. A tagged bill later deleted (soft delete, `deleted_at`) or turned into a transfer: drops out of every
   event figure and the bill list marks it `counted=false`; no error.
4. A person reached by two joined UPI ids appears once in the event's people, under the main key.
5. A tagged bill with a linked refund: trip total and your share are net of the refund, matching Reports.

Each has a test in the task that owns it (marked "RF n").

---

### Task 1: Tables, entities, purge, export, change stamp

**Files:**
- Create: `backend/src/main/resources/db/migration/V376__events.sql`
- Create: `backend/src/main/java/com/finora/entity/Event.java`, `EventBill.java`
- Create: `backend/src/main/java/com/finora/repository/EventRepository.java`, `EventBillRepository.java`
- Modify: `backend/src/main/java/com/finora/people/PeopleData.java` (purge + export)
- Modify: `backend/src/main/java/com/finora/service/ChangeStampService.java` (SQL, transactions section)
- Test: `backend/src/test/java/com/finora/people/EventDataIT.java`

**Interfaces:**
- Produces: `Event` (id, userId, name, startDate, endDate, status `Event.Status {ACTIVE, FINISHED, ARCHIVED}`,
  createdAt, updatedAt); `EventBill` (eventId, userId, billTxnId, createdAt);
  `EventRepository.findByUserIdOrderByCreatedAtDesc(UUID)`, `findByIdAndUserId(UUID, UUID)`,
  `deleteByUserId(UUID)`; `EventBillRepository.findByUserIdAndEventId(UUID, UUID)`,
  `findByUserIdAndBillTxnId(UUID, UUID)`, `findByUserIdAndBillTxnIdIn(UUID, Collection<UUID>)`,
  `deleteByUserId(UUID)`; `PeopleData.EventExport(name, startDate, endDate, status, createdAt, List<UUID> billTransactionIds)`.

Migration:
```sql
CREATE TABLE events (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       VARCHAR(60) NOT NULL,
    start_date DATE,
    end_date   DATE,
    status     VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'FINISHED', 'ARCHIVED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);
CREATE INDEX idx_events_user ON events (user_id);

CREATE TABLE event_bills (
    event_id    UUID NOT NULL REFERENCES events (id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    bill_txn_id UUID NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id, bill_txn_id),
    CONSTRAINT uq_event_bills_bill UNIQUE (bill_txn_id)
);
CREATE INDEX idx_event_bills_user ON event_bills (user_id);
```

- [ ] **Step 1: Write the failing tests** in `EventDataIT`:
  - `purgeClearsEvents`: save an event with one tagged bill, `peopleData.deleteByUserId(userId)`; both
    repositories return nothing for the user.
  - `exportCarriesEvents`: `peopleData.exportFor(userId).events()` has one `EventExport` with the name,
    status `ACTIVE` and the bill id; `size()` counts 2 (event + bill).
  - `taggingMovesTheChangeStamp`: stamp before != stamp after inserting an `EventBill`; same for renaming
    the event (`ChangeStampService` stamp for the user).
  - `oneEventPerBill`: saving a second `EventBill` for the same bill in another event throws
    `DataIntegrityViolationException`.
- [ ] **Step 2: Run** `cd backend && ./mvnw -q verify -Dtest=none -Dsurefire.failIfNoSpecifiedTests=false -Dit.test=EventDataIT -Dfailsafe.failIfNoSpecifiedTests=false`
  Expected: FAIL (compile: `Event` missing).
- [ ] **Step 3: Implement** the migration, entities, repositories; `PeopleData.deleteByUserId` deletes
  `event_bills` then `events` (the user row is anonymized, cascade never fires — same reason as
  `people_push_days`); `PeopleExport` gains `List<EventExport> events` (EMPTY and `size()` updated);
  `ChangeStampService.SQL` adds `events` (ORDER BY id) and `event_bills` (ORDER BY event_id, bill_txn_id)
  hashes to the transactions section, and the bind-parameter count follows.
- [ ] **Step 4: Run** EventDataIT, plus `DataExportServiceTest` and `ChangeStampControllerIT` (guards on
  purge-to-export and stamp params). Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): events and event bills tables for people part 16`

### Task 2: Create, edit, list, delete events; tag and untag bills

**Files:**
- Create: `backend/src/main/java/com/finora/people/EventService.java`
- Modify: `backend/src/main/java/com/finora/people/PeopleDtos.java`, `PeopleController.java`
  (setter-injected `EventService`, like `splits`), `backend/src/main/java/com/finora/exception/ErrorCode.java`
- Test: `backend/src/test/java/com/finora/people/EventIT.java`

**Interfaces:**
- Consumes: Task 1 entities and repositories.
- Produces (DTOs in `PeopleDtos`):
  - `EventRequest(String name, LocalDate startDate, LocalDate endDate, Event.Status status)` — status
    null on create = ACTIVE, null on edit = unchanged.
  - `EventBillsRequest(List<UUID> billIds, boolean move)` — 1..200 ids.
  - `EventRefDto(UUID id, String name, Event.Status status)`.
  - `EventListItemDto(UUID id, String name, LocalDate startDate, LocalDate endDate, Event.Status status, int billCount, BigDecimal total)`.
- `EventService` methods: `List<EventListItemDto> list(UUID userId)`, `EventDto create(UUID userId, EventRequest)`,
  `EventDto edit(UUID userId, UUID eventId, EventRequest)`, `void delete(UUID userId, UUID eventId)`,
  `EventDto addBills(UUID userId, UUID eventId, EventBillsRequest)`, `EventDto removeBill(UUID userId, UUID eventId, UUID billId)`,
  `EventRefDto eventOfBill(UUID userId, UUID billId)` (null when none). `EventDto` comes from Task 3; until
  then these return `summary(...)` stubbed to name/dates/status only.
- Endpoints (all `/api/v1/people`):
  `GET /events`, `POST /events`, `GET /events/{id}`, `PUT /events/{id}`, `DELETE /events/{id}`,
  `PUT /events/{id}/bills`, `DELETE /events/{id}/bills/{billId}`, `GET /events/of-bill/{billId}`.
- Error codes: `PEOPLE_EVENT_BILL_TAKEN("TXN_030", CONFLICT, "This payment is already in another event.")`;
  `PEOPLE_EVENT_NOT_A_BILL("TXN_033", UNPROCESSABLE_ENTITY, "Only your own payments can go in an event.")`.

Rules: name trimmed, 1..60 chars, else `VALIDATION_ERROR`; end before start → `VALIDATION_ERROR`; unknown
or other user's event or bill → `TXN_NOT_FOUND`; a bill must be the user's, not deleted, and
`PeopleLedger.isBill` (plain expense) → else TXN_033; a bill in another event: `move=false` → TXN_030 (the
whole request changes nothing), `move=true` → moved; a bill already in this event is a no-op; the unique
constraint losing a race maps to TXN_030. Writes take `PeopleService.oneWriteAtATime(userId)` (package-private; `EventService` is in the same package). List order: ACTIVE and FINISHED by newest created first, ARCHIVED last.

- [ ] **Step 1: Write the failing tests** in `EventIT` (setup like `BillSplitIT`: user, account, Food
  category, `txn(...)` helper):
  - `createsAndListsAnEvent`: create "Goa trip" 18–22 of this month; list has it with status ACTIVE,
    billCount 0, total 0.
  - `refusesABadName`: "" and a 61-char name → VALIDATION_ERROR; "  Goa  " is saved as "Goa".
  - `refusesEndBeforeStart` → VALIDATION_ERROR.
  - `tagsAndUntagsBills`: add two expenses → billCount 2; remove one → 1; `eventOfBill` follows.
  - `refusesMoneyInAndTransfers`: an INCOME row and a transfer row → TXN_033, nothing tagged.
  - `aBillInAnotherEventNeedsMove`: bill in event A; add to B with move=false → TXN_030 and B unchanged
    (also when the request holds a second, free bill); move=true → in B, not A.
  - RF 1 `sameBillTwoEventsAtOnce`: two threads tag one bill into A and B; exactly one succeeds, the other
    gets TXN_030.
  - RF 2 `otherUsersIdsAreNotFound`: another user's event id and bill id → TXN_NOT_FOUND on get, edit,
    delete, addBills, removeBill, eventOfBill.
  - `datesDoNotLimitBills`: event 18–22; a bill dated the 2nd tags fine.
  - `deleteKeepsThePayments`: delete the event; the bills and their split are untouched; `eventOfBill` null.
  - `statusChanges`: edit to FINISHED then ARCHIVED; list puts ARCHIVED last.
- [ ] **Step 2: Run** `./mvnw -q verify ... -Dit.test=EventIT ...` Expected: FAIL (no `EventService`).
- [ ] **Step 3: Implement** `EventService`, DTOs, endpoints, error codes as above.
- [ ] **Step 4: Run** EventIT and `PeopleControllerIT`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): create events and tag payments into them`

### Task 3: Event summary figures

**Files:**
- Modify: `EventService.java`, `PeopleDtos.java`
- Test: `backend/src/test/java/com/finora/people/EventSummaryIT.java`

**Interfaces:**
- Consumes: `PeopleLedgerService.forUser(userId)`, `ReportRows.forUser(userId)` (`reportable(rows)`,
  `netting(rows)`), `PeopleLedger.partStatus()`, `splitsOf`, `openItems(personKey)`, `personOf(key)`,
  `PersonNames` for labels, `RefundNetting.from(rows).reportableAmount(t)`.
- Produces:
  - `EventDto(UUID id, String name, LocalDate startDate, LocalDate endDate, Event.Status status, EventFigures figures, List<EventPersonDto> people, List<EventBillDto> bills)`.
  - `EventFigures(BigDecimal total, BigDecimal youPaid, BigDecimal yourShare, BigDecimal owedToYou, BigDecimal youOwe, BigDecimal net, EventOffice office)`;
    `EventOffice(BigDecimal total, BigDecimal received, BigDecimal waiting)` or null with no reimbursable bill.
  - `EventPersonDto(String personKey, String name, BigDecimal theirPart, BigDecimal paid, BigDecimal letGo, BigDecimal owedToYou, BigDecimal youOwe)`.
  - `EventBillDto(UUID txnId, LocalDate date, String title, BigDecimal amount, BigDecimal yourShare, boolean split, boolean reimbursable, boolean counted)`.

Definitions (counted bills = tagged, not deleted, `isBill`; others listed with `counted=false`, zeros):
- `amount` / `total`: `RefundNetting.from(rows).reportableAmount(bill)` (net of linked refunds, before people).
- `yourShare` per bill: exactly what Reports counts as the user's spending for that bill (via
  `ReportRows.forUser` netting over reportable rows; a lent payment not let go counts 0; a let-go amount
  counts as Reports counts it). Figures `yourShare` = sum.
- `youPaid` = `total` (PR 3 adds friend-paid bills).
- Per person (key through `personOf`, so joined ids are one person): from split parts of non-reimbursable
  splits on counted bills: `theirPart` = sum `PartStatus.counted`, `paid` = sum `paid`, `letGo` = parts let
  go, `owedToYou` = sum `left`; plus a LENT entry on a counted bill: its amount into `theirPart` and the
  `OpenItem.left` with that `txnId` into `owedToYou`. `youOwe` = 0 in this PR. Figures `owedToYou` = sum;
  `youOwe` = 0; `net` = owedToYou − youOwe.
- Office: reimbursable splits on counted bills: `total` = counted, `received` = paid, `waiting` = left.
- Order: people by owedToYou desc then name; bills by date desc.

- [ ] **Step 1: Write the failing tests** in `EventSummaryIT` (amounts invented):
  - `unsplitBillIsAllYours`: 1,200 food bill tagged → total 1,200, youPaid 1,200, yourShare 1,200, no people.
  - `splitBillGivesPeopleTheirParts`: 3,000 bill split equally with Rahul and Priya → yourShare 1,000;
    Rahul theirPart 1,000 owedToYou 1,000; Rahul pays 400 (credit linked as part payment) → paid 400,
    owedToYou 600; figures owedToYou 1,600, net 1,600.
  - `lentPaymentCountsForThePerson`: 500 paid to Rahul marked Lent, tagged → yourShare 0, Rahul theirPart
    500, owedToYou 500.
  - `letGoPart`: Priya's part let go → letGo 1,000, owedToYou 0, yourShare matches Reports.
  - `officeBillShownApart`: 2,400 bill split reimbursable → office total 2,400, waiting 2,400, yourShare 0.
  - RF 3 `deletedOrTransferBillDropsOut`: tag two bills, soft-delete one and mark the other a transfer →
    both `counted=false`, total = 0 from them, no error.
  - RF 4 `joinedPersonAppearsOnce`: Rahul's two UPI ids joined, a part under each → one EventPersonDto
    under the main key with both parts.
  - RF 5 `refundIsNetted`: 4,000 bill with a linked 1,000 refund → amount 3,000, total 3,000, yourShare
    equals Reports' spending for that bill.
  - `yourShareMatchesReports`: for each of the above bills, the bill's yourShare equals the month's Reports
    spending for a user holding only that bill (`ReportService`).
  - `taggingChangesNoFigure`: snapshot Reports month totals, People balances and `/people/spending-adjustments`
    before tagging every bill above, after tagging, after untagging, after deleting the event: all equal.
- [ ] **Step 2: Run** `-Dit.test=EventSummaryIT`. Expected: FAIL (figures missing).
- [ ] **Step 3: Implement** `EventService.summary(userId, eventId)`; `list` totals reuse it per event.
- [ ] **Step 4: Run** EventSummaryIT, EventIT, EventDataIT. Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): event summary with trip total, your share and people`

### Task 4: API types and full verification

**Files:**
- Modify: generated API types in `frontend`, `mobile`, `admin-portal` (`npm run generate:types` in each,
  as the OpenAPI drift check requires all three).

- [ ] **Step 1: Regenerate types** in each of the three apps; `git diff --stat` shows only additions for
  the new event DTOs/endpoints.
- [ ] **Step 2: Run** the backend unit suite `./mvnw -q test` and the People + report ITs
  `-Dit.test='*People*IT,Event*IT,BillSplitIT,SplitRepeatIT,ReimbursementIT,WithPeopleReportIT,ChangeStamp*IT,PayeeKeyCarryGuardIT'`;
  `npx tsc -b` in frontend and admin-portal, `npm run typecheck` in mobile.
  Expected: all PASS; record counts in the PR body.
- [ ] **Step 3: Commit** `chore(backend): api types for events`

PR body states: server only, no screen yet; nothing existing changes shape; PR CI skips backend ITs on
this public repo, so the IT set above was run locally.
