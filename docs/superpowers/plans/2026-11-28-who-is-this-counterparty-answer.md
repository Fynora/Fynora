# "Who is this?" Counterparty Answer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a customer say who a payee is (person, shop, bank, government), save that answer per payee, protect it from every automatic writer, and show a "Who you paid" card on Reports.

**Architecture:** The answer is stamped onto `transactions.counterparty_type` with a new `counterparty_type_set_by_customer` flag, and saved per (user, key) in `user_counterparty_answers`, so future rows arrive answered. One rule decides a row's typing from its narration and the user's saved answers, and every writer goes through it. Clients add a who step to Quick sort, a who-only list, a Change control, and the report card.

**Tech Stack:** Spring Boot / JPA / Flyway / PostgreSQL (backend), React + Vite + Vitest (web), React Native + Expo + Jest (phone), OpenAPI-generated client types.

**Spec:** `docs/superpowers/specs/2026-11-28-who-is-this-counterparty-answer-design.md`. Read it first. Section numbers below refer to it.

## Global Constraints

- Work only in the worktree `/Users/sid/Downloads/finora-who-is-this`. Use absolute paths in every command. Never write in `/Users/sid/Downloads/finora`.
- Commit messages carry no `Co-Authored-By` or any AI attribution (repo CLAUDE.md, absolute rule).
- Migration number: V341 at plan time. Before creating it, `git fetch origin` and list `backend/src/main/resources/db/migration` on `origin/main`. Take the next free number and never renumber an existing file.
- Customer types offered: PERSON, BUSINESS, FINANCIAL_INSTITUTION, GOVERNMENT. UNKNOWN is never stored as an answer.
- Quick sort who buttons: "Person", "Shop", "Bank", "Not sure". Government only under Change.
- Card copy, verbatim: title "Who you paid"; footer "N payees not known yet" ("1 payee not known yet"); button "Tell us who"; mostly-unknown line "Fynora can't tell yet who got most of this month's money."; second line "N payees you pay often aren't known. It takes about a minute."; button "Tell us who they are".
- Legend labels: People, Shops, Banks, Government, Not sure. Detail sheet row label: "Paid to" (money out), "Received from" (money in). Values: Person, Business, Bank, Government, "Not known".
- Mostly-unknown threshold: Not sure is at least 50% of the month's money out.
- Never promise to ask again in any copy.
- `counterpartyKey` never goes on the wire.
- Fixtures are synthetic (placeholder account `100000000001` style). No real customer values in code, tests, comments or commits.
- Node: run JS tooling with Node 22 (`npx node@22` where the local default differs). CI is Node 22.
- Unit tests: `cd /Users/sid/Downloads/finora-who-is-this/backend && ./mvnw -q test -Dtest=<Class>`. ITs: `./mvnw -q verify -Dit.test=<ClassIT> -Dtest=NoSuchTest -Dsurefire.failIfNoSpecifiedTests=false`. A full backend check is `./mvnw verify`. Never commit while it runs.
- Phone parts ship with the next store build. Old phone builds must keep working: every new request field is optional, and every new response field is additive.

## Review Focus

1. A payee the customer answered shows up in a newly imported statement. Expected: the new rows arrive already answered and flagged (Task 2).
2. The customer answers a payee whose key doesn't identify one payee (`cut:`, `masked:`, a gateway id, a rail-only name). Expected: only that one row changes and no answer row is saved (Task 4).
3. A double tap sends two answers for the same key at once. Expected: both succeed, one answer row exists, and the later type wins (Task 4).
4. A month where refunds exceed spend for one category, or for one type. Expected: "Who you paid" still totals exactly the category card's total, with no negative part (Task 7).
5. An old phone build answers Quick sort without `who` and ignores the new fields. Expected: behaviour identical to today (Task 5).

---

## PR 1 — Backend

### Task 1: Data, the typing rule, and the entity method

**Files:**
- Create: `backend/src/main/resources/db/migration/V341__user_counterparty_answers.sql`
- Create: `backend/src/main/java/com/finora/entity/UserCounterpartyAnswer.java`
- Create: `backend/src/main/java/com/finora/repository/UserCounterpartyAnswerRepository.java`
- Create: `backend/src/main/java/com/finora/util/CounterpartyAnswers.java`
- Modify: `backend/src/main/java/com/finora/entity/Transaction.java` (new field next to `counterpartyClassifierVersion`, ~line 118; `applyCounterpartyTyping`, ~line 430)
- Test: `backend/src/test/java/com/finora/util/CounterpartyWiringTest.java`, `backend/src/test/java/com/finora/util/CounterpartyAnswersTest.java`

