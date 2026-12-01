# Payee Joins Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Sid's standing rule for this repository: no agent delegation, so executing-plans (Native).

**Goal:** A customer joins two spellings of one payee, everywhere it counts for them, and can undo it; saved answers survive a key-rule change.

**Architecture:** A `payee_joins` row says "key 2 belongs to key 1"; payments keep their own key. `PayeeJoins` maps keys when per-customer features read. Classes behind the tables shared by all customers never see it. The backfill sweep carries per-customer data to a payee's new key.

**Tech Stack:** Spring Boot, JPA and Flyway; React and Vite; React Native (Expo).

**Spec:** `docs/superpowers/specs/2026-12-01-payee-joins-design.md`

## Global Constraints

- Three PRs, in order. PR 1 starts now. PR 2 starts only after People Part 8 (Fynora/finora#2689) is on `main`, checked by content. PR 3 after PR 2. Each from a fresh worktree off `origin/main`; never reuse a squash-merged branch.
- Migration: next free Flyway version at build time (V344 is Part 8's, so V345 at the earliest).
- Commit messages carry no AI attribution of any kind.
- Synthetic fixtures only; no key, name or narration in logs, only counts and ids.
- A joinable key passes `CounterpartyIdentity.identifiesOnePayee`.
- Regenerate `backend/openapi/openapi.json` and the frontend, mobile and admin-portal generated types in the PR that changes the API.
- New response fields are optional; older phone builds keep working.
- Use `npx node@22` for web and phone suites. Backend full run is `verify`.
- The Join buttons stay off (`app.payee-joins.offered`, default `false`) until PR 3 is deployed.

## Review Focus

- A row imported between a key-rule change and the sweep: takes the carried answer (Task 2).
- A joined payee whose other spelling goes to AI: key and narration from the same payment (Task 13).
- Two taps on Join, or A to B and B to A at once: one join, no loop, no 500 (Task 7).
- An old app opening a person by the joined key: the main person's page, not an empty one (Task 9).
- Undo after cash was settled while joined: allowed, both balances shown first (Task 15).

---

# PR 1: saved answers follow a payee to its new key

Branch `fix/counterparty-key-change-carry`. Backend only. No migration.

### Task 1: Customer-typed rows are re-keyed, keeping their type

**Files:**
- Modify: `backend/src/main/java/com/finora/repository/TransactionRepository.java` (`CounterpartyBackfillRow`, `findRowsNeedingCounterpartyTyping`, new update)
- Modify: `backend/src/main/java/com/finora/service/CounterpartyBackfillSweepService.java` (`sweep`)
- Test: `backend/src/test/java/com/finora/service/CounterpartyBackfillSweepIT.java`, `CounterpartyBackfillSweepServiceTest.java`

**Interfaces:**
- Produces: `boolean CounterpartyBackfillRow.getSetByCustomer()`; `int TransactionRepository.rekeyCustomerTyped(UUID id, String key, short version)`, updating key and version only, `WHERE id = :id AND counterpartyTypeSetByCustomer = true`, no `version`/`updatedAt` bump.

- [ ] **Step 1: Write the failing tests**

Replace `aFlaggedRowBelowTheCurrentVersionIsNeverRetyped` with `aFlaggedRowIsRekeyedButKeepsItsType` (narration `UPI-SUNIL VERMA-sampleuser@ybl-REF89`, stored key `name:old sunil`, type GOVERNMENT, flagged, version - 1):

```java
assertThat(row.getCounterpartyType()).isEqualTo(CounterpartyType.GOVERNMENT);
assertThat(row.isCounterpartyTypeSetByCustomer()).isTrue();
assertThat(row.getCounterpartyKey()).isEqualTo(CounterpartyTyping.of(narration).key());
assertThat(row.getCounterpartyClassifierVersion()).isEqualTo(CounterpartyClassifier.VERSION);
```

Keep `aRowFlaggedBetweenDiscoveryAndWriteIsNotOverwritten` unchanged. Add `aFlaggedRowRekeyedOntoAKeyWithItsOwnAnswerTakesThatAnswer` (new key answered BUSINESS; expect BUSINESS, flagged).

- [ ] **Step 2: Run** `./mvnw -q verify -Dtest=NONE -Dsurefire.failIfNoSpecifiedTests=false -Dit.test=CounterpartyBackfillSweepIT`. Expected: the two new tests FAIL (row not a candidate).
- [ ] **Step 3: Implement.** Drop the flag predicate from the discovery query and select `counterpartyTypeSetByCustomer AS setByCustomer`. In `sweep`, a flagged row goes through `rekeyCustomerTyped`; if the new key has a saved answer of a different type, write that type too. Rewrite the query's doc comment: the type is never overwritten, the key is. An unflagged row keeps today's path.
- [ ] **Step 4: Run** the same command plus `-Dtest=CounterpartyBackfillSweepServiceTest`. Expected: PASS. Confirm `aTypedRowIsNotPickedUpAgain_soTheSweepTerminates` passes.
- [ ] **Step 5: Commit** `fix(transactions): a payment the customer typed keeps its answer and gets its new key`

### Task 2: Answers and person settings are carried, and late rows stamped

**Files:**
- Modify: `UserCounterpartyAnswerRepository.java`, `PersonSettingRepository.java`, `CounterpartyBackfillSweepService.java`
- Test: `CounterpartyBackfillSweepIT.java`

**Interfaces:**
- Produces: `int carryToNewKey(UUID userId, String oldKey, String newKey)` on both repositories; same shape as `SenderInflowRuleRepository.carryToNewKey` (`INSERT … SELECT … ON CONFLICT DO NOTHING`). Person settings copy every column `person_settings` has when this is built.
- New repositories reach the sweep by setter, like `setCounterpartyAnswerRepository`, so the hand-built unit test is unchanged.

- [ ] **Step 1: Failing tests**
  - `aSavedAnswerFollowsItsRowsToTheirNewKey`: answer on old key, row re-keyed; `findByUserIdAndCounterpartyKey(user, newKey)` holds the same type.
  - `aNewKeysOwnAnswerIsKept`: both answered; the new key's survives.
  - `aRowImportedBeforeTheSweepTakesTheCarriedAnswer`: one old-key flagged row, plus an unflagged current-version row on the new key; after `drain()` the second is flagged with the same type.
  - `anAnswerIsNotCarriedToAKeyThatNamesNoOne`: new key `cut:…`; no answer row.
  - `aFamilyMarkFollowsItsRowsToTheirNewKey`.
- [ ] **Step 2: Run** the IT. Expected: these FAIL.
- [ ] **Step 3: Implement.** For a changed, clear key: carry first, evict that user from `answersByUser`, then look the answer up. When the answer carry returns 1, call `stampCounterpartyAnswer(userId, newKey, type, liveAccountIds, now)` and add the user to `retypedUsers`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `fix(transactions): who-is-this answers and family marks follow a payee to its new key`

### Task 3: Loan entries and split rules follow

**Files:**
- Modify: `LoanEntryRepository.java`, `SplitRuleRepository.java`, `TransactionRepository.java`, `CounterpartyBackfillSweepService.java`
- Test: `CounterpartyBackfillSweepIT.java`

**Interfaces:**
- Produces: `int LoanEntryRepository.followPayment(UUID userId, UUID txnId, String newKey)`; `int LoanEntryRepository.moveWithoutPayment(UUID userId, String oldKey, String newKey)`; `int SplitRuleRepository.moveKey(UUID userId, String oldKey, String newKey)` (both `sender_key` and `bill_payee_key`); `long TransactionRepository.countByUserIdAndCounterpartyKey(UUID userId, String key)`.

- [ ] **Step 1: Failing tests**
  - `aLoanEntryFollowsItsPayment`: LENT entry on a re-keyed row; `personKey` is the new key.
  - `aCashSettlementMovesOnlyWhenTheOldKeyHasNoLiveRowsLeft`: two old-key rows, one already current; not moved. With none left; moved.
  - `aDeletedRowDoesNotHoldTheOldKey`.
  - `splitRulesMoveWithTheLastRow`, asserting both columns.
  - `oneOldKeySplittingInTwoMovesToTheKeyWithMoreRows`, and ties to the smaller key.
  - `nothingMovesToAKeyThatNamesNoOne`.
  - `balancesAreTheSameBeforeAndAfterARekey`: LENT 1000, PAID_BACK 400, CASH_SETTLED 100; `PeopleLedgerService.forUser(user).balances()` is one person, 500, both times.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `followPayment` per re-keyed row. Collect `(user, oldKey) -> new clear keys` for the pass; after the page, for each old key with zero live rows, move the rest to the winner.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `fix(people): loans and split rules follow a person to their new key`

### Task 4: An unchanged narration is not re-derived

**Files:** Modify `backend/src/main/java/com/finora/transactions/TransactionService.java:727`; test `CounterpartyAnswerWritersIT.java`.

- [ ] **Step 1: Failing test** `savingAnEditWithTheSameNarrationKeepsAWeakKeysOneRowAnswer`: flagged row with stored key `name:old sunil` and an older version; update with the same description and a new note; type, flag and key unchanged. Keep the existing test that a changed narration re-derives.
- [ ] **Step 2: Run** `-Dit.test=CounterpartyAnswerWritersIT`. Expected: FAIL (flag cleared).
- [ ] **Step 3: Implement:** call `applyCounterpartyTyping` only when the description differs from the stored one. Say in the comment that the sweep owns a key-rule change.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `fix(transactions): saving an edit without changing the narration keeps the payee's answer`

### Task 5: Guard, full run, PR 1

**Files:** Create `backend/src/test/java/com/finora/service/PayeeKeyCarryGuardIT.java`.

- [ ] **Step 1: Write the guard.** Read `information_schema.columns` for tables with a `user_id` and any column named `counterparty_key`, `person_key`, `sender_key`, `bill_payee_key`, `payee_key` or `main_key`. Assert the set equals a list in the test, each entry marked CARRIED or EXEMPT with a reason (`transactions` and `counterparty_category_observation` exempt; the observation table is votes under the bank's key). Failure text: "carry this table in CounterpartyBackfillSweepService or exempt it with a reason".
- [ ] **Step 2: Prove it bites:** remove one entry, run, expected FAIL; restore, expected PASS.
- [ ] **Step 3: Run** `./mvnw verify`. Expected: 0 failures. Read the diff once more for edge cases.
- [ ] **Step 4: Check merge state by content, push, open PR 1.** It must merge before the next `CounterpartyClassifier.VERSION` bump; say so in the PR.

---

# PR 2: joins in People (buttons off)

Branch `feature/payee-joins-people`. **Gate:** Part 8 on `main`. Re-read its final `PersonNames`, the relationships design, and `git grep -n ounterpartyKey` against spec section 6; correct this plan's file list before Task 6.

### Task 6: Table, entity, helper

**Files:**
- Create: `V<next>__payee_joins.sql`, `entity/PayeeJoin.java`, `repository/PayeeJoinRepository.java`, `util/PayeeJoins.java`, `payee/PayeeJoinReader.java`
- Modify: `ChangeStampService` (hash the table in, as `person_settings`), `AccountPurgeSweepService`, `DataExportService`/`DataExportDto`, `PayeeKeyCarryGuardIT`, the sweep (joins move, both columns)
- Test: `util/PayeeJoinsTest.java`, `CounterpartyBackfillSweepIT`, the change stamp, purge and export tests

**Interfaces:**
- Produces: table as spec section 5. `PayeeJoins.NONE`; `PayeeJoins.of(List<PayeeJoin>)`; `String mainOf(String)`; `Set<String> keysOf(String)` (contains the key itself; empty for null or blank); `boolean same(String, String)`; `Optional<CounterpartyType> joinedType(String)` (nearest the main). `PayeeJoins PayeeJoinReader.forUser(UUID)`, one query.

- [ ] **Step 1: Failing tests:** `noJoinsChangeNothing`; `aChainEndsAtTheLastMain` (A to B to C: `mainOf(A)` = C, `keysOf(B)` = {A,B,C}); `undoingTheLastLinkLeavesTheFirst`; `aStoredLoopTerminates`; `nullAndBlankComeBackUnchanged`; `sameIsFalseForTwoNulls`. Sweep: `aJoinFollowsAKeyChangeOnEitherSide`; `aJoinOntoItselfIsDroppedAndItsTypeKept`. Stamp changes on add, change of `who_type` and delete. Purge leaves none. Export lists the customer's only.
- [ ] **Step 2: Run.** Expected: FAIL to compile, then FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): payee joins table and key helper`

### Task 7: Join, preview, undo service

**Files:** Create `payee/PayeeJoinService.java`, `payee/PayeeJoinController.java`, `payee/PayeeJoinDtos.java`; add codes to `ErrorCode.java`; test `payee/PayeeJoinServiceIT.java`, `payee/PayeeJoinControllerIT.java`.

**Interfaces:**
- Payments stand for payees: `TransactionDto` deliberately does not expose keys.
- `GET /api/v1/payees/joins?txnId=` returns `{joinsOffered, joined:[{id, label, payments}], canJoin}`.
- `GET /api/v1/payees/joins/candidates?txnId=&q=` returns `[{anchorTxnId, label, payments, latest}]`, clear keys on live accounts, not already in the group, newest first, at most 50.
- `POST /api/v1/payees/joins/preview` and `POST /api/v1/payees/joins` take `{txnId, mainTxnId, whoType?}`. Preview returns `{payments, askWho, suggestedType, notes[], balanceNow[], balanceJoined, incomeChange}`.
- `POST /api/v1/payees/joins/{id}/undo-preview`, `DELETE /api/v1/payees/joins/{id}`.
- `PayeeJoinService.join(UUID userId, UUID txnId, UUID mainTxnId, CounterpartyType whoType)`, `undo(UUID userId, UUID joinId)`. Same per-user lock as `PeopleService.oneWriteAtATime`.

- [ ] **Step 1: Failing tests:** joins and undoes; weak key refused; a key with no live payment refused; another customer's payment is 404; same payee refused; A to B then B to A refused; a second identical tap leaves one row and succeeds; two concurrent opposite joins leave one row; `joinsOffered` false while the switch is off, and POST refused then.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** with no type stamping (Task 12 adds it). `balanceJoined` comes from building the ledger with the proposed join, never from adding.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): join two payees and undo it`

### Task 8: People ledger reads joins

**Files:** Modify `PeopleLedger`, `PeopleLedgerService`, `RecurringService.sharedWith`; test `PeopleLedgerTest`, `PeopleServiceIT`.

**Interfaces:** `PeopleLedger.build(…, ZoneId zone, PayeeJoins joins)`; the existing overloads delegate with `NONE`. Balances are keyed by `mainOf`. `senderKeys` queries expand with `keysOf`.

- [ ] **Step 1: Failing tests:** one balance for a joined pair (lent on key 2, paid back from key 1 closes it); a split rule on key 1 covers key 2's credit once; `bill_payee_key` on either; "always pays me back" on one side covers both; a three-key chain; the zero cap applies to the joined person; `sharedWith` counts a joined sender once; with `NONE`, every existing test unchanged.
- [ ] **Step 2: Run** `-Dtest=PeopleLedgerTest`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(people): a joined person has one balance`

### Task 9: People screens' reads and writes

**Files:** Modify `PeopleService`, `PeopleSuggestions`, `PeopleData`, `PersonNames`, `PeopleDtos`; tests beside each.

**Interfaces:** `PersonDetailDto` gains `UUID anchorTxnId` (newest live payment). Every endpoint taking a person key maps it through `mainOf` first. Settings writes go to every key in the group.

- [ ] **Step 1: Failing tests:** `person(key2)` returns the main person with both timelines in date order; `people()` lists once; family if either is, and turning it off clears both; given name is the main's, else the other's; settle in cash on a joined person writes one entry on the main key; let-go covers lent payments under both keys and keeps each payment's own key; `addEntry` with `lentTxnId` under the other key is accepted; suggestions ask once per joined person and stay answered for an old item key; no "lent?" question when the other spelling paid it back; a share question never offers the sender's own bill under the other key.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** all `com.finora.people` tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(people): the person page, questions and settling read joins`

### Task 10: Guard tests

**Files:** Create `payee/PayeeKeyReadersGuardTest.java`, `payee/SharedTablesNeverSeeJoinsTest.java`.

- [ ] **Step 1: Write.** Guard 1 scans `src/main/java` for `getCounterpartyKey(` and repository methods containing `CounterpartyKey`; each file is MAPS, BANK_KEY (with reason) or PENDING_PR3. A MAPS file must mention `PayeeJoins`. Guard 2: none of `SharedCorpusService`, `SharedCorpusRetentionSweepService`, `MerchantUnderstandingService` or the repositories of the four shared tables mentions `PayeeJoin`.
- [ ] **Step 2: Prove both bite** by adding a stray read, expected FAIL, then removing it.
- [ ] **Step 3: Commit** `test(backend): every payee key reader is placed on one side`

### Task 11: Person page on web and phone, PR 2

**Files:** Create `frontend/src/components/PayeeJoin.tsx`, `mobile/src/components/PayeeJoinPicker.tsx`, tests; modify `Person.tsx`, `PersonScreen.tsx`, both `api/endpoints.ts`, both `types/index.ts`, generated types.

**Interfaces:** `PayeeJoin({ txnId, subject })` and `PayeeJoinPicker({ txnId, subject, onDone })`, `subject: 'person' | 'payee'`. Buttons "Same person as…" / "Same payee as…"; undo "Not the same person" / "Not the same payee". Phone picker renders inside the sheet or screen, never as a nested native Modal. Success invalidates people, transactions, reports and quick sort queries; `payee-joins` is classed as a financial query key on the phone.

- [ ] **Step 1: Failing tests (both clients):** hidden when `joinsOffered` is false or missing; search and pick; the confirm step lists every note and the joined balance; "Who is this?" shown only when `askWho`, preselected; Cancel saves nothing; a refusal shows its reason and reloads; undo shows both balances and then deletes; a double tap sends one request; empty candidates say "No other payees to join."
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Expense amounts stay in danger ink; no banner colours beyond existing tokens.
- [ ] **Step 4: Run** full web and phone suites, typecheck, lint, then `./mvnw verify`. Expected: clean.
- [ ] **Step 5: Tap through** web and the iOS simulator with the switch on locally, first request confirmed as localhost. Then push and open PR 2 with the switch off.

---

# PR 3: everywhere else, then offer it

Branch `feature/payee-joins-everywhere`. **Gate:** PR 2 on `main`.

### Task 12: "Who" answers

**Files:** Modify `CounterpartyAnswers`, its four loaders (`ImportService`, `StatementRefreshService`, `TransactionService`, the sweep), `CounterpartyAnswerService`, `PayeeJoinService`, `UnknownPayees`; tests beside each.

**Interfaces:** `CounterpartyAnswers.of(List<UserCounterpartyAnswer> rows, PayeeJoins joins)`; `forKey` follows spec section 7's order. `stampCounterpartyAnswer` takes `Collection<String> keys`.

- [ ] **Step 1: Failing tests:** the five-step order, one test each; join stamps and reconciles once; undo restores each key's own answer and re-derives the rest, value for value; Change while joined saves on every key and clears `who_type`; Use automatic clears all; an import of both spellings arrives answered; a sweep and a statement refresh keep it; "Tell us who" lists a joined payee once and the card's count agrees.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(transactions): who-is-this answers cover joined payees`

### Task 13: Remembered categories, shared tables untouched

**Files:** Modify `UserMerchantCategoryResolutionService`, `ResolutionIndex`, `CategorizationService`, `FynCategorizationFallbackService`, `CategorySuggestionSweepService`, `TransactionService.learnAndMarkSimilar`/`samePayeeRows`, `AiSortService`, `AiSortRunner`; tests beside each; create `payee/JoinsStayPrivateIT.java`.

**Interfaces:** main's saved category first, per direction, else another key's in the group. `pin` writes every key in the group; deletes cover every key. AI and corpus calls take the payment's own key and that payment's narration.

- [ ] **Step 1: Failing tests:** lookup order per direction; pin and delete over the group; a suggestion earlier in the order still wins; AI sort asks once per joined payee and the key sent belongs to the narration sent. `JoinsStayPrivateIT`: two customers; snapshot the four shared tables; one customer joins, changes a category on each spelling, runs AI sort with a stubbed model; rows written carry only keys the bank printed on the payment that caused them, and the other customer's suggestions are identical.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS. Break it on purpose (send the main key), expect `JoinsStayPrivateIT` to FAIL, restore.
- [ ] **Step 5: Commit** `feat(backend): remembered categories cover joined payees, shared ones never do`

### Task 14: Quick sort, money-in kinds, the rest

**Files:** Modify `QuickSortService`, `TransactionService.search` and its repository query (`payeeKey` becomes `payeeKeys`), `InflowKindService`, `InflowReviewService`, `InflowChoices`, `InflowChoiceService`, `TransactionGroupingService`, `AiInsightRowSheetBuilder`; tests beside each; `PayeeKeyReadersGuardTest` ends with no PENDING_PR3.

- [ ] **Step 1: Failing tests:** one Quick sort question per joined payee and direction, and answering files both spellings; pattern line counts once; "See all" returns both, with paging; a sender kind on one side applies to both, main's wins, set and clear cover the group and clear only what that answer cleared; income in Reports equals the join preview's `incomeChange`; the review group merges; "new payee" insight ignores a known payee's other spelling.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): quick sort and money-in kinds read joins`

### Task 15: Exact join and undo, at value level

**Files:** Create `payee/JoinUndoRoundTripIT.java`.

- [ ] **Step 1: Write.** Snapshot Reports month totals, "Who you paid", balances, every row's type, flag and key, and all per-customer tables. Join, import a statement with both spellings, force a version bump and drain, refresh a statement, undo. Compare with the same customer who never joined. Parameterise over saved data on one side, the other, both and neither, for each kind; a three-key chain undone in both orders; a cash settlement while joined, expecting the previewed balances.
- [ ] **Step 2: Run.** Expected: PASS, exact equality. Any difference is a bug: find the cause before changing code.
- [ ] **Step 3: Count queries** for an import and for Reports with no joins: at most one more than `main`.
- [ ] **Step 4: Commit** `test(payee): joining and undoing gives back exactly what was there`

### Task 16: "Same payee as…" on a payment, then offer it

**Files:** Modify `TransactionDetailSheet.tsx`, the web edit window beside `CounterpartyChange`, tests; `application.yml` (`app.payee-joins.offered`).

- [ ] **Step 1: Failing tests (both clients):** shown beside Change for a clear key only, shops included; opens inside the sheet; the row's answer refreshes after join and undo.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Set `app.payee-joins.offered: true` in the last commit.
- [ ] **Step 4: Run** every suite, typecheck, lint, `./mvnw verify`. Tap through web and the iOS simulator, light and dark, small width. Expected: clean.
- [ ] **Step 5: Push, open PR 3.** Say in it: phone parts ship with the next store build, Android unchecked until then, measure after 2–4 weeks.
