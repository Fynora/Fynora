# Whole-Month Rule Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. CLAUDE.md forbids handing this work's review to subagents.

**Goal:** A month counts as whole when a statement's printed period covers it, even with no payment on its first or last day.

**Architecture:** Today the oldest and newest payment dates decide whether the first and last month are partial. One new method, `StatementReachService.historyEdges`, moves the oldest date back to the 1st, or the newest date forward to the month's last day, when one printed statement proves those days are covered. Dates never leave their own month, so month lists and ranges do not change. `MonthComparisonGate` stays as it is; its callers pass it the new dates.

**Tech Stack:** Java, Spring Boot, Spring Data JPA, PostgreSQL, JUnit 5, Mockito, Testcontainers.

**Spec:** `docs/superpowers/specs/2026-12-24-insights-redesign-design.md`, section 5 and part 0 of section 15.

## Global Constraints

- Dashboard, Reports, Advanced Reports and the Dashboard's custom range all use the same edges.
- No migration, no new field in any response, no change to web or phone code.
- Superseded and deleted statements never prove coverage.
- A missing statement period, or an account whose statements stop early, still makes a month partial.
- Test data is made up. Commit messages carry no AI attribution.
- This is its own pull request, on a fresh branch from `origin/main`. Merging needs Sid's yes.

## Behaviour that changes for customers

- Dashboard and Reports show some comparisons they hide today.
- Advanced Reports includes a newest month it leaves out today.
- **The health score can move up or down**, because it reads only whole months and some months now count.

## Review Focus

1. A file downloaded on 5 November that prints "1 to 30 November": November must stay partial, also when viewed in December.
2. The same early file uploaded again, or re-read by "Update statements", in December: still partial.
3. Bank statement covers November, card statement ends on the 11th: still held back as "statement behind".
4. No printed period (CSV, typed by hand): exactly today's answer.
5. First payment on 3 November, statement from 1 November: November is whole, and October is still "before your history".

---

### Task 1: Ask the database whether a statement covers some days

**Files:**
- Modify: `backend/src/main/java/com/finora/repository/StatementImportRepository.java`
- Test: `backend/src/test/java/com/finora/repository/StatementImportRepositoryIT.java`

**Interfaces:**
- Produces: `boolean existsPrintedPeriodCovering(UUID userId, Collection<UUID> accountIds, LocalDate from, LocalDate to, Instant heldSince)`

- [ ] **Step 1: Write the failing tests.** Use the class's existing helpers to save a user, an account and statements. `NOV_1`, `NOV_27`, `NOV_30` are 2026 dates; `DEC_1` is `2026-12-01T00:00:00Z`; `NOV_5` is `2026-11-05T00:00:00Z`. Each asks for `NOV_27` to `NOV_30` with `heldSince` set to `2026-11-30T00:00:00Z`, unless stated.

| Test | Statement saved | Expected |
|---|---|---|
| `covers_whenOnePeriodHoldsBothDays` | 1 to 30 Nov, imported `DEC_1` | true |
| `doesNotCover_whenThePeriodStopsADayEarly` | 1 to 29 Nov, imported `DEC_1` | false |
| `doesNotCover_whenThePeriodStartsAfterTheFirstDay` | 28 to 30 Nov, imported `DEC_1` | false |
| `doesNotCover_whenImportedBeforeTheMonthEnded` | 1 to 30 Nov, imported `NOV_5` | false |
| `doesNotCover_whenTheSameFileWasFirstImportedEarly` | hash `h1` imported `NOV_5` and superseded by a second row, hash `h1`, imported `DEC_1` | false |
| `doesNotCover_whenTheEarlyCopyWasDeleted` | as above, but the first row is soft-deleted, not superseded | false |
| `covers_whenALaterFullerFileReplacedAnEarlyOne` | hash `h1` imported `NOV_5`, superseded by hash `h2` imported `DEC_1` | true |
| `doesNotCover_whenSuperseded` | 1 to 30 Nov, imported `DEC_1`, superseded | false |
| `doesNotCover_anotherUsersStatement` | same row under a second user | false |
| `covers_withNoHeldSince` | 1 to 30 Nov, imported `NOV_5`, `heldSince` null | true |

- [ ] **Step 2: Run them and see them fail to compile.**

Run, from `backend/`: `./mvnw verify -Dit.test=StatementImportRepositoryIT -Dtest=NoUnitTests -Dsurefire.failIfNoSpecifiedTests=false`
Expected: compile error, method not found.

- [ ] **Step 3: Add the query.** Native, because the entity's `@SQLRestriction` hides deleted rows and the early copy may be deleted. 

```sql
SELECT EXISTS (
  SELECT 1 FROM statement_imports s
   WHERE s.user_id = :userId AND s.account_id IN (:accountIds)
     AND s.superseded_by IS NULL AND s.deleted_at IS NULL
     AND s.statement_period_start <= :from AND s.statement_period_end >= :to
     AND (CAST(:heldSince AS timestamptz) IS NULL OR (
            s.imported_at >= :heldSince
            AND NOT EXISTS (SELECT 1 FROM statement_imports o
                             WHERE o.user_id = s.user_id AND o.content_hash = s.content_hash
                               AND o.imported_at < :heldSince))))
```