**Interfaces:**
- Produces:
  - SQL: `transactions.counterparty_type_set_by_customer BOOLEAN NOT NULL DEFAULT false`. Table `user_counterparty_answers(id UUID PK DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES users(id), counterparty_key VARCHAR(120) NOT NULL, counterparty_type VARCHAR(32) NOT NULL CHECK (counterparty_type IN ('PERSON','BUSINESS','FINANCIAL_INSTITUTION','GOVERNMENT')), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (user_id, counterparty_key))`.
  - `UserCounterpartyAnswer` entity, shaped like `SenderInflowRule` (id, userId, counterpartyKey, `@Enumerated(STRING) CounterpartyType counterpartyType`, createdAt, updatedAt, `touch()`).
  - `UserCounterpartyAnswerRepository extends JpaRepository<UserCounterpartyAnswer, UUID>`: `List<UserCounterpartyAnswer> findByUserId(UUID)`, `Optional<UserCounterpartyAnswer> findByUserIdAndCounterpartyKey(UUID, String)`, `int upsert(UUID userId, String key, String type)` (native `INSERT ... ON CONFLICT (user_id, counterparty_key) DO UPDATE SET counterparty_type = EXCLUDED.counterparty_type, updated_at = now()`, the same double-tap reasoning as `SenderInflowRuleRepository`), `int deleteByUserIdAndCounterpartyKey(UUID, String)` (`@Modifying` JPQL), `int hardDeleteByUserId(UUID)`.
  - `public record CounterpartyAnswers(Map<String, CounterpartyType> byKey)` with `static final CounterpartyAnswers NONE`, `static CounterpartyAnswers of(List<UserCounterpartyAnswer>)`, and `Optional<CounterpartyType> forKey(String key)` (empty for a null or blank key).
  - `Transaction`: `boolean counterpartyTypeSetByCustomer` with getter and setter, and `void applyCounterpartyTyping(String description, CounterpartyAnswers answers)`, which replaces the one-argument method. Delete the old signature so the compiler finds every caller.
- Rule inside `applyCounterpartyTyping` (spec section 7), with `typing = CounterpartyTyping.of(description)`:
  1. If `answers.forKey(typing.key())` is present: type = answer, key = typing.key, version = typing.version, flag = true.
  2. Else, if the flag is true and `Objects.equals(this.counterpartyKey, typing.key())`: keep type and flag, and set key and version.
  3. Else: type = typing.type, key, version, flag = false.

- [ ] **Step 1: Write the failing tests.** In `CounterpartyAnswersTest`: `forKeyIsEmptyForNullOrBlank`, `ofMapsEachRowByKey`. In `CounterpartyWiringTest`: update the existing calls to `applyCounterpartyTyping(description, CounterpartyAnswers.NONE)`, and add:
  - `aSavedAnswerForTheDerivedKeyWinsAndSetsTheFlag`: narration `"UPI-SUNIL VERMA-sampleuser@ybl-REF71"` with answers `{vpa:sampleuser → BUSINESS}`. Expect type BUSINESS, flag true, key `vpa:sampleuser`.
  - `aFlaggedRowKeepsItsTypeWhenTheKeyIsUnchanged`: flagged GOVERNMENT row, same narration twice, `NONE`. Expect GOVERNMENT, flag true.
  - `aFlaggedRowMovedToAnotherKeyFallsBackToTheAutomaticType`: flagged row, new narration with a different key, `NONE`. Expect `CounterpartyTyping.of(new).type()`, flag false.
  - `noAnswerAndNoFlagMatchesTheBackfillDerivation`: the existing parameterised shapes, each with `NONE`, still equal to `CounterpartyTyping.of`.
- [ ] **Step 2: Run them and see them fail.** `./mvnw -q test -Dtest='CounterpartyWiringTest,CounterpartyAnswersTest'`. Expected: compilation failure (no `CounterpartyAnswers`).
- [ ] **Step 3: Implement** the migration, entity, repository, `CounterpartyAnswers`, the `Transaction` field (`@Column(name = "counterparty_type_set_by_customer", nullable = false)`) and the two-argument method. Temporarily pass `CounterpartyAnswers.NONE` at the five existing call sites so the module compiles. Task 2 replaces those.
- [ ] **Step 4: Run them and see them pass.** Same command. Expected: PASS.
- [ ] **Step 5: Commit.** `git add` the files above, then `git commit -m "feat(counterparty): store customer answers and decide a row's typing from them"`.

