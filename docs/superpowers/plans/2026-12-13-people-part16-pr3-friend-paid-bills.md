# People Part 16 PR 3: Bills a Friend Paid -- Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a trip page the user can add a bill a friend paid; their own part shows as "You owe Priya", is
closed by paying back, cash or cancelling out, and counts as spending in that bill's category in the month
it was covered.

**Architecture:** Two new tables hold the typed bill and its parts. `PeopleLedger` reads the user's part as a
movement of the payer's balance (a BORROWED-kind event), so balances, open items, reminders and the settle
question already treat it as money the user owes. While the balance walk closes such an event, the ledger
records what closed it ("covers"). Each cover becomes a ledger-made spending row that `ReportRows` adds to
the rows it hands every report, in the bill's category, dated the day it was covered. "With people" gets one
new line listing those rows. Ships as **two PRs**: 3a server (Tasks 1-8), 3b web + phone (Tasks 9-14).

**Tech Stack:** Spring Boot / JPA / Flyway (backend), React + TanStack Query (web), Expo / React Native (phone).

**Spec:** `docs/superpowers/specs/2026-12-13-people-part16-trips-design.md` (§2 D1-D5, §6, §7, §8).
PRs 1 (#2833) and 2 (#2835) are merged.

## Global Constraints

- Every figure outside an event stays exactly right; an event changes no figure by itself (spec §3 anti-goals).
- No payment in any list the bank never made: ledger-made rows feed totals only, never a list of payments.
- A credit or debit is counted once: as a share, a split payment, a repayment of a borrowing, or paying a friend-paid bill. Never twice.
- Paise: friend-bill parts divide exactly with `BillSplitService.divide`, the leftover going to the **payer** (the payer sits in the `yours` slot).
- "Let go" is never offered on what the user owes (11-27 design D2).
- Older phone apps never see events, but they read person pages: a friend-paid part must reach them under a kind they already have (BORROWED), never crash them, and never offer an action the server refuses without a reason.
- Commit messages carry no AI-attribution trailer (repo CLAUDE.md). Invented names and amounts only in tests.
- Flyway: the next free version at planning time is **V377**. Re-check `origin/main` and open PRs before Task 1.
- Error codes: the next free is **TXN_034**.

## Rulings made while planning (Sid can overturn any)

- **R1. Editing a friend-paid bill:** blocked only when **money** (a bank repayment or cash) has paid some of the user's part. A part that is only **cancelled out** stays editable, because the cancel-out is worked out again on every read and edits just re-net it. Spec §6 says "paid or cancelled". Read literally, a typo could never be fixed for anyone who also owes the user, since the cancel-out happens by itself. Cost if wrong: an edit after a cancel-out moves spending between categories or months without asking.
- **R2. A REPAID debit tagged into an event** (left open from PR 1) is not counted in the trip total or your share. It shows greyed as "Paying back". The friend-paid bill it pays back is already in the trip. Cost if wrong: a trip total that leaves out a repayment someone expected to see added.
- **R3. Trip people, both sides (D3):** `owedToYou` = what they still owe **before** cancel-outs (left + covered by friend bills). `youOwe` = your parts of their bills less what **money** paid. The row's net is `owedToYou − youOwe`. That way the trip shows both sides and the net, as D3 asks.
- **R4. Payer and parts:** a friend-paid bill stores one part per person other than the payer. The user's part has `person_key` NULL. The payer's own part is `total − sum(parts)` and is never stored. The payer may not also appear as a part.

## Review Focus

1. A repayment larger than the friend-bill part, with an older borrowing open: money back closes the oldest first, and only the friend-bill share of it becomes spending. Tested in Task 2 `repaidClosesOldestFirst`.
2. A cancel-out where the friend's bill is later than the user's own bank bill: spending is dated the later of the two and lands in the friend bill's category, while the source bill's month is unchanged. Tested in Task 2 `cancelOutDatedLater` and Task 5 `coveredMonthTies`.
3. A month that has only ledger-made spending and no bank rows: Reports still show it, and every report service passes its own date window. Tested in Task 4 `onlyLedgerSpendingMonth`.
4. A ledger-made row reaching a list (biggest spends, transaction lists, merchant tops): it must not. Tested in Task 4 `ledgerRowsNeverListed`.
5. An older phone app opening a person page with a friend-paid part: it shows "You borrowed ₹X" and offers no due-date action on it. Tested in Task 7 `friendPartReachesOldAppsAsBorrowed`; checked against the 1.2.4 store build in Task 14.

---

## PR 3a: server

### Task 1: Tables, entities, repositories

**Files:**
- Create: `backend/src/main/resources/db/migration/V377__event_other_bills.sql`
- Create: `backend/src/main/java/com/finora/entity/EventOtherBill.java`, `EventOtherBillPart.java`
- Create: `backend/src/main/java/com/finora/repository/EventOtherBillRepository.java`, `EventOtherBillPartRepository.java`
- Test: `backend/src/test/java/com/finora/people/EventOtherBillDataIT.java`

**Interfaces:**
- Produces: `EventOtherBill` (id, eventId, userId, payerKey, billDate, total, note, categoryId nullable, mode `BillSplit.Mode`, payerParts Integer, createdAt, updatedAt); `EventOtherBillPart` (id, otherBillId, userId, personKey nullable = the user, position, amount, parts Integer).
- Repos: `findByUserId(UUID)`, `findByEventId(UUID)`, `findByEventIdIn(Collection<UUID>)`, `existsByEventId(UUID)`; parts: `findByUserId(UUID)`, `findByOtherBillIdOrderByPositionAsc(UUID)`, `deleteByOtherBillId(UUID)`.

- [ ] **Step 1: Write `EventOtherBillDataIT`**, with these tests:
  - `savesBillAndParts`: one bill (total 6000.00, note "Sample dinner", mode EQUAL) and two parts (user NULL 2000.00, typed person 2000.00) read back equal.
  - `oneUserPartPerBill`: a second part with NULL `person_key` on the same bill fails with `DataIntegrityViolationException`.
  - `cascadesWithEvent`: deleting the event removes the bill and its parts.
  - `cascadesWithUser`: deleting the user removes all of it.
  - `categoryDeleteKeepsBill`: deleting the category leaves the bill with `categoryId` null.
- [ ] **Step 2: Run it.** `./mvnw -q verify -Dit.test=EventOtherBillDataIT -Dtest=NoSuchTest -Dsurefire.failIfNoSpecifiedTests=false`. Expected: FAIL, because the classes don't exist yet.
- [ ] **Step 3: Write V377.** `event_other_bills` has these columns:
  - `user_id` and `event_id`, each referencing its table ON DELETE CASCADE
  - `payer_key VARCHAR(200) NOT NULL`
  - `bill_date DATE NOT NULL`
  - `total NUMERIC(14,2) NOT NULL CHECK (total > 0)`
  - `note VARCHAR(60) NOT NULL`
  - `category_id UUID REFERENCES categories (id) ON DELETE SET NULL`
  - `mode VARCHAR(10) NOT NULL CHECK (mode IN ('EQUAL','AMOUNT','PARTS'))`
  - `payer_parts INT`
  - timestamps

  `event_other_bill_parts` has `other_bill_id` (ON DELETE CASCADE), `user_id` (ON DELETE CASCADE), `person_key VARCHAR(200)` (NULL means the user), `position INT NOT NULL`, `amount NUMERIC(14,2) NOT NULL CHECK (amount > 0)` and `parts INT`. Indexes:
  - on `user_id` and `event_id`
  - `UNIQUE (other_bill_id) WHERE person_key IS NULL`
  - `UNIQUE (other_bill_id, person_key)`

  Head the file with a comment in the style of V376.
- [ ] **Step 4: Write the entities and repositories** in the style of `BillSplit` and `SplitPart`.
- [ ] **Step 5: Run it.** Same command. Expected: PASS, 5 tests.
- [ ] **Step 6: Commit.** `feat(people): tables for bills a friend paid (V377)`

### Task 2: The ledger reads friend-paid bills

**Files:**
- Modify: `backend/src/main/java/com/finora/people/PeopleLedger.java`
- Test: `backend/src/test/java/com/finora/people/PeopleLedgerFriendBillTest.java`

**Interfaces:**
- Produces:
  - `record OtherBillView(UUID otherBillId, String payerKey, LocalDate date, UUID categoryId, BigDecimal userPart)`.
  - The `build(...)` overload gains a `Collection<OtherBillView> otherBills` after `splits`. The existing overloads pass `List.of()`.
  - `enum CoverKind { REPAID, CASH, COVERED }`.
  - `record FriendSpend(UUID otherBillId, UUID categoryId, LocalDate date, BigDecimal amount, CoverKind via, UUID sourceId)`. `sourceId` is the REPAID debit, the cash entry, or for COVERED the bank row or split part whose money the user is owed.
  - `List<FriendSpend> friendSpending()`, oldest first.
  - `Map<UUID, BigDecimal> otherBillLeft()`: still owed per friend bill.
  - `Map<UUID, BigDecimal> otherBillPaidWithMoney()`: REPAID + CASH per friend bill.
  - `PartStatus` gains `coveredByFriendBill`. `left` excludes it, `paid` does not include it.
  - `OpenItem` gains `UUID otherBillId`.

- [ ] **Step 1: Write the failing tests.** Use invented keys `vpa:priya.sample` and `vpa:rahul.sample` and the existing builders in `PeopleLedgerTest`.
  - `youOweOnFriendBill`: Priya's bill on 6 Dec with a user part of 2000 gives `balances().get(priya).owedToUser() == -2000`. `openItems(priya)` has one item: kind `BORROWED`, left 2000, and `otherBillId` set. `friendSpending()` is empty.
  - `repaidCountsInBillCategory`: add a REPAID debit of 2000 to Priya on 10 Dec. `friendSpending()` is `[FriendSpend(bill, dining, 10 Dec, 2000, REPAID, debit)]`, the debit is still in `droppedIds()`, and Priya has no balance.
  - `repaidClosesOldestFirst`: a BORROWED credit of 1000 on 1 Dec, then the friend bill of 2000 on 6 Dec, then REPAID 2500 on 10 Dec. That gives FriendSpend 1500 and a balance of -500.
  - `cashCovers`: CASH_SETTLED from the user, 2000, saved on 11 Dec, gives FriendSpend `CASH` dated 11 Dec.
  - `cancelOutWithSplitPart`: Rahul's part of 3000 on a hotel bill dated 20 Nov, and Rahul's friend bill on 6 Dec with a user part of 2000.
    - Rahul's balance is +1000.
    - FriendSpend is `COVERED` 2000, dated 6 Dec, with `sourceId` = the part.
    - Rahul's part status has left 1000, covered 2000 and paid 0.
  - `cancelOutDatedLater`: the friend bill comes first (1 Dec, user part 2000) and Rahul's part (3000) on a hotel bill dated 8 Dec. FriendSpend `COVERED` is dated 8 Dec.
  - `cancelOutWithLent`: LENT 5000 to Rahul on 1 Dec and the friend bill (2000) on 6 Dec give `COVERED` 2000 with `sourceId` = the lent debit. The lent debit stays in `droppedIds()`.
  - `userLeftOut`: a friend bill with a user part of 0 makes no event, no balance and no spending.
  - `oneCoverPerRupee`: with the friend bill at 2000, REPAID 1000 and Rahul's part 3000 open, the result is at most 2000 of FriendSpend in total, ordered by date.
- [ ] **Step 2: Run** `./mvnw -q test -Dtest=PeopleLedgerFriendBillTest`. Expected: FAIL to compile.
- [ ] **Step 3: Implement.**
  - Each `OtherBillView` with `userPart > 0` adds an `Event(payerMain, date, -userPart, Cap.NONE, false, null, "BORROWED", null, null, null)` that carries `otherBillId`. Add that field to `Event` and `OpenItem`.
  - In `balances()`, when `rest` meets an open `head` and exactly one of `head.event` or `e` carries an `otherBillId`, record a cover for the `min(|head|, |rest|)` taken.
  - Its kind depends on the other side: REPAID gives REPAID; CASH_SETTLED from the user gives CASH; any event that opened "they owe the user" (LENT, a split part) gives COVERED.
  - Date it `e.date()`, which is the later of the two because events are sorted.
  - A watched split part closed by a friend-bill event fills a fourth slot, `closed[3]`, which becomes `coveredByFriendBill`.
  - Pass a `Map<UUID, OtherBillView>` into `balances()` so the cover can read `categoryId`.
- [ ] **Step 4: Run** the same command, then `./mvnw -q test -Dtest='PeopleLedger*Test'`. Expected: PASS; the existing ledger tests don't change.
- [ ] **Step 5: Commit.** `feat(people): the ledger reads bills a friend paid and what covered them`

### Task 3: Load friend-paid bills into every ledger

**Files:**
- Modify: `backend/src/main/java/com/finora/people/PeopleLedgerService.java`
- Test: `backend/src/test/java/com/finora/people/PeopleFiguresIT.java` (add a test)

**Interfaces:**
- Consumes: Task 1 repos; Task 2 `OtherBillView`.
- Produces: `List<PeopleLedger.OtherBillView> otherBillsOf(UUID userId)` (user part = the part with null `personKey`, else 0); `forUser` passes it; a user with only friend-paid bills no longer gets `PeopleLedger.empty`.

- [ ] **Step 1: Write `friendBillMovesBalance`.** After saving a friend bill straight through the repos, `GET /api/v1/people` lists Priya with `owedToUser` -2000.00.
- [ ] **Step 2: Run** `./mvnw -q verify -Dit.test=PeopleFiguresIT -Dtest=NoSuchTest -Dsurefire.failIfNoSpecifiedTests=false`. Expected: FAIL (Priya absent).
- [ ] **Step 3: Implement** `otherBillsOf`, setter-injecting it like `setSplits`. Include it in the empty-check in `forUser`.
- [ ] **Step 4: Run.** Expected: PASS, and the whole `PeopleFiguresIT` passes.
- [ ] **Step 5: Commit.** `feat(people): every ledger reads bills a friend paid`

### Task 4: Reports count the covered spending

**Files:**
- Modify: `backend/src/main/java/com/finora/people/ReportRows.java`, `backend/src/main/java/com/finora/entity/Transaction.java` (one `@Transient` flag)
- Modify every caller of `reportable(`: `AnalyticsService` (6), `ReportService` (3), `BudgetService` (3), `InsightsService`, `DashboardService`, `AdvancedReportService`, `EventSummary`
- Test: `backend/src/test/java/com/finora/people/FriendBillReportsIT.java`; `ReportRowsGuardTest` stays green

**Interfaces:**
- Produces:
  - `record ReportRows.Window(LocalDate from, LocalDate to)`, with `Window.ALL` (no bounds) and `Window.NONE` (no ledger-made rows).
  - `reportable(UUID userId, Collection<Transaction> rows, Window window)` and `ForUser.reportable(rows, window)`. **The two-argument forms are removed**, so every caller has to state its window.
  - `Transaction.isMadeByLedger()`: `@Transient`, false for every stored row.
  - A ledger-made row has:
    - id `UUID.nameUUIDFromBytes(("friend-spend:" + otherBillId + ":" + via + ":" + sourceId).getBytes(UTF_8))`
    - the user's `userId`, a null `accountId`, and `txnType` EXPENSE with `reconciliationStatus` OK
    - `txnDate` = `FriendSpend.date`, `amount`, `categoryId`, `merchant` = the payer's label and `description` = the bill note
    - `madeByLedger` true

- [ ] **Step 1: Write `FriendBillReportsIT`.** Set up categories Dining and Transfers, a 2000 bank debit to Priya in Transfers on 10 Dec answered REPAID, and Priya's friend bill (dinner, Dining, user part 2000, 6 Dec). Tests:
  - `repaidLandsInBillCategory`: December Reports show Dining +2000 and Transfers unchanged, and total spending +2000 against no answers.
  - `onlyLedgerSpendingMonth`: cash 2000 in a month with no bank rows; that month's spending is 2000, in Dining.
  - `budgetsSeeIt`: a Dining budget for December has 2000 spent.
  - `ledgerRowsNeverListed`: none of these show a ledger-made row: Reports' biggest spends, the dashboard's recent list, Analytics' merchant tops, Insights' biggest category items, or the Transactions list. Assert by id.
  - `eventSummaryAddsNone`: the trip total is unchanged by the repayment (`Window.NONE`).
- [ ] **Step 2: Run** `./mvnw -q verify -Dit.test=FriendBillReportsIT ...`. Expected: FAIL.
- [ ] **Step 3: Implement** `Window` and the extra rows, then go through each caller:
  - A caller that fetched rows by `from`/`to` passes `Window.of(from, to)`.
  - A caller that read all rows passes `Window.ALL`.
  - `EventSummary` passes `Window.NONE`.

  Wherever a caller builds a list of single payments (biggest spends, recent, merchant tops, anything that emits a txn id), filter out `isMadeByLedger()` rows. Log each call site's choice in the ledger as you go.
- [ ] **Step 4: Run** `./mvnw -q verify -Dit.test='FriendBillReportsIT,*Report*IT,*Analytics*IT,*Budget*IT,*Insights*IT,*Dashboard*IT' -Dtest='ReportRowsGuardTest,*Report*Test,*Analytics*Test' -Dsurefire.failIfNoSpecifiedTests=false`. Expected: PASS everywhere.
- [ ] **Step 5: Commit.** `feat(people): your part of a friend's bill counts as spending when covered`

### Task 5: "With people" lists it

**Files:**
- Modify: `backend/src/main/java/com/finora/dto/ReportDto.java` (`WithPeople` gets `PeopleLine friendBills`; doc states the new tie), `WithPeopleSection.java`
- Test: `backend/src/test/java/com/finora/people/WithPeopleReportIT.java` (add tests)

**Interfaces:**
- Produces: `WithPeople(notSpending, cameBack, letGo, settledInCash, friendBills)`. Its kind is `"FRIEND_BILL"`. Each item has a null `txnId`, `date` = the cover date, `label` = "<payer label>: <note>", and `amount`. The line is null when there is nothing to list.

- [ ] **Step 1: Write the tests.**
  - `friendBillLineListsCover`: December lists one item of 2000 dated 10 Dec.
  - `coveredMonthTies`: in a cancel-out where Rahul's part sits on a November bill and the cover lands in December, December's `expense` = spending with no answers − sum(notSpending) + friendBills.amount. Assert with numbers.
  - `tieHoldsWithRepaid`: the same equation holds in the REPAID month.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `WithPeopleSection.of` reads `ledger.friendSpending()` for the month. The payer label comes from `personName`.
- [ ] **Step 4: Run** `WithPeopleReportIT` and `ReportRowsWithPeopleTest`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(people): With people lists your part of bills friends paid`

### Task 6: Add, edit and delete a friend-paid bill

**Files:**
- Create: `backend/src/main/java/com/finora/people/FriendBillService.java`
- Modify: `PeopleController.java`, `PeopleDtos.java`, `ErrorCode.java`, `EventService.java` (delete refusal)
- Test: `backend/src/test/java/com/finora/people/FriendBillIT.java`

**Interfaces:**
- Consumes: `BillSplitService.divide(total, each, yours)`; `PeopleService.oneWriteAtATime`, `knownPerson`, `newTypedPerson`, `PersonNames.trimmed/allowed`; ledger `otherBillPaidWithMoney()`.
- Produces:
  - `record OtherBillRequest(String payerKey, String payerNewName /* exactly one of the two */, @NotNull LocalDate date, @NotNull @Positive BigDecimal total, @NotBlank @Size(max=60) String note, UUID categoryId, @NotNull BillSplit.Mode mode, Integer payerParts, Boolean includeMe, Integer myParts, BigDecimal myAmount, @NotNull @Size(max=20) List<PartRequest> parts)`. `PartRequest` is the split one: personKey, newName, amount, parts.
  - Endpoints:
    - `POST /api/v1/people/events/{eventId}/other-bills` returns 201 `EventDto`.
    - `PUT /api/v1/people/events/{eventId}/other-bills/{otherBillId}` returns `EventDto`.
    - `DELETE /api/v1/people/events/{eventId}/other-bills/{otherBillId}` returns `EventDto`. Delete is also the Undo.
  - Errors:
    - `PEOPLE_FRIEND_BILL_PAID("TXN_034", CONFLICT, "You've already paid some of this back, so it can't be changed or deleted.")`. Its message names who and how much, like `paidRefusal`.
    - `PEOPLE_EVENT_HAS_FRIEND_BILLS("TXN_035", CONFLICT, "This event has bills friends paid. Remove those first, or archive it.")`.

- [ ] **Step 1: Write `FriendBillIT`**, with these tests:
  - `addsAndOwes`: an EQUAL bill of 1000.00 among the payer, the user and Rahul gives the user part 333.33 and Rahul 333.33, with the payer keeping 333.34. The response figures show `youOwe` 333.33.
  - `amountsMustFit`: parts above the total give `PEOPLE_SPLIT_TOO_MUCH`.
  - `payerNotAPart`: the payer listed as a part gives `VALIDATION_ERROR`.
  - `someoneNewPayer`: `payerNewName` "Sample Kiran" makes a typed person, and the balance appears under them.
  - `editFreeUntilPaid`: an edit before any repayment changes the part.
  - `editRefusedAfterRepaid`: after a 100 REPAID debit to the payer, an edit gives 409 TXN_034 with the amount in the message.
  - `editAllowedAfterOnlyCancelOut`: after an automatic cancel-out only, the edit succeeds (R1).
  - `deleteRefusedAfterCash`: cash from the user refuses the delete.
  - `eventDeleteRefusedWithFriendBills`: gives 409 TXN_035.
  - `archiveAllowedWithFriendBills`.
  - `otherUsersBillIs404`.
  - `zeroOrNegativeTotal422`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement `FriendBillService`.**
  - Validate in `BillSplitService.save`'s order.
  - Compute `amounts` with `divide(total, each, payerParts)`. In EQUAL mode, each person in `parts` and the user (when `includeMe`) gets 1 and the payer gets 1. In PARTS mode, `myParts` is the user's. In AMOUNT mode, use `myAmount` and the part amounts.
  - The sum must be ≤ total and every part > 0.
  - Save, then audit `FRIEND_BILL_SAVED`.
  - `EventService.delete` checks `existsByEventId` first.
- [ ] **Step 4: Run** `FriendBillIT`, `EventIT` and `EventDataIT`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(people): add, change and remove a bill a friend paid`

### Task 7: Trip page and person page read them

**Files:**
- Modify: `EventSummary.java`, `PeopleDtos.java` (`EventDto.otherBills`, `OtherBillDto`, `TimelineItem.otherBillId`, `OpenItemDto` unchanged), `PeopleService.java` (`personDetail` timeline)
- Test: `backend/src/test/java/com/finora/people/EventSummaryIT.java` (add tests), `PeopleServiceIT.java` (add a test)

**Interfaces:**
- Produces:
  - `record OtherBillDto(UUID id, LocalDate date, String note, String payerKey, String payerName, BigDecimal total, BigDecimal yourPart, BigDecimal youOwe, UUID categoryId, String category, String mode, Integer payerParts, List<OtherPartDto> parts, boolean editable)`.
  - `record OtherPartDto(String personKey /* null = you */, String name, BigDecimal amount, Integer parts)`.
  - `EventDto` gains `List<OtherBillDto> otherBills` as its last component.
  - Figures:
    - `total` adds friend-bill totals.
    - `youPaid` = bank only.
    - `yourShare` adds the user parts.
    - `youOwe` = Σ (yourPart − money paid).
    - `owedToYou` per R3.
    - `net = owedToYou − youOwe`.
  - A person's row gets `youOwe` for friend bills they paid.
  - A REPAID debit in the event has `counted` false and adds nothing (R2).
  - The person timeline adds, per friend bill of theirs with a user part, a `TimelineItem(date, "BORROWED", yourPart, null, null, null, open, null, null, otherBillId)`. Money that paid it already appears as the REPAID or cash rows.

- [ ] **Step 1: Write the tests.**
  - `tripCountsFriendBill`: hotel 6000 paid by you with Rahul's part 3000, plus Priya's dinner 3000 with your part 1000. Expect `total` 9000, `youPaid` 6000, `yourShare` 4000, `owedToYou` 3000, `youOwe` 1000 and `net` 2000.
  - `cancelOutShowsBothSides`: Rahul's own friend bill with your part 2000. His row shows `owedToYou` 3000, `youOwe` 2000 and net 1000; the event-level figures agree.
  - `repaidDebitNotCounted` (R2).
  - `friendPartReachesOldAppsAsBorrowed`: the person detail has a BORROWED item with null `entryId`, null `partId`, and `otherBillId` set. `openItems` kind is `BORROWED`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `EventSummaryIT`, `PeopleServiceIT`, `PeopleRemindersIT` and `PeopleMonthlyIT`. Expected: PASS. Reminders and the monthly email already read BORROWED; add an assertion to `PeopleRemindersIT` that a friend-paid part reminds as "you owe".
- [ ] **Step 5: Commit.** `feat(people): the trip page and person page show bills a friend paid`

### Task 8: PR 3a check and open

- [ ] Backend: `./mvnw -q verify` in full (memory: `mvn test` skips ITs). Expected: 0 failures. Read every changed figure's IT output.
- [ ] Regenerate the API types for web and phone (`generated-types.ts`), and run `npx tsc -b` (web) and `npm run typecheck` (phone). Expected: clean.
- [ ] Live check against a local backend with invented data: create a friend bill through the API, repay it with a REPAID debit, and confirm that December Reports, the With people line, the person page and the trip figures all match the numbers in Tasks 4-7.
- [ ] Before pushing, check `origin/main` by content and confirm V377 is still free. Then open PR 3a. The body states R1-R4 and says the apps come in 3b.

---

## PR 3b: web and phone

Each app task follows the same TDD shape: write the component test, watch it fail, build, watch it pass, then commit. Web: `npx vitest run <file>`. Phone: `NODE_OPTIONS=--experimental-vm-modules npx -y node@22 node_modules/.bin/jest <file>`.

### Task 9: API and helpers (both apps)

**Files:** `frontend/src/api/endpoints.ts`, `frontend/src/lib/events.ts`; `mobile/src/api/endpoints.ts`, `mobile/src/lib/events.ts`; their tests.

**Interfaces:**
- Produces:
  - `peopleApi.addOtherBill(eventId, req)`, `updateOtherBill(eventId, id, req)` and `deleteOtherBill(eventId, id)`. Each returns `EventDetail`.
  - `otherBillRequest(form): OtherBillRequest`, a pure mapper.
  - `friendBillParts(total, mode, entries, payerParts): {each:number[]; payer:number}`. It wraps `divideByParts`/`divideEqually` with the payer in the `yours` slot.
- Tests:
  - `friendBillPartsPayerKeepsPaise`: 1000 among 3 equal gives [333.33, 333.33] and payer 333.34.
  - `requestMapsLeftOut`: `includeMe` false sends no user part.

### Task 10: "Someone else paid" form (web)

**Files:** `frontend/src/components/people/FriendBillForm.tsx` (+ test); `frontend/src/pages/Event.tsx`.

- The form has: who paid (`WhosePicker`, with "Someone new"), what for (≤60), date, total, category (`CategoryCombobox`), and the split editor.
- The split editor reuses `splitMath` and the row look of `SplitBillModal`. It has the modes Equally / By amount / By parts, a "Me" row that can be switched off, and other people's rows.
- Save calls the API, then `useInvalidateMoneyFigures()`. The success toast has Undo, which calls delete.
- A TXN_034 refusal shows the server's message.
- Tests:
  - `savesEqualSplit`: posts amounts matching Task 9.
  - `leaveMeOut`.
  - `paidRefusalShown`.
  - `undoDeletes`.
  - `editOpensWithSavedParts`.

### Task 11: Trip page rows and figures (web)

**Files:** `frontend/src/pages/Event.tsx` (+ test).

- The figures add **You owe** and **Net**.
- Friend-paid bills list under Payments as "Paid by Priya · your part ₹1,000". Tapping one opens the form.
- People rows show "you owe ₹X" where `youOwe > 0`.
- Delete-event refusal shows the TXN_035 message.
- A REPAID debit shows greyed as "Paying back".
- Tests:
  - `showsYouOweAndNet`.
  - `friendBillRowOpensForm`.
  - `deleteRefusedSaysWhy`.

### Task 12: Person page and Reports (web)

**Files:** `frontend/src/pages/Person.tsx`, `frontend/src/pages/reportSections/WithPeopleCard.tsx`, `reportExport.ts` (+ tests).

- In the timeline, a `BORROWED` item with `otherBillId` reads "Your part of a bill they paid ₹X".
- With people shows `friendBills` under the heading "Your part of bills friends paid", with an explanation: spending that month that is not a bank payment that month. The CSV/PDF export includes it.
- Opening a category's payments from Reports (the drill-through to Transactions): when that month's `friendBills` items carry that category (`categoryId`, added in PR 3a's bug pass), say so above the list -- "Also counts ₹X, your part of bills friends paid" -- so the category total and the list it opens never silently disagree.
- Tests:
  - `friendBillTimelineText`.
  - `withPeopleShowsFriendBills`.
  - `exportIncludesFriendBills`.
  - `categoryDrillNamesFriendBills`.

### Task 13: Phone, same as Tasks 10-12

**Files:** `mobile/src/components/people/FriendBillSheet.tsx`, `mobile/src/screens/EventScreen.tsx`, `mobile/src/screens/PersonScreen.tsx`, `mobile/src/components/reportSections/WithPeopleCard.tsx`, `mobile/src/lib/reportExport.ts` (+ tests).

- Mirror the web behaviour and test names.
- Use `AppModal` (memory: no stacked native modals; the category picker opens inside the same sheet, not as a second Modal) and `DateField`.
- Invalidate with `invalidateFinancialData`.

### Task 14: PR 3b check and open

- [ ] Full web vitest, lint and `tsc -b`; full phone jest (Node 22), lint and typecheck. Expected: all pass.
- [ ] Live web check against the local backend (Task 8 data). Add, edit, repay and check that the figures move as in Task 7. Try Undo.
- [ ] Phone simulator check, same flow.
- [ ] **Older app check (spec §8):** run the last store build (1.2.4) against the local backend, or read its source at the 1.2.4 tag if it can't run there. Open Priya's person page. Expected: "You borrowed ₹1,000", no crash, and no due-date or settle action that the server refuses without a reason. Record what was checked.
- [ ] Check `origin/main` by content, then open PR 3b.