- [ ] **Step 4: Run the same command.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(reports): ask whether a printed statement covers given days`.

### Task 2: One place that works out the edges

**Files:**
- Modify: `backend/src/main/java/com/finora/service/AccountCoverageService.java`, `backend/src/main/java/com/finora/service/StatementReachService.java`
- Test: `backend/src/test/java/com/finora/service/StatementReachServiceTest.java`, `backend/src/test/java/com/finora/service/AccountCoverageServiceTest.java`

**Interfaces:**
- Consumes: Task 1's `existsPrintedPeriodCovering`.
- Produces:
  - `AccountCoverageService.printedPeriodCovers(UUID userId, Collection<UUID> accountIds, LocalDate from, LocalDate to, boolean onlyIfHeldAtEnd)` returning `boolean`. When the flag is true, `heldSince` is the start of `to` in the user's zone (`UserZone.forUser`); otherwise null. An empty account list returns false without a query.
  - `StatementReachService.HistoryEdges(LocalDate earliest, LocalDate latest)`, a public record.
  - `StatementReachService.historyEdges(UUID userId, Collection<UUID> accountIds, LocalDate earliestTxn, LocalDate latestTxn)` returning `HistoryEdges`.

- [ ] **Step 1: Write the failing tests** in `StatementReachServiceTest`. `coverage` is already a mock there, so an unstubbed call returns false. `nov(day)` exists. `USER` stands for the class's own user id field and `IDS` for a one-item list holding one account id.

```java
@Test
void historyEdges_reachTheEndsOfTheirMonths_whenAStatementCoversThem() {
    when(coverage.printedPeriodCovers(USER, IDS, nov(1), nov(3), false)).thenReturn(true);
    when(coverage.printedPeriodCovers(USER, IDS, nov(27), nov(30), true)).thenReturn(true);
    assertThat(service.historyEdges(USER, IDS, nov(3), nov(27)))
            .isEqualTo(new StatementReachService.HistoryEdges(nov(1), nov(30)));
}

@Test
void historyEdges_stayOnThePayments_whenNothingCoversTheRest() {
    assertThat(service.historyEdges(USER, IDS, nov(3), nov(27)))
            .isEqualTo(new StatementReachService.HistoryEdges(nov(3), nov(27)));
}

@Test
void historyEdges_askNothing_whenPaymentsAlreadyReachBothEnds() {
    assertThat(service.historyEdges(USER, IDS, nov(1), nov(30)))
            .isEqualTo(new StatementReachService.HistoryEdges(nov(1), nov(30)));
    verifyNoInteractions(coverage);
}