### Task 2: Every live writer reads the saved answers

**Files:**
- Modify: `backend/src/main/java/com/finora/imports/ImportService.java` (confirm loop, ~line 1623)
- Modify: `backend/src/main/java/com/finora/imports/refresh/StatementRefreshService.java` (~lines 390 and 449)
- Modify: `backend/src/main/java/com/finora/transactions/TransactionService.java` (create ~408, edit ~719)
- Test: `backend/src/test/java/com/finora/transactions/CounterpartyAnswerWritersIT.java` (new)

**Interfaces:**
- Consumes: `UserCounterpartyAnswerRepository.findByUserId`, `CounterpartyAnswers.of`, and `Transaction.applyCounterpartyTyping(String, CounterpartyAnswers)` from Task 1.
- Produces: no new API. Each writer loads `CounterpartyAnswers.of(repo.findByUserId(userId))` once per confirm, refresh or request, never per row.

- [ ] **Step 1: Write the failing IT** `CounterpartyAnswerWritersIT`, following the setup style of an existing import IT:
  - `confirmingAStatementTypesAnAnsweredPayeeFromTheAnswer`: save an answer `{name:<synthetic payee> → BUSINESS}` for a narration the classifier types PERSON, then confirm an import with two such rows. Both rows are BUSINESS with the flag true. (Review Focus 1.)
  - `refreshKeepsAFlaggedOneRowAnswer`: a flagged row on a `cut:` key whose refresh rewrites the same description. Type and flag are unchanged.
  - `editingTheNarrationOntoAnAnsweredKeyTakesThatAnswer`, and `editingTheNarrationOffAFlaggedKeyClearsTheFlag`.
  - `creatingByHandForAnAnsweredPayeeArrivesAnswered`.
- [ ] **Step 2: Run it and see it fail.** `./mvnw -q verify -Dit.test=CounterpartyAnswerWritersIT -Dtest=NoSuchTest -Dsurefire.failIfNoSpecifiedTests=false`. Expected: FAIL on the type assertions.
- [ ] **Step 3: Implement.** Inject `UserCounterpartyAnswerRepository` into the three services, load answers once, and pass them in place of `NONE`.
- [ ] **Step 4: Run it and see it pass.** Same command, plus `./mvnw -q test -Dtest='ImportServiceTest,TransactionServiceTest'` if those exist (mocks need the new repository). Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(counterparty): imports, refresh and edits honour the customer's answer"`.

### Task 3: The backfill sweep never overwrites an answer

**Files:**
- Modify: `backend/src/main/java/com/finora/repository/TransactionRepository.java` (`findRowsNeedingCounterpartyTyping` ~137, `applyCounterpartyTyping` ~162)
- Modify: `backend/src/main/java/com/finora/service/CounterpartyBackfillSweepService.java` (`sweep()` ~133)
- Modify: `backend/src/main/java/com/finora/util/CounterpartyClassifier.java` (the VERSION doc paragraph naming the missing exclusion)
- Test: `backend/src/test/java/com/finora/service/CounterpartyBackfillSweepIT.java`, `CounterpartyBackfillSweepServiceTest.java`

**Interfaces:**
- Produces:
  - `findRowsNeedingCounterpartyTyping` adds `AND t.counterpartyTypeSetByCustomer = false` around the existing OR, in parentheses.
  - `int applyCounterpartyTyping(UUID id, CounterpartyType type, String key, short version, boolean setByCustomer)` sets the flag too, and adds `AND t.counterpartyTypeSetByCustomer = false` to its WHERE clause.
  - The sweep loads `CounterpartyAnswers` per user lazily (a `Map<UUID, CounterpartyAnswers>` for the batch). When `answers.forKey(typing.key())` is present it writes that type with `setByCustomer = true`. Otherwise it writes `typing.type()` with `false`.
- Replace the repository doc paragraph "When a user-facing correction for counterparty exists..." with one saying the flag is that exclusion, and update the matching `CounterpartyClassifier.VERSION` paragraph the same way.

- [ ] **Step 1: Write the failing tests** in `CounterpartyBackfillSweepIT`:
  - `aFlaggedRowBelowTheCurrentVersionIsNeverRetyped`: insert a flagged GOVERNMENT row with version `VERSION - 1`, then run `sweep()`. Type stays GOVERNMENT and the version is unchanged.
  - `aRowRekeyedOntoAnAnsweredKeyTakesTheAnswer`.
  - `aRowFlaggedBetweenDiscoveryAndWriteIsNotOverwritten`: call `applyCounterpartyTyping(...)` directly on a flagged row. It returns 0.
- [ ] **Step 2: Run them and see them fail.** `./mvnw -q verify -Dit.test=CounterpartyBackfillSweepIT -Dtest=NoSuchTest -Dsurefire.failIfNoSpecifiedTests=false`. Expected: FAIL.
- [ ] **Step 3: Implement** the two query changes, the sweep change and the doc updates. Fix `CounterpartyBackfillSweepServiceTest` mocks for the new parameter.
- [ ] **Step 4: Run** the IT plus `./mvnw -q test -Dtest=CounterpartyBackfillSweepServiceTest`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(counterparty): the backfill sweep skips and respects customer answers"`.

### Task 4: Answer and reset service, endpoint, DTO flag

**Files:**
- Create: `backend/src/main/java/com/finora/transactions/CounterpartyAnswerService.java`
- Modify: `backend/src/main/java/com/finora/transactions/TransactionController.java` (new endpoint)
- Modify: `backend/src/main/java/com/finora/transactions/TransactionDto.java` (new component `boolean counterpartySetByCustomer`, placed after `counterpartyType`; update `from(...)`)
- Modify: `backend/src/main/java/com/finora/repository/TransactionRepository.java` (a finder for live rows by user and key across both directions, if none exists)
- Test: `backend/src/test/java/com/finora/transactions/CounterpartyAnswerServiceIT.java` (new)

**Interfaces:**
- Consumes: Task 1 repository and `CounterpartyAnswers`; `CounterpartyIdentity.identifiesOnePayee`; `OwnershipGuard.requireOwned`.
- Produces:
  - `public record Result(int changed, boolean remembered)`.
  - `Result answer(UUID userId, UUID transactionId, CounterpartyType type)`. Throws `ApiException(BAD_REQUEST)` for UNKNOWN and `NOT_FOUND` for a row the user doesn't own or that sits on a deleted account.
  - `Result reset(UUID userId, UUID transactionId)`.
  - `PUT /api/v1/transactions/{id}/counterparty`, body `record CounterpartyAnswerRequest(String type)`. A null type means reset. Returns `ApiResponse<CounterpartyAnswerService.Result>`.
  - Rows changed through entity saves (load, set, save), so `updated_at` and `version` bump and `ChangeStampService` refreshes. Only live rows on the user's live accounts change.
- Behaviour per spec section 6: a one-payee key upserts the answer and stamps every live row of that key in both directions (`remembered = true`). A weak key stamps only that row (`remembered = false`). Reset deletes the answer for that key if present, clears the flag and re-derives each affected row with `applyCounterpartyTyping(description, CounterpartyAnswers.NONE)`.

- [ ] **Step 1: Write the failing IT:**
  - `answeringAOnePayeeKeyStampsEveryLiveRowInBothDirections` (with one money-in row).
  - `answeringAWeakKeyChangesOnlyThatRowAndSavesNothing`, for `cut:` and `vpa:pg.razorpay`. (Review Focus 2.)
  - `twoAnswersForOneKeyAtOnceBothSucceedAndTheLaterWins`: two threads, then exactly one answer row. (Review Focus 3.)
  - `rowsOnADeletedAccountAreNotChanged`.
  - `unknownIsRejected`.
  - `resetRestoresTheAutomaticTypeAndDropsTheAnswer`.
  - `answeringBumpsUpdatedAt`.
  - `theDtoCarriesCounterpartySetByCustomer`.
- [ ] **Step 2: Run it and see it fail.** `./mvnw -q verify -Dit.test=CounterpartyAnswerServiceIT -Dtest=NoSuchTest -Dsurefire.failIfNoSpecifiedTests=false`. Expected: FAIL.
- [ ] **Step 3: Implement** the service, endpoint, DTO field and any finder.
- [ ] **Step 4: Run it and see it pass.** Also run `./mvnw -q test -Dtest='TransactionDto*'` for any DTO tests. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(counterparty): customers can set or reset who a payee is"`.

### Task 5: Quick sort who step