@Test
void historyEdges_areEmpty_withNoPayments() {
    assertThat(service.historyEdges(USER, IDS, null, null))
            .isEqualTo(new StatementReachService.HistoryEdges(null, null));
}
```

Add one where only the end is covered, expecting `(nov(3), nov(30))`. In `AccountCoverageServiceTest`, assert that for a user in `Asia/Kolkata` the flag passes `2026-11-29T18:30:00Z` for `to` = 30 November, that no flag passes null, and that an empty account list makes no repository call.

- [ ] **Step 2: Run** `./mvnw test -Dtest='StatementReachServiceTest,AccountCoverageServiceTest'`. Expected: compile error.
- [ ] **Step 3: Implement both methods** with the signatures above. The start asks for days from the 1st to `earliestTxn`, flag false. The end asks from `latestTxn` to the month's last day, flag true.
- [ ] **Step 4: Run the same command.** Expected: pass.
- [ ] **Step 5: Commit** `feat(reports): let a printed statement complete a month`.

### Task 3: Reports and Advanced Reports use the edges

**Files:**
- Modify: `backend/src/main/java/com/finora/service/ReportService.java` (`coverageFor`, `trend`), `backend/src/main/java/com/finora/service/AdvancedReportService.java` (`build`)
- Test: `ReportServiceTest`, `AdvancedReportServiceTest` in `backend/src/test/java/com/finora/service/`; `backend/src/test/java/com/finora/controller/ReportControllerIT.java`

**Interfaces:**
- Consumes: Task 2's `historyEdges` and `HistoryEdges`.

- [ ] **Step 1: Write the failing tests.**

`ReportServiceTest`: history from 1 Jun to 26 Sep with `accountCoverageService.printedPeriodCovers(any(), any(), eq(26 Sep), eq(30 Sep), eq(true))` returning true. Assert September's comparison is reliable with no gate reason, and its trend point is `complete`. The existing test without the stub must still expect `SELECTED_MONTH_PARTIAL`.

`ReportServiceTest`: history from 3 Aug, start covered. Assert August's own comparison is still `PRIOR_BEFORE_HISTORY`, and September against August is reliable.

`AdvancedReportServiceTest`: its `reach` is a mock, so in `setUp` make `historyEdges` answer with the two dates it was given. New test: the partial September of `aNewestMonthThatIsNotWholeIsLeftOutAndSaid`, with edges ending 30 Sep. Assert `endMonth` is `2026-09` and `leftOutMonth` and `leftOutReason` are null.

`ReportControllerIT`, with real rows. Add an overload of the class's `statement(...)` helper that also takes the import time, and use it on the savings account:
- `aQuietLastDay_isWhole_whenTheStatementRunsToMonthEnd`: `userWithFourMonths(26 Sep)` and a statement 1 to 30 Sep imported 1 Oct 2026. Assert `complete` true and the comparison reliable for `2026-09`.
- `aFileDownloadedMidMonth_doesNotCompleteIt`: the same, imported 27 Sep 2026. Assert `complete` false and `SELECTED_MONTH_PARTIAL`.
- `aCardThatStopsEarly_stillHoldsTheMonthBack`: `userWithACardBehind(MANUAL)` and the covering savings statement. Assert `ACCOUNT_STATEMENT_BEHIND`.

- [ ] **Step 2: Run** `./mvnw verify -Dtest='ReportServiceTest,AdvancedReportServiceTest' -Dit.test=ReportControllerIT`. Expected: the new "whole" tests fail; the rest pass.
- [ ] **Step 3: Implement.** In each of the three methods, call `historyEdges` right after the two payment dates are read, past the null check, and use its dates from there on. In `AdvancedReportService`, `latestDayPartial` reads the new `latest`.
- [ ] **Step 4: Run the same command.** Expected: pass.
- [ ] **Step 5: Commit** `fix(reports): count a month as whole when its statement covers it`.

### Task 4: Dashboard uses the edges

**Files:**
- Modify: `backend/src/main/java/com/finora/service/DashboardService.java` (`summarize`, `priorMonthGateReason`, `computeHealthScore`), `backend/src/main/java/com/finora/service/DashboardRangeService.java` (`summarize`)
- Test: `DashboardServiceTest`, `DashboardRangeServiceTest`, `MoneyFlowAnswersTest` in `backend/src/test/java/com/finora/service/`

**Interfaces:**
- Consumes: Task 2's `historyEdges` and `HistoryEdges`.

- [ ] **Step 1: Write the failing tests.** Every mocked `StatementReachService` in these classes, including the two built inline in `DashboardServiceTest`, answers `historyEdges` with the dates it was given.

`DashboardServiceTest`:
- Prior month's first payment is on 3 June, with at least 3 payments in June and July, and edges starting 1 June. Assert `comparisonGateReason` is null and `expenseDeltaPct` is not null.
- The same rows with unchanged edges. Assert `PARTIAL_PRIOR_MONTH`.
- Health score: two months of income and spending, the last payment on 28 July. Assert the savings-rate part uses July when edges end 31 July, and June when they do not. Read the figure the way the class's existing savings-rate tests do.

`DashboardRangeServiceTest`: the period before starts on 1 June and the first payment is on 3 June. Assert `PRIOR_PERIOD_BEFORE_HISTORY` with unchanged edges, and null with edges starting 1 June.

- [ ] **Step 2: Run** `./mvnw test -Dtest='DashboardServiceTest,DashboardRangeServiceTest,MoneyFlowAnswersTest'`. Expected: the new tests fail.
- [ ] **Step 3: Implement.** `DashboardService.summarize` works out the edges once, from the oldest and newest date in `activeForTotals` and `liveAccountIds`. Pass the `HistoryEdges` to `priorMonthGateReason` and `computeHealthScore`, and delete their own min and max reads. In `DashboardRangeService`, only the gate call takes `edges.earliest()`; ranges keep the payment dates.
- [ ] **Step 4: Run the same command.** Expected: pass.
- [ ] **Step 5: Correct the comments** that say payment dates alone decide this: `MonthComparisonGate.isPartialBoundaryMonth`, `DashboardService.isPartialBoundaryMonth` and `ReportTrendPoint.complete`.
- [ ] **Step 6: Commit** `fix(dashboard): count a month as whole when its statement covers it`.

### Task 5: Check it and open the pull request

- [ ] **Step 1: Run everything:** `./mvnw verify` from `backend/`. Expected: no failures, and `*IT` classes ran.
- [ ] **Step 2: Look for missed callers:** `git grep -n "findEarliestTxnDate\|findLatestTxnDate\|isPartialBoundaryMonth" -- backend/src/main`. Every use that decides whether a month is whole goes through `historyEdges`. Two need no change: `MonthReachService` already reads printed periods, and `AnalyticsService` with `MultiYearCoverage` uses only the month of the first payment, which this work never moves.
- [ ] **Step 3: See it running.** Start the app locally with a made-up statement for a full month whose last payment is two days before the end. Check that Dashboard and Reports show the comparison, then repeat with a mid-month file and check that they do not.
- [ ] **Step 4: Check for changes on main,** then push and open the pull request. State the health score change in plain words.