**Files:**
- Modify: `backend/src/main/java/com/finora/transactions/QuickSortDto.java`
- Modify: `backend/src/main/java/com/finora/transactions/QuickSortService.java`
- Modify: `backend/src/main/java/com/finora/observability/QuickSortMetrics.java`
- Test: `backend/src/test/java/com/finora/transactions/QuickSortServiceTest.java`, `QuickSortIT.java`

**Interfaces:**
- Consumes: `CounterpartyAnswerService.answer` (Task 4).
- Produces:
  - `QuickSortDto.Question` gains two trailing components: `boolean askWho` and `Map<String, List<String>> answersByWho`, keyed `"PERSON"`, `"BUSINESS"` and `"FINANCIAL_INSTITUTION"`. It is empty when `askWho` is false or the kind is `MONEY_IN`.
  - `askWho = anchor.getCounterpartyType() == UNKNOWN && !anchor.isCounterpartyTypeSetByCustomer()`.
  - `answersByWho` reuses today's answer-building in `question(...)`, run as if the kind were `PERSON_PAID` (PERSON), `SHOP` (BUSINESS) or the new `BANK` path (FINANCIAL_INSTITUTION), each filtered to existing category names and capped at `MAX_ANSWERS`. `answers` (the Not sure list) stays exactly as today.
  - `static final List<String> BANK_DEFAULTS = List.of("Loan EMI", "Insurance", "Transfer", "Cash Withdrawal");` (names verified in `DefaultCategories`).
  - `AnswerRequest` gains an optional trailing `CounterpartyType who`. When it is non-null and not UNKNOWN, `answer(...)` first calls `counterpartyAnswerService.answer(userId, anchorId, who)` in the same transaction. A null `who` behaves as today.
  - `QuickSortMetrics.whoAnswered(String type, QuickSortDto.Source source)`.
- [ ] **Step 1: Write the failing tests.** In `QuickSortServiceTest`:
  - `anUnknownUnflaggedAnchorAsksWho`.
  - `aFlaggedOrTypedAnchorDoesNotAskWho`.
  - `answersByWhoOffersPersonShopAndBankLists`: PERSON contains "Personal Transfer", BUSINESS contains "Groceries", FINANCIAL_INSTITUTION equals the existing subset of `BANK_DEFAULTS`.
  - `moneyInQuestionsHaveNoAnswersByWho`.

  In `QuickSortIT`:
  - `answeringWithWhoStampsTheTypeThenFilesTheCategory`.
  - `answeringWithoutWhoIsUnchanged`: a request body with no `who` field, as an old phone sends it. (Review Focus 5.)
- [ ] **Step 2: Run them and see them fail.** `./mvnw -q test -Dtest=QuickSortServiceTest`, then the IT command for `QuickSortIT`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(quick-sort): ask who a payee is before what it was for"`.

### Task 6: Who-only list endpoint

**Files:**
- Modify: `QuickSortDto.java`, `QuickSortService.java`, `QuickSortController.java`
- Test: `QuickSortServiceTest.java`, `QuickSortIT.java`

**Interfaces:**
- Produces:
  - `record WhoBatch(List<WhoQuestion> questions, int total)`.
  - `record WhoQuestion(UUID anchorTransactionId, String payee, int payments, BigDecimal total, LocalDate latestDate, List<Sample> samples, Integer allPayments, LocalDate firstDate, BigDecimal typicalLow, BigDecimal typicalHigh, List<Sample> recent)`.
  - `WhoBatch whoBatch(UUID userId, YearMonth month, int skip)`.
  - `List<String> unknownPayeeKeys(UUID userId, YearMonth month)`, used by Task 7 for the count.
  - `GET /api/v1/transactions/quick-sort/who?month=YYYY-MM&skip=0`.
- Selection: live rows on live accounts, type UNKNOWN, not flagged, `identifiesOnePayee(key)`, regardless of `needsCategoryReview`, grouped by key (both directions in one group). A group is listed for `month` when it has a money-out row in that month. Ranked by money out in the month, then all-time money out, then latest date, then key. Pages of `maxQuestions`. `total` is the full count for the month.
- Answers go through Task 4's `PUT /transactions/{id}/counterparty`. No new write endpoint.
- [ ] **Step 1: Write the failing tests:**
  - `whoBatchListsUnknownOnePayeeKeysEvenWhenAlreadySorted`.
  - `whoBatchSkipsWeakKeysAndFlaggedRows`.
  - `whoBatchRanksByMonthMoneyOut`.
  - `whoBatchTotalCountsAllGroupsNotOnePage`.
  - IT: `getWhoReturnsTheBatchForTheMonth`.
- [ ] **Step 2: Run them and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.** Reuse `patternsFor` and `PayeeLabel.of` for the shared fields.
- [ ] **Step 4: Run them and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(quick-sort): a who-only list of payees not known yet"`.

### Task 7: "Who you paid" split on the report

**Files:**
- Modify: `backend/src/main/java/com/finora/dto/ReportDto.java` (two trailing components)
- Modify: `backend/src/main/java/com/finora/service/ReportService.java` (`forMonth`, after `byCategory` ~line 107; constructor ~168)
- Test: `backend/src/test/java/com/finora/service/ReportServiceTest.java`

**Interfaces:**
- Consumes: Task 6 `QuickSortService.unknownPayeeKeys` (or move that query into a small shared helper both call, to avoid a service cycle).
- Produces:
  - `ReportDto` gains `List<WhoAmount> whoYouPaid` and `int unknownPayees`.
  - `record WhoAmount(String type, BigDecimal amount)`, where `type` is the `CounterpartyType` name, in the order PERSON, BUSINESS, FINANCIAL_INSTITUTION, GOVERNMENT, UNKNOWN, omitting zero parts.
- Algorithm (spec section 9.1), on the same `txns`, `spend::countsAsSpend` and `spend::spendAmount` as `byCategory`:
  1. Keep rows whose category key (same key expression as `byCategory`) is in the post-`withSpendLeft` map.
  2. Sum `spendAmount` per `counterpartyType` without flooring.
  3. Any non-UNKNOWN type whose sum is zero or less is added into UNKNOWN. If UNKNOWN ends up zero or less, omit it.
- [ ] **Step 1: Write the failing tests:**
  - `whoYouPaidTotalsTheCategoryTotal`: mixed types. `sum(whoYouPaid) == sum(categories)`.
  - `aCategoryCancelledByRefundsIsLeftOutOfBoth`.
  - `aTypeNettingNegativeFoldsIntoNotSureAndTotalsStillMatch`. (Review Focus 4.)
  - `governmentOmittedWhenZero`.
  - `unknownPayeesCountsTheWhoOnlyList`.
- [ ] **Step 2: Run them and see them fail.** `./mvnw -q test -Dtest=ReportServiceTest`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(reports): who you paid split that totals the category list"`.

### Task 8: Export, purge, OpenAPI, full backend check

**Files:**
- Modify: `backend/src/main/java/com/finora/dto/DataExportDto.java`, `backend/src/main/java/com/finora/service/DataExportService.java` (next to `senderInflowRules`, ~lines 496 and 930)
- Modify: `backend/src/main/java/com/finora/service/AccountPurgeSweepService.java` (next to `senderInflowRuleRepository.hardDeleteByUserId`, ~line 903)
- Regenerate: `backend/openapi/openapi.json` via `backend/scripts/generate-openapi-spec.sh`
- Test: `DataExportServiceTest.java`, `AccountPurgeSweepServiceIT.java`

**Interfaces:**
- Produces: `record CounterpartyAnswerExportDto(UUID id, String counterpartyKey, String counterpartyType, Instant createdAt, Instant updatedAt)`, written as `counterparty_answers.json`. The purge calls `userCounterpartyAnswerRepository.hardDeleteByUserId(userId)` inside the same transaction block as the sender rules.
- [ ] **Step 1: Write the failing tests:** `exportIncludesCounterpartyAnswers` and `purgeDeletesCounterpartyAnswers`.
- [ ] **Step 2: Run them and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement,** then run `backend/scripts/generate-openapi-spec.sh` and confirm the diff of `openapi.json` shows only the new fields and endpoints. Also confirm (spec section 9) that no cross-user read uses `counterpartyTypeAtVote` as a type source: `grep -rn "CounterpartyTypeAtVote\|counterpartyTypeAtVote" backend/src/main/java` lists only writes and the user's own export. Record the result in the PR description.
- [ ] **Step 4: Run the full backend suite.** `./mvnw verify`. Expected: BUILD SUCCESS, failsafe reports ITs ran (not "no *IT classes ran"). Then a value check on Sid's own local statements (not customer data): import, answer a payee, re-import, refresh, and confirm the type holds.
- [ ] **Step 5: Commit, push, PR 1.** `git commit -m "feat(counterparty): answers in Download My Data and account deletion"`, then push and open PR 1 per repo rules (check `gh repo view --json visibility`; if PRIVATE, ask before opening).

## PR 2 — Web

### Task 9: Types, endpoints, and the Quick sort who step

**Files:**
- Regenerate: `frontend/src/api/generated-types.ts` (`npm --prefix frontend run generate:types`)
- Modify: `frontend/src/types/index.ts`, `frontend/src/api/endpoints.ts` (`quickSortAnswer` gains optional `who`; add `setCounterparty(id, type | null)` and `quickSortWho(month, skip)`)
- Create: `frontend/src/components/WhoStep.tsx` (+ `WhoStep.test.tsx`)
- Modify: `frontend/src/components/QuickSortCard.tsx` (+ its test)

**Interfaces:**
- Produces: `WhoStep({ value, onPick }: { value: CounterpartyWho | null; onPick: (who: CounterpartyWho | null) => void })`, where `type CounterpartyWho = 'PERSON' | 'BUSINESS' | 'FINANCIAL_INSTITUTION'`. Buttons in order: Person, Shop, Bank, Not sure (Not sure calls `onPick(null)`). Task 11 reuses it.
- In `QuickSortCard`, when `question.askWho` is true: render `WhoStep` above the category buttons. The category buttons come from `answersByWho[who]` once a who is picked, and from `answers` before that or after Not sure. On answer, send `who` when picked.
- The payoff line (`quickSortPayoff.ts`) is unchanged. It already reads `remembered`, and it never promises to ask again.
- [ ] **Step 1: Write the failing tests:** `WhoStep` renders four buttons and Not sure reports null. `QuickSortCard`: `asksWhoFirstWhenAskWho`, `pickingPersonSwapsToThePersonList`, `answerSendsWho`, `noWhoStepWhenAskWhoIsFalse`.
- [ ] **Step 2: Run them and see them fail.** `npx node@22 $(npm --prefix frontend bin)/vitest run src/components/WhoStep.test.tsx src/components/QuickSortCard.test.tsx --root frontend` (or the repo's usual vitest invocation). Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and see them pass,** plus typecheck and lint for `frontend`. Expected: PASS, clean.
- [ ] **Step 5: Commit.** `git commit -m "feat(web): who step in Quick sort"`.

### Task 10: Change control in the edit modal

**Files:**
- Modify: `frontend/src/pages/Ledger.tsx` (`EditTransactionModal`, ~line 1589) (+ `Ledger.test.tsx`)

**Interfaces:**
- Consumes: `transactionsApi.setCounterparty` (Task 9) and `counterpartyLabel` (existing).
- Behaviour: a row labelled "Paid to" or "Received from" by direction, showing the current label or "Not known", and a "Change" control offering Person, Business, Bank, Government, and "Use automatic" when `counterpartySetByCustomer`. After a change, invalidate transaction queries. When the result has `remembered: false`, show "Changed for this payment only."
- [ ] **Step 1: Write the failing tests:** `editModalShowsPaidToForMoneyOut`, `changeSendsTheType`, `useAutomaticShownOnlyWhenSetByCustomer`, `weakKeyResultSaysThisPaymentOnly`.
- [ ] **Step 2: Run them and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and see them pass,** plus typecheck and lint. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(web): change who a payee is from the transaction"`.

### Task 11: "Who you paid" card and the who-only list

**Files:**
- Create: `frontend/src/pages/reportSections/WhoYouPaid.tsx` (+ test)
- Create: `frontend/src/components/WhoIsThisModal.tsx` (+ test)
- Modify: `frontend/src/pages/Reports.tsx` (render directly after `CategoryBreakdown`, ~line 249; add a card-shaped placeholder to `ReportBodySkeleton`)

**Interfaces:**
- Consumes: `report.whoYouPaid`, `report.unknownPayees`, `report.month`, `transactionsApi.quickSortWho`, `setCounterparty`, `WhoStep`.
- `WhoYouPaid({ report, onTellUsWho }: { report: Report; onTellUsWho: () => void })`. Returns null when the sum is zero. Layout and copy follow spec section 9.1 and Global Constraints: one split bar with `role="img"` and an aria-label listing every part and share; a legend; the footer when `unknownPayees > 0`; and the mostly-unknown state when UNKNOWN is at least 50% of the sum. Colors come from existing theme tokens, with no hex. Amount formatting and ink are the same as `CategoryBreakdown`'s (rounded rupees, expense ink as it uses it). Same `FinoraCard` and `SectionHeader` frame.
- `WhoIsThisModal({ month, open, onClose })`: pages through `quickSortWho`. Each item shows payee, pattern line and samples (reuse `QuickSortPattern`) and `WhoStep`. Picking calls `setCounterparty` and advances. Not sure advances without a call. On close, invalidate the report query.
- [ ] **Step 1: Write the failing tests:** `hiddenWithNoSpend`, `legendShowsEachPartWithShare`, `footerSaysOnePayeeSingular`, `mostlyUnknownAtExactlyHalf`, `normalJustUnderHalf`, `noButtonWhenMostlyUnknownAndNoPayeesListed`, `barHasAccessibleLabel`. Modal: `answeringAdvancesAndCallsSetCounterparty`, `notSureAdvancesWithoutCalling`, `closingInvalidatesTheReport`.
- [ ] **Step 2: Run them and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and see them pass,** plus typecheck and lint. Then look at both states in the browser (Chrome, local backend; light, dark and phone width). Expected: PASS, and screenshots match spec section 9.1.
- [ ] **Step 5: Commit, push, PR 2.** `git commit -m "feat(web): who you paid card and who-only list"`.

## PR 3 — Phone

### Task 12: Types, endpoints, and the Quick sort who step (phone)

**Files:**
- Regenerate: `mobile/src/api/generated-types.ts`. Modify: `mobile/src/types/index.ts`, `mobile/src/api/endpoints.ts` (same additions as Task 9)
- Create: `mobile/src/components/WhoStep.tsx` (+ test)
- Modify: `mobile/src/components/QuickSortPanel.tsx` (+ test)

**Interfaces:** same as Task 9, in React Native components. The same `CounterpartyWho` type lives in `mobile/src/types/index.ts`.
- [ ] **Step 1: Write the failing tests:** the same cases as Task 9, for `QuickSortPanel`.
- [ ] **Step 2: Run them and see them fail.** `npm --prefix mobile test -- WhoStep QuickSortPanel`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and see them pass,** plus mobile typecheck and lint. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(mobile): who step in Quick sort"`.

### Task 13: Detail sheet row and Change

**Files:**
- Modify: `mobile/src/screens/TransactionDetailSheet.tsx` (~line 173) (+ test)

**Interfaces:** same behaviour as Task 10. Present Change as an in-sheet option list, not a second native modal stacked on the sheet (stacked native modals freeze iOS).
- [ ] **Step 1: Write the failing tests:** the Task 10 cases for the sheet, plus `rowLabelIsReceivedFromForMoneyIn`.
- [ ] **Step 2: Run them and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and see them pass,** plus typecheck and lint. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(mobile): change who a payee is from the transaction"`.

### Task 14: "Who you paid" card and who-only list (phone)

**Files:**
- Create: `mobile/src/components/reportSections/WhoYouPaid.tsx` (+ test)
- Create: `mobile/src/screens/WhoIsThisScreen.tsx` (+ test), registered in the navigator the Reports screen uses
- Modify: `mobile/src/screens/ReportsScreen.tsx` (after `CategoryBreakdown`, ~line 330)

**Interfaces:** same props, states and copy as Task 11. "Tell us who" navigates to `WhoIsThisScreen` with `{ month }`. On return, invalidate the report query.
- [ ] **Step 1: Write the failing tests:** the Task 11 cases. Use `not.toBeOnTheScreen()` for hidden checks, not `waitFor(... toBeNull)`.
- [ ] **Step 2: Run them and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and see them pass,** plus typecheck and lint. Then check both states on the iOS simulator and the Android emulator against a local backend, with the worktree's mobile env pointed at localhost (check the first request URL). Expected: PASS, and both states match spec section 9.1.
- [ ] **Step 5: Commit, push, PR 3.** `git commit -m "feat(mobile): who you paid card and who-only list"`. Note in the PR that it ships with the next store build.

## Final verification (after each PR, and once more for all three)

- [ ] Rerun the full suites: `./mvnw verify`, then web and phone test, typecheck and lint.
- [ ] Re-read spec sections 3, 6–11 and tick each requirement against a test or a manual check. Anything not done is stated, with the reason.
- [ ] Merge-state checks per repo CLAUDE.md before each push, and after each merge (content on `origin/main`, `headRefOid`).
