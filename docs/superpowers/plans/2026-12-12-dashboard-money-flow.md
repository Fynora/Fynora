# Dashboard Money Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The owner does not want subagents or delegated review on this repository.

**Goal:** Replace the web and phone dashboards with one sentence and one bar that say what came in, where it went and what was kept, with every uncertain month saying so.

**Architecture:** One set of server classes works out the month's result, its coverage and the whole rupees to show. The dashboard, Reports and trend answers all carry that result. Web and phone only choose words and layout from it, and one shared file of cases holds all three to the same answers.

**Tech Stack:** Spring Boot and Maven; React, TypeScript, Vite, Tailwind, react-query, vitest; Expo SDK 58, React Native, Reanimated, jest, Maestro.

**Spec:** [design](../specs/2026-12-12-dashboard-money-flow-design.md) and [approval addendum](../specs/2026-12-12-dashboard-money-flow-addendum.md). The addendum wins where they differ. Read both first.

> **Status, 13 December 2026:** steps 1 to 4 are merged (#2823, #2826, #2828, #2830). The web dashboard is live; the
> phone one reaches customers with the next store build. Still to do: the checks on real phones (task 20, step 4), the
> Maestro flow, which needs a release build, and "After the release" below. The boxes were not ticked while working.

## The plan in short

| Step | What ships | What customers see | Undo |
|---|---|---|---|
| 0 | Web: each account's loaded data kept separate (#2821) | nothing | revert |
| 1 | Server answers (tasks 1 to 6) | one fix: an SIP is no longer given as the reason expenses rose | revert; the new fields are additions |
| 2 | Reports wording, and new homes for moved features (tasks 7 to 10) | Reports says "at least" when money isn't counted yet; date-range totals and confidence appear in their new places | revert |
| 3 | Web dashboard (tasks 11 to 15) | the new web dashboard | revert and redeploy |
| 4 | Phone dashboard (tasks 16 to 20) | the new phone dashboard, after a store release | a server switch |
| Later | Delete the old phone dashboard, one release after step 4 | nothing | |

Each step merges before the next one starts, from a fresh worktree on `origin/main`.

**One correction found while planning,** now also in the addendum. It used to round each category normally and
let "The rest" take what remained. Web names five categories and the phone three, so the two apps could show the same category ₹1
apart. Instead, the server rounds the whole category list once, so it adds up to the shown expenses, and "The rest" is
simply the sum of the categories not named. Checked on 20,000 random months: every total matched and "The rest"
was never below zero, where the earlier rule went below zero 174 times out of 40,000. About 7 in 100
categories show ₹1 differently from normal rounding, always less than ₹1 from the exact amount. Reports uses
the same shown rupees (tasks 8 and 9), so the pages agree.

## Global Constraints

- No change to what counts as income or expense, or to the health score number.
- Every existing response field keeps its name and meaning. The one exception is `expenseCategoryMovers`, which stops counting investments.
- Apps never compare amounts to decide a state. They read `result` and `reach.code`.
- No `moneyFlow` in the answer: show income and expenses as plain figures, with no sentence and no bar.
- Expense amounts in transaction rows stay red and income green. No purple, no brass on web, no sidebar or More menu regrouping.
- Hero `#1B1A18` light, `#0E0F13` dark. Categories, largest first: `#F4F1EC` `#D3CEC4` `#B5B0A6` `#99958C` `#837F77`, then `#7A766E`. Left over `#3DA870`, Invested `#8ED3AE`.
- The phone's bottom bar does not change: not its items, look, fill, size or behaviour (Sid, 12 December).
- Every phone button is at least 44 by 44. Amounts are never cut off at the largest text sizes.
- Names and narrations never go to Logo.dev, only web addresses from the server's own list.
- Fixtures and screenshots use made-up data only.
- Commit messages carry no AI attribution of any kind. Commits need `npm ci` in the repository root first.
- Node 22 for web and phone checks: prefix with `npx -y node@22`. At most two heavy builds at once.
- Before writing phone code, read the Expo SDK 58 page for each module used: https://docs.expo.dev/versions/v58.0.0/
- A finished step means: its full module suite, lint and type-check pass, and the checks listed in its last task were run.

## Review Focus

Five things the design does not mention that could still go wrong for someone. Each has a test in the task named.

1. The phone updates while yesterday's saved dashboard answer is on it, without the new fields: it shows loading, then the new page, never a crash (task 17).
2. It is 00:30 on 1 December in India, still 30 November in UTC: December is the ongoing month (task 3).
3. A month's only income is ₹0.40: it reads as no income, never "You kept ₹0" (task 1).
4. Two categories share a name because one was deleted and made again: nothing is counted twice or lost (task 2).
5. Amounts in crores and a 40-letter category name: they wrap or shorten the name, and the amount stays whole (tasks 12 and 18).

## File map

**Server**, in `backend/src/main/java/com/finora/`

| File | Job |
|---|---|
| `service/MoneyFlowMath.java` (new) | rounding and result code; pure |
| `service/MoneyFlowBuilder.java` (new) | one month's rows to a `MoneyFlowDto`; pure |
| `service/MonthReachService.java` (new) | which days of a month the statements cover |
| `service/NeedsYouService.java` (new) | the ordered "Needs you" rows |
| `dto/MoneyFlowDto.java`, `dto/MonthReachDto.java`, `dto/NeedsYouActionDto.java` (new) | answers |
| `service/RefundNetting.java` | one grouping by category id, used by the total and the list |
| `service/ReportService.java`, `service/DashboardService.java`, `service/AdvancedReportService.java` | carry the answers |
| `db/migration/V<next>__dashboard_money_flow_switch.sql` (new) | the switch |
| `backend/src/test/resources/money-flow-cases.json` (new) | shared cases |

**Web**, in `frontend/src/`: `lib/moneyFlow.ts`, `lib/noticeQueue.ts`, `pages/reportSections/RangeTotals.tsx`,
`components/GlassPanel.tsx`, and `pages/dashboard/` (`useMoneyMonth.ts`, `MoneyFlowHero.tsx`, `FlowBar.tsx`,
`MonthPicker.tsx`, `SixMonths.tsx`, `NeedsYou.tsx`, `NoticeSlot.tsx`, `TodayPart.tsx`, `HealthLine.tsx`). `pages/Dashboard.tsx`
shrinks to the page layout.

**Phone**, in `mobile/src/`: the same `lib/moneyFlow.ts` and `lib/noticeQueue.ts` (the apps share no code, so each
keeps a copy held to the shared cases), `lib/dashboardSwitch.ts`, `components/BankLogo.tsx`, `components/moneyFlow/` with the same
parts, and `screens/MoneyFlowScreen.tsx`. `screens/DashboardScreen.tsx` becomes the chooser; today's screen moves unchanged to `screens/ClassicDashboardScreen.tsx`.

---

# Pull request 1: server

Branch `feature/dashboard-money-flow-server`. Run backend commands from `backend/`.

### Task 1: Rounding and the result code

**Files:**
- Create: `backend/src/main/java/com/finora/service/MoneyFlowMath.java`
- Create: `backend/src/test/resources/money-flow-cases.json`
- Modify: `scripts/detect-changed-areas.py` (`AREAS`)
- Test: `backend/src/test/java/com/finora/service/MoneyFlowMathTest.java`

**Interfaces:**
- Produces:
  - `enum MoneyFlowResult { NOTHING, INVESTED_ONLY, NO_INCOME, KEPT, EVEN, OVERSPENT, KEPT_AT_LEAST, OVERSPENT_AT_LEAST, UNSETTLED }` (nested in `MoneyFlowMath`)
  - `record Shown(long income, long expense, long uncounted, long invested, long kept, long leftOver)`; `kept` is income less expense and may be negative; `leftOver` is kept less invested and may be negative
  - `static Shown shown(BigDecimal income, BigDecimal expense, BigDecimal uncounted, BigDecimal invested)`
  - `static List<Long> shownParts(List<BigDecimal> largestFirst, long shownTotal)`
  - `static MoneyFlowResult result(Shown s, boolean answerCouldMoveCounted)`

- [ ] **Step 1: Write the shared cases file.** An array of objects: `name`, `income`, `expense`, `uncounted`, `invested` (strings with paise), `answerCouldMoveCounted`, `reachCode`, `month`, `categories` (exact strings, largest first), then expected `result`, `shown`, `shownCategories`, `headline`. Include at least these, each with reach `REACHES_END`:

| Name | I / E / U / invested | Result | Headline |
|---|---|---|---|
| kept | 145000 / 78554 / 0 / 20000 | KEPT | You kept ₹66,446 of the ₹1,45,000 that came in. |
| even | 50000 / 50000 / 0 / 0 | EVEN | You spent everything that came in. |
| even after rounding | 50000.40 / 50000.10 / 0 / 0 | EVEN | You spent everything that came in. |
| overspent | 60000 / 72500 / 0 / 0 | OVERSPENT | You spent ₹12,500 more than came in. |
| no income | 0 / 4200 / 0 / 0 | NO_INCOME | You spent ₹4,200. No income in these statements. |
| forty paise of income | 0.40 / 4200 / 0 / 0 | NO_INCOME | You spent ₹4,200. No income in these statements. |
| nothing | 0 / 0 / 0 / 0 | NOTHING | No money came in or went out. |
| only an SIP | 0 / 0 / 0 / 20000 | INVESTED_ONLY | You invested ₹20,000. No income or spending in these statements. |
| kept at least | 100000 / 90000 / 80000 / 0 | KEPT_AT_LEAST | You kept at least ₹10,000 of the ₹1,00,000 counted as income. |
| overspent at least | 10000 / 90000 / 30000 / 0 | OVERSPENT_AT_LEAST | You spent at least ₹50,000 more than came in. |
| uncounted exactly covers it | 10000 / 40000 / 30000 / 0 | UNSETTLED | You spent ₹40,000. What you kept isn't settled yet. |
| only uncounted | 0 / 0 / 5000 / 0 | UNSETTLED | Money came in, but it isn't counted yet. |
| sender could move counted money | 100000 / 90000 / 80000 / 0, flag true | UNSETTLED | You spent ₹90,000. What you kept isn't settled yet. |

  Repeat "kept", "overspent", "nothing", "kept at least" and "unsettled" with `ONGOING` ("So far in December, you've kept ₹66,446 of the ₹1,45,000 that came in.") and `STATEMENTS_MISSING` ("On the statements you've added, you kept ₹66,446 of the ₹1,45,000 that came in."). Headlines use a plain apostrophe.

- [ ] **Step 2: Write the failing tests**

```java
@ParameterizedTest @MethodSource("cases")
void matchesTheSharedCases(Case c) {
    Shown s = MoneyFlowMath.shown(c.income(), c.expense(), c.uncounted(), c.invested());
    assertThat(s).isEqualTo(c.shown());
    assertThat(MoneyFlowMath.result(s, c.answerCouldMoveCounted())).isEqualTo(c.result());
    assertThat(MoneyFlowMath.shownParts(c.categories(), s.expense())).isEqualTo(c.shownCategories());
}
@Test void partsAlwaysAddUpAndStayWithinARupee() {           // 20,000 random months, seed 7
    assertThat(parts.stream().mapToLong(Long::longValue).sum()).isEqualTo(shownTotal);
    // each part: |shown - exact| < 1 rupee, and never negative
}
@Test void spareRupeesGoToTheLargestFractionsEarlierRowsFirst() {
    assertThat(MoneyFlowMath.shownParts(List.of(bd("10.60"), bd("10.60"), bd("10.60")), 32))
        .containsExactly(11L, 11L, 10L);
}
```

- [ ] **Step 3: Run:** `./mvnw -o test -Dtest=MoneyFlowMathTest`. Expected: compile failure, `MoneyFlowMath` not found.
- [ ] **Step 4: Implement.** Each amount rounds `HALF_UP` to a whole rupee. `shownParts` takes the floor of each part, then gives `shownTotal − sum of floors` spare rupees to the largest fractions, earlier rows first. `result`, in order: with `uncounted == 0`, income and expense both 0 gives `INVESTED_ONLY` when `invested > 0`, else `NOTHING`; income 0 gives `NO_INCOME`; then `KEPT`, `EVEN`, `OVERSPENT`. With `uncounted > 0`: the flag gives `UNSETTLED`; income above expense gives `KEPT_AT_LEAST`; expense above income plus uncounted gives `OVERSPENT_AT_LEAST`; anything else `UNSETTLED`.
- [ ] **Step 5: Run again.** Expected: PASS.
- [ ] **Step 6: Make the web and phone jobs run when the cases change.** Add `"backend/src/test/resources/money-flow-cases.json"` to the `mobile` and `frontend` tuples in `AREAS`, plus one self-test row expecting backend, frontend and mobile all true. Run `python3 scripts/detect-changed-areas.py --self-test`. Expected: pass.
- [ ] **Step 7: Commit:** `feat(backend): money flow rounding and result codes, with shared cases`

### Task 2: One month's rows to a money flow

**Files:**
- Create: `service/MoneyFlowBuilder.java`, `dto/MoneyFlowDto.java`
- Modify: `service/RefundNetting.java:161` (`spendTotal`)
- Test: `service/MoneyFlowBuilderTest.java`, `service/RefundNettingTest.java`

**Interfaces:**
- Consumes: task 1; `FlowTotals`, `PayeeJoins.mainOf(String)`, `CounterpartyIdentity.identifiesOnePayee(String)`.
- Produces:
  - `record MoneyFlowDto(String month, MoneyFlowMath.MoneyFlowResult result, MonthReachDto reach, BigDecimal income, BigDecimal expense, BigDecimal kept, BigDecimal uncounted, int uncountedCount, String uncountedReason, BigDecimal invested, MoneyFlowMath.Shown shown, List<Category> categories)`
  - `record MoneyFlowDto.Category(UUID id, String name, BigDecimal amount, long shown, BigDecimal givenBack, long givenBackShown)`, with `@Schema(name = "MoneyFlowCategory")` because API types are keyed by simple name
  - `static MoneyFlowDto MoneyFlowBuilder.build(YearMonth month, List<Transaction> reportableMonthRows, RefundNetting spend, FlowTotals.Context flow, PayeeJoins joins, Map<UUID, Category> categoriesById, MonthReachDto reach)`
  - `Map<UUID, BigDecimal> RefundNetting.spendByCategoryId(Collection<Transaction> rows)`; a null key means no category; each group floored at zero

- [ ] **Step 1: Write the failing tests** (made-up rows, built the way `ReportServiceTest` does):

```java
@Test void categoriesAddUpToExpenses()               // sum(category.amount) == expense; sum(category.shown) == shown.expense
@Test void investmentsStayOutOfCategoriesAndExpense() // SIP 20,000: invested 20000, no category holds it
@Test void paymentsLessWhatCameBackEqualTheTotal()   // groceries 15,200 with a 380 refund: amount 14820, givenBack 380
@Test void refundLargerThanItsCategoryDropsTheRow()  // category absent, expense not reduced elsewhere
@Test void deletedCategoryJoinsUncategorized()       // id null, name "Uncategorized", nothing lost
@Test void categoryDeletedAndMadeAgainIsNotMerged()  // old id's 500 in Uncategorized, new "Food" holds only its own 700
@Test void transfersDuplicatesAndMatchedCardBillsAreLeftOut()
@Test void orderIsAmountThenName()
```

- [ ] **Step 2: Write the failing safeguard tests**

```java
@Test void senderWithWaitingAndCountedMoneyIsUnsettled() {
    // "vpa:asha@examplebank": 50,000 counted as income by Fynora, 8,000 waiting
    assertThat(flow.result()).isEqualTo(UNSETTLED);
}
@Test void aJoinedSpellingOfTheSameSenderCountsToo()           // two keys joined by PayeeJoins: UNSETTLED
@Test void theSameSenderAlreadyAnsweredByTheCustomerIsFine()   // counted row has inflowKindId set: KEPT_AT_LEAST
@Test void aKeyThatNamesNoOnePersonIsIgnored()                 // masked key: KEPT_AT_LEAST
@Test void noAnswerEverTakesTheMonthOutOfItsRange() {
    // 20,000 random months, seed 12. For each month that reads "at least", apply every built-in kind, for one
    // payment and for the whole sender, a share of a bill, and filing the payment under Salary and Friend Repayment.
    // Exact kept must stay within [I − E, I − E + U] in every one.
}
```

  Port the last test from the probe used for the addendum: `ReportService.totalsOf` before and after each answer.

- [ ] **Step 3: Run:** `./mvnw -o test -Dtest='MoneyFlowBuilderTest,RefundNettingTest'`. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - `spendTotal` becomes the sum of `spendByCategoryId`. Existing `RefundNettingTest` tests pass unchanged.
  - Totals and categories use `RefundNetting.excludingInvestmentTransfers(rows)`. `invested` is the expense rows that filter removed, through `reportableAmount`.
  - `givenBack` is the plain amount of the category's expense rows less the category's amount. It therefore includes refunds and shares friends paid back.
  - The result is safe only when no sender is in both groups: waiting rows (`FlowTotals.isUnresolvedInflow`), and income rows this month with no customer answer (`flow.choices().chosenFor(t) == null`) that are not waiting. Senders compare by `joins.mainOf(key)`, only for keys where `identifiesOnePayee` is true.
- [ ] **Step 5: Run again.** Expected: PASS. If the last test finds a failing answer, widen the rule until it passes. Never loosen the test.
- [ ] **Step 6: Commit:** `feat(backend): build one month's money flow from its transactions`

### Task 3: How much of the month the statements cover

**Files:**
- Create: `service/MonthReachService.java`, `dto/MonthReachDto.java`
- Test: `service/MonthReachServiceTest.java`

**Interfaces:**
- Consumes: `AccountCoverageService.printedSpansOverlapping`, `gapsForUser`, `latestCoverageEnds`; `MonthComparisonGate.overlapsGap`, `behindAccountIds`.
- Produces:
  - `record MonthReachDto(Code code, LocalDate from, LocalDate through, int trackedAccounts, List<BehindAccount> behind, List<String> unchecked)`, `enum Code { REACHES_END, UNKNOWN, ONGOING, STATEMENTS_MISSING }`, `record BehindAccount(UUID accountId, String name, LocalDate through)` (schema name `MonthReachBehindAccount`)
  - `MonthReachService.Facts factsFor(UUID userId)`: accounts, gaps, newest statement ends, first and newest data month, loaded once
  - `MonthReachDto forMonth(Facts facts, YearMonth month, Map<UUID, LocalDate> firstRow, Map<UUID, LocalDate> lastRow, LocalDate today)`

**Rules, in this order:**
1. An account belongs to the month when it has a counted row in it, a printed period overlapping it, or is behind it.
2. `ONGOING`: the month is the current month or later, by `today` in the customer's own time zone.
3. `STATEMENTS_MISSING`: a gap overlaps the month; or an account is behind it (newest two months only, as today); or the month is the customer's first month and no printed period starts on or before the 1st.
4. `UNKNOWN`: an account with rows and no printed period. A linked account that syncs normally is not unknown; it reaches the end.
5. `REACHES_END`: the rest. In older months an account that simply stops is treated as closed, as today.

`behind` and `unchecked` are filled for every code, behind sorted by date then name. `through` is the newest day covered.

- [ ] **Step 1: Write the failing tests**

```java
@Test void statementToThe30thWithItsLastPaymentOnThe28thReachesTheEnd()   // REACHES_END, through 30 Nov
@Test void halfPastMidnightInIndiaIsAlreadyTheNewMonth()                  // today 2026-12-01: December ONGOING, November not
@Test void oneShortAccountIsNamedWithItsOwnDate()                         // "HDFC Card", 8 Dec
@Test void severalShortAccountsAreAllListedEarliestFirst()
@Test void cashWalletMakesTheMonthUnknown()                               // unchecked ["Cash Wallet"]
@Test void missingBeatsUnknown()
@Test void linkedAccountThatSyncsIsNotUnknown()
@Test void closedCardDoesNotBlockAMonthFromMarch()
@Test void firstMonthStartingOnThe12thIsMissing()
@Test void noAccountsLeftGivesZeroTrackedAndNoDates()
```

- [ ] **Step 2: Run:** `./mvnw -o test -Dtest=MonthReachServiceTest`. Expected: FAIL.
- [ ] **Step 3: Implement** the rules. Do not use `isPartialBoundaryMonth`: it reads transaction dates, not printed periods.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit:** `feat(backend): say how far each month's statements reach`

### Task 4: Put it in the Reports, trend and dashboard answers

**Files:**
- Modify: `service/ReportService.java:67` (`forMonth`), `:360` (`trend`), `:399` (`ReportTrendPoint`); `dto/ReportDto.java`; `service/DashboardService.java:77` (`summarize`); `dto/DashboardSummaryDto.java`
- Test: `service/ReportServiceTest.java`, `service/DashboardServiceTest.java`, `controller/DashboardStatementReachIT.java`

**Interfaces:**
- Produces:
  - `ReportDto.moneyFlow` and `DashboardSummaryDto.moneyFlow`, both `MoneyFlowDto`, added last
  - `record ReportTrendPoint(String month, BigDecimal income, BigDecimal expense, int transactionCount, boolean complete, MoneyFlowResult result, MonthReachDto.Code reach, MoneyFlowMath.Shown shown, BigDecimal uncounted, BigDecimal invested)`; the record keeps its name

- [ ] **Step 1: Write the failing tests**

```java
@Test void dashboardAndReportSayTheSameThingForTheSameMonth() // summary.moneyFlow() equals report.moneyFlow()
@Test void eachTrendMonthMatchesThatMonthsReport()            // result, reach, shown, for 3 months incl. one uncounted
@Test void trendStillStopsAtTwelveMonths()
@Test void aLargerSipIsNotTheReasonExpensesRose()             // expenseCategoryMovers has no "Investments"
@Test void noTransactionsGivesNoMoneyFlow()                   // moneyFlow null, reportingMonth null, no exception
@Test void existingFieldsAreUnchanged()                       // income, expense, spendByCategory (still with investments), complete
```

- [ ] **Step 2: Run:** `./mvnw -o test -Dtest='ReportServiceTest,DashboardServiceTest'`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Call `factsFor` once per request. Movers read `activeForTotals` rather than `active`; `spendByCategory` keeps `active`. `trend` builds each point from the same rows `forRange` loads, so a month is not read twice. For a month with no rows, `ReportDto.moneyFlow` has result `NOTHING`.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Measure the 12-month trend** on a seeded local account with 5 accounts and 3,000 transactions, before and after. Note both times in the pull request. More than one extra query per month is a defect to fix here.
- [ ] **Step 6: Commit:** `feat(backend): carry the money flow in the dashboard, reports and trend answers`

### Task 5: Needs you

**Files:**
- Create: `service/NeedsYouService.java`, `dto/NeedsYouActionDto.java`
- Modify: `service/DashboardService.java:813` (`buildNotifications` stays, for the web bell and older phones), `dto/DashboardSummaryDto.java`
- Test: `service/NeedsYouServiceTest.java`

**Interfaces:**
- Produces: `record NeedsYouActionDto(Kind kind, int count, String name, LocalDate date, BigDecimal amount, UUID targetId)`, `enum Kind { CARD_BILL, LOW_BALANCE, BUDGET_REACHED, PAYMENTS_TO_SORT, DUPLICATES, STATEMENT }`, and `DashboardSummaryDto.actions`

| Kind | Counts | Leads with | `targetId` |
|---|---|---|---|
| `CARD_BILL` | cards due within 7 days | earliest date, then largest amount, then name; amount is null when the amount owed is not known | account |
| `LOW_BALANCE` | savings and wallets below the customer's limit | largest shortfall, then name | account |
| `BUDGET_REACHED` | budgets at or above their limit | largest amount over, then name | category |
| `PAYMENTS_TO_SORT` | `findByUserIdAndNeedsCategoryReviewTrueAndAccountIdIn…`, less duplicates, the same set the review screen starts from | nothing | none |
| `DUPLICATES` | `duplicateTransactionCount` | nothing | none |
| `STATEMENT` | accounts behind the reporting month; 1 when only a gap is known | earliest date, then name | account |

- [ ] **Step 1: Write the failing tests**

```java
@Test void kindsComeInTheFixedOrderWhateverTheAccountsOrder()  // shuffle accounts 50 times, same list
@Test void twoCardBillsShareOneRowLedByTheEarliest()           // count 2, date 18 Dec
@Test void unknownAmountOwedLeavesTheAmountOut()
@Test void nothingToDoIsAnEmptyList()
@Test void atMostSixRows()
@Test void dueTodayAndInSevenDaysCountAndEightDoesNot()
@Test void theOldNotificationsAreUnchanged()
```

- [ ] **Step 2: Run:** `./mvnw -o test -Dtest=NeedsYouServiceTest`. Expected: FAIL.
- [ ] **Step 3: Implement**, reusing the exact conditions in `buildNotifications`. Then run again. Expected: PASS.
- [ ] **Step 4: Commit:** `feat(backend): an ordered list of what needs the customer`

### Task 6: The switch, API types and the whole-step check

**Files:**
- Create: `backend/src/main/resources/db/migration/V<next>__dashboard_money_flow_switch.sql`
- Modify: `dto/DashboardSummaryDto.java`, `service/DashboardService.java`, `backend/openapi/openapi.json`, and `src/api/generated-types.ts` in `frontend`, `mobile` and `admin-portal`
- Modify: `frontend/src/types/index.ts`, `mobile/src/types/index.ts` (the new fields, all optional)
- Test: `controller/AdminFeatureFlagControllerIT.java`, `service/DashboardServiceTest.java`, `mobile/src/screens/DashboardScreen.test.tsx`

**Interfaces:**
- Produces: `DashboardSummaryDto.moneyFlowEnabled` (boolean), from `featureFlagService.isEnabled("DASHBOARD_MONEY_FLOW")`

- [ ] **Step 1: Pick the migration number** on the day: `git fetch origin`, then list the folder on `origin/main` and open branches. The newest on 12 December is V373.
- [ ] **Step 2: Write the failing tests:** the flag is listed for admins and starts on; turning it off makes `moneyFlowEnabled` false on the next summary; today's `DashboardScreen` renders from a summary that has all the new fields.
- [ ] **Step 3: Add the migration,** in the form V261 uses, with `enabled` true. Nothing reads the value until the phone release in step 4, so it changes nothing on the day. Description: "Shows the money flow dashboard in the phone app. When off, the phone app shows the earlier dashboard at its next refresh. Web is not affected."
- [ ] **Step 4: Regenerate:** `backend/scripts/generate-openapi-spec.sh`, then `npm run generate:types` in all three clients. Expected: additions only in `git diff backend/openapi/openapi.json`.
- [ ] **Step 5: Check the installed phone app.** Run the `mobile/` code as it is on the newest store tag against this server in a simulator, with a seeded account. Expected: dashboard, Reports and Insights look the same as before.
- [ ] **Step 6: Full check:** `./mvnw -o verify`, then type-check, lint and test in each client. All pass. Run `scripts/check-migration-order.py`.
- [ ] **Step 7: Commit:** `feat(shared): a switch for the money flow dashboard, and the new api types`, then open the pull request.

---

# Pull request 2: Reports wording and new homes

Branch `feature/reports-money-flow`.

### Task 7: The same result in Advanced Reports and the health score text

**Files:**
- Modify: `service/AdvancedReportService.java:568`, `service/DashboardService.java:775`
- Test: `service/AdvancedReportServiceTest.java`, `service/DashboardServiceTest.java`

| Result | Advanced Reports title | Health score line |
|---|---|---|
| `KEPT` | You kept 10% of your income | Your savings rate was 10.0%. |
| `EVEN` | You spent everything that came in | Your savings rate was 0.0%. |
| `OVERSPENT` | You spent more than your income | as today |
| `KEPT_AT_LEAST` | You kept at least 10% of the money counted as income | Your savings rate was at least 10.0% on the money counted so far. |
| `OVERSPENT_AT_LEAST` | You spent more than came in | You spent more than came in, even counting the money you haven't named. |
| `UNSETTLED` | no card | Some money isn't counted yet, so your savings rate isn't settled. |
| the rest | no card, as today | the existing "No income was counted" sentence |

A percentage withheld today, because uncounted money is larger than income, stays withheld: no card, and the health
score keeps its present sentence. "At least 10%" is safe to say, because naming the money can only raise the rate.

- [ ] **Step 1: Write one failing test per row,** plus one that the health score number is unchanged in every case.
- [ ] **Step 2: Run** both test classes. Expected: FAIL.
- [ ] **Step 3: Implement** with `MoneyFlowMath.result` on the period's totals. Advanced Reports periods can cover several months, so the same-sender check runs over the whole period's rows. Move that check out of `MoneyFlowBuilder` as `static boolean answerCouldMoveCounted(Collection<Transaction> rows, FlowTotals.Context flow, PayeeJoins joins)`.
- [ ] **Step 4: Run again.** Expected: PASS. Commit: `fix(backend): advanced reports and the health score stop claiming more than they know`

### Task 8: Web wording library and Reports hero

**Files:**
- Create: `frontend/src/lib/moneyFlow.ts`, `frontend/src/lib/moneyFlow.test.ts`
- Modify: `frontend/src/pages/reportSections/ReportHero.tsx`, `CategoryBreakdown.tsx`, `TrendPanel.tsx`
- Test: `frontend/src/pages/Reports.test.tsx`

**Interfaces:**
- Produces, with the same names and behaviour on the phone in task 9:

```ts
headline(flow: MoneyFlow): string                       // one plain sentence, amounts in en-IN rupees
headlineParts(flow: MoneyFlow): { text: string; amount?: number }[]  // the same sentence, amounts separate for counting up
parts(flow: MoneyFlow, named: number): FlowPart[]       // { key, id, name, shown, givenBackShown, kind }
                                                        // kind: 'category' | 'rest' | 'invested' | 'leftOver' | 'kept' | 'over'
barTotal(flow: MoneyFlow): number | null                // income for the two kept results, else expenses; null for no bar
reachLine(reach: MonthReach): string                    // "3 tracked accounts · Statements through 30 Nov"
notes(flow: MoneyFlow): Note[]                          // { kind: 'uncounted' | 'missing' | 'unknown' | 'invested', text, action? }
trendLabel(point: ReportTrendPoint): string             // "₹10,000+ kept", "₹12,500 over", "not settled"
```

**Fixed wording for `notes` and `reachLine`:**

- uncounted: "₹80,000 more came in and isn't counted yet." (without "more" when income is 0), the main reason, action "Tell us what it is"
- missing: "HDFC Card's statements stop on 8 Dec. These figures may change." and "and 1 more" when several; action "Import it" or "Import them"
- unknown: "Cash Wallet has no statements, so we can't tell whether every payment is here."
- invested, when it is not a bar part: "₹40,000 went into investments. It isn't counted as spending." When more than kept: "₹40,000 went into investments, more than you kept, so part of it came from other money. It isn't counted as spending."
- reach, accounts stopping on different days: "Through 12 Dec, HDFC Card through 8 Dec"; with unchecked accounts add " · 1 can't be checked"

- [ ] **Step 1: Write the failing tests.** Read `backend/src/test/resources/money-flow-cases.json` with `readFileSync`, the way `importFailureMessages.test.ts` reads a neighbour. For every case: `headline(flow)` equals the file's, and for `named` of 3, 5 and 0 the spending parts sum to `shown.expense`, and for the two kept results all parts sum to `shown.income`. Add one test per fixed sentence above.
- [ ] **Step 2: Run:** `npx -y node@22 node_modules/.bin/vitest run src/lib/moneyFlow.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** "The rest" is the sum of `shown` for unnamed categories. Categories whose `shown` is 0 are left out. Kept is split into Invested and Left over only when `0 < invested < kept`.
- [ ] **Step 4: Use it in Reports.** With `report.moneyFlow`, the hero's sentence is `headline`, and the percentage ring and bar are drawn only for `KEPT` and `EVEN`. Without it (an older server) `savingsHeadline` stays. Category amounts use `shown`, matched by id and then by name; an investment row keeps its own amount. A trend month with uncounted money shows `trendLabel`.

```ts
it('says at least when money is not counted yet') // income 1,00,000, expense 90,000, uncounted 80,000:
  // "You kept at least ₹10,000 of the ₹1,00,000 counted as income." and no "10%" anywhere in the hero
it('shows a category the same as the dashboard does') // 14,820 in both, from a case where plain rounding gives 14,821
```

- [ ] **Step 5: Run** the whole web suite, lint and build. Expected: PASS. Commit: `fix(web): reports say at least when money isn't counted yet`

### Task 9: The same on the phone

**Files:**
- Create: `mobile/src/lib/moneyFlow.ts`, `mobile/src/lib/moneyFlow.test.ts`
- Modify: `mobile/src/components/reportSections/ReportHero.tsx:20`, `CategoryBreakdown.tsx`, `TrendPanel.tsx`
- Test: `mobile/src/screens/ReportsScreen.test.tsx`, `frontend/src/lib/moneyFlow.test.ts`

- [ ] **Step 1: Write the failing tests:** the same cases file and assertions as task 8, plus a web test that the code of the two `moneyFlow.ts` files is identical with comments removed (copy the method from `webAndMobileMapsAgree`).
- [ ] **Step 2: Run:** `npm test -- moneyFlow` in `mobile/`. Expected: FAIL.
- [ ] **Step 3: Implement** as task 8, then run the full phone suite, `npm run typecheck` and `npm run lint`. Expected: PASS.
- [ ] **Step 4: Commit:** `fix(mobile): reports say at least when money isn't counted yet`

### Task 10: New homes for date-range totals and confidence

**Files:**
- Create: `frontend/src/pages/reportSections/RangeTotals.tsx` and its test
- Modify: `frontend/src/pages/Reports.tsx`, `frontend/src/pages/Insights.tsx`, `mobile/src/screens/InsightsScreen.tsx`
- Test: `Insights.test.tsx`, `InsightsScreen.test.tsx`

**Interfaces:**
- Consumes: `dashboardApi.rangeSummary(rangeType, start?, end?)`, query key `['dashboard-range-summary', range, start, end]`; `categorizationConfidenceScore`, `…TransactionCount`, `…MinTransactions` from the summary.

- [ ] **Step 1: Write the failing tests:** Reports offers 3, 6, 12 and 24 months and custom dates, free, and shows the four totals with today's comparison notes; the rate shows "—" with its reason when money isn't counted; Insights on both apps shows the confidence score with "Based on 42 automatically categorized transactions in November 2026", and nothing when the score is null; moving between months does not change this card.
- [ ] **Step 2: Implement** by moving the code out of `Dashboard.tsx` (range controls and cards from line 530, confidence at line 1023) and `DashboardScreen.tsx:939`. Today's dashboards keep their copies until steps 3 and 4.
- [ ] **Step 3: Full check:** all suites, `python3 scripts/check-reporting-period-labels.py`, `python3 scripts/check-nav-tracking-coverage.py`. Expected: PASS.
- [ ] **Step 4: Look at** Reports and Insights on web at 375 and 1440 pixels, and on an iOS and an Android simulator, light and dark.
- [ ] **Step 5: Commit:** `feat(shared): date-range totals in reports, confidence in insights`, then open the pull request.

---

# Pull request 3: web dashboard

Branch `feature/web-money-flow-dashboard`. The prototype is the visual reference for every task here.

### Task 11: Choosing a month without ever showing the wrong figures

**Files:**
- Create: `frontend/src/pages/dashboard/useMoneyMonth.ts`, `MonthPicker.tsx`, and tests

**Interfaces:**
- Produces: `useMoneyMonth(): { months, month, setMonth, reportingMonth, flow, status, savedAt, firstLoad, transactions, retry }`, where `status` is `'loading' | 'ready' | 'failed' | 'stale'`

- [ ] **Step 1: Write the failing tests**

```ts
it('never shows the old figures under the new month')       // pick October while its answer is held: title October, no ₹ in the hero
it('swaps title and figures together for a loaded month')   // one render, no loading state
it('ignores an answer that arrives late')                   // pick Oct, then Sep; Oct answers last; September stays
it('makes at most two requests for a new month, none for a loaded one')
it('keeps data and offers Try again when a refresh fails')  // "Couldn't refresh. Showing figures from 10:42."
```

- [ ] **Step 2: Implement.** The reporting month uses `summary.moneyFlow`; other months use `['report', month]`. Transactions use `transactionsApi.search` with the month's first and last day, newest first, 6 rows. Never use `placeholderData` or `keepPreviousData`. `MonthPicker` is a button and a list: arrow keys move, Escape closes and returns focus.
- [ ] **Step 3: Run the tests.** Expected: PASS. Commit: `feat(web): pick a month on the dashboard`

### Task 12: The hero and its bar

**Files:**
- Create: `frontend/src/pages/dashboard/MoneyFlowHero.tsx`, `FlowBar.tsx`, and tests

**Interfaces:**
- Consumes: `headlineParts`, `parts`, `barTotal`, `notes`.
- Produces: `<MoneyFlowHero flow status firstLoad selectedKey onSelect onOpenCategory movers? />`

- [ ] **Step 1: Write the failing tests**

```ts
it.each(cases)('%s: parts drawn add up to the bar total')   // every shared case
it('names five categories from 760px up and three in a list below that')
it('splits kept into Invested and Left over only when both have room')
it('marks where income ends and paints the rest red when overspent')
it('draws no bar for NOTHING and INVESTED_ONLY')
it('reads "Groceries ₹14,820, 10% of what came in, after ₹380 back" when chosen')  // "of what you spent" when not kept
it('says "Not your bank balance." for Left over')
it('moves along the bar with arrow keys, Tab reaches See payments, Escape clears')
it('sends Uncategorized to Sort them only when something is waiting')
it('opens no list for The rest, Invested and Left over')
it('keeps ₹12,34,56,789 whole beside a 40-letter category name')
it('announces the finished sentence once, not the counting')
it('shows Why? only for the reporting month')               // movers exist only for that month
```

- [ ] **Step 2: Implement.** Bar parts are buttons named "Groceries, ₹14,820, 10% of what came in". Movement is CSS on `transform` and `flex-basis`: fill 800 ms, reshape 550 ms, lift 180 ms. Amounts count up over 600 ms on first load only, outside React rendering. With reduced motion everything appears finished. A part too narrow for its label joins "The rest". "How this is worked out" opens the design's table in plain words plus the addendum's two sentences in section 6.
- [ ] **Step 3: Run the tests.** Expected: PASS. Commit: `feat(web): the money flow hero`

### Task 13: Six months, the month's transactions, and opening a category

**Files:**
- Create: `frontend/src/pages/dashboard/SixMonths.tsx` and test
- Modify: `frontend/src/lib/ledgerUrlFilters.ts`, `frontend/src/pages/Ledger.tsx:399`

**Interfaces:**
- Consumes: `reportsApi.trend(newestMonth, 3 | 6 | 12)`.
- Produces: `ledgerLinkForCategoryId(id: string, month: string, lastDay: string)`, adding `categoryId`, `from` and `to`; `LedgerUrlFilters.categoryId`

- [ ] **Step 1: Write the failing tests:** all months share one rupee scale; each row uses `trendLabel`; incomplete months are marked in text, not only colour; picking a month changes the hero; the list makes one request. The ledger reads `categoryId`, refuses anything that is not a UUID, and keeps working with the old `category` name links. A category opened from the dashboard shows the line "Refunds are listed as their own rows. Duplicates and transfers aren't in the total." Back returns to the same scroll position with the same part chosen.
- [ ] **Step 2: Implement.** The chosen part and scroll position live in `history.state`, so they are gone in a new visit. The transactions
  section ends with a "See upcoming payments" link to Insights.
- [ ] **Step 3: Run the tests.** Expected: PASS. Commit: `feat(web): six months of money flow, and a category's payments`

### Task 14: Needs you, the one notice, and the today part

**Files:**
- Create: `NeedsYou.tsx`, `NoticeSlot.tsx`, `TodayPart.tsx`, `HealthLine.tsx` in `frontend/src/pages/dashboard/`; `frontend/src/lib/noticeQueue.ts`; tests for each

**Interfaces:**
- Consumes: `summary.actions`, `detectedDuplicates`, `statementRefreshApi.overview`.
- Produces:
  - `orderNotices(available: NoticeId[], seen: SeenLog): NoticeId[]`, `noteSeen(log: SeenLog, id: NoticeId, today: string): SeenLog`, `type NoticeId = 'gettingStarted' | 'quickSort' | 'activationQuestion' | 'limitedHistory'`
  - storage key `finora_dashboard_notices`, value kept per account in the same form as `finora_dashboard_quick_sort_hidden`

- [ ] **Step 1: Write the failing tests**

```ts
it('shows rows in the order the server sent, all of them')
it('says "2 card bills due, first on 18 Dec"')
it('opens duplicates in place, with Not a duplicate')
it('adds the old-statement refresh to the statement row')   // its own password and progress steps still work
it('says "4 need you" at the top and moves focus to the list')
it('shows one notice with "1 of 3" and Next')
it('moves a notice left unanswered on three separate days to the back')  // three dates, not three visits
it('does not hide one person\'s notice because of another\'s')           // two accounts, one browser
it('never changes the today part when the month changes')
it('names the budget month and today\'s date')
it('opens all five health factors, with Create goal')
```

- [ ] **Step 2: Implement.** The statement refresh offer has its own switch and answer, so the web adds it to the `STATEMENT` row rather than the server doing it. `TodayPart` holds net worth, accounts with `BankLogo`, budgets and goals. With an account and no transactions it still shows. "Today" beside the month
  jumps to it. The journey card and offers stay last on the page.
- [ ] **Step 3: Run the tests.** Expected: PASS. Commit: `feat(web): needs you, one notice at a time, and where you stand today`

### Task 15: Glass, the new page, and the whole-step check

**Files:**
- Create: `frontend/src/components/GlassPanel.tsx`, its test, and `frontend/src/lib/glassContrast.test.ts`
- Modify: `frontend/src/App.tsx:80` (`AppShell`), `frontend/src/components/TopBar.tsx`, `frontend/src/index.css`, `frontend/src/pages/Dashboard.tsx`, `frontend/src/pages/Privacy.tsx:450`
- Delete: `frontend/src/assets/dashboard/hero-*.webp` when nothing else uses them
- Test: `frontend/src/pages/Dashboard.test.tsx`

- [ ] **Step 1: Write the failing tests:** glass and the sticky bar only at `/app`, with every other route's classes unchanged; text contrast of at least 4.5:1 on panels, hero and top bar, computed from the design's colours; no greeting, quote or emoji; new account, first load failed, and one failed section, with the design's wording; income and expenses as plain figures when `moneyFlow` is missing.
- [ ] **Step 2: Go through `Dashboard.test.tsx`** (2,615 lines). Keep each test whose behaviour stays, move those for moved features to tasks 10 and 14, and delete only tests for removed things. List the deleted ones in the pull request.
- [ ] **Step 3: Implement.** Fills, blur and fallbacks come from the design's "Glass on web" table. The top bar is sticky from 1100 pixels, with `scroll-margin-top` on the sections it could cover. `Dashboard.tsx` keeps reading `reportingMonth` and `reportingMonthIsCurrent`, which `check-reporting-period-labels.py` requires.
- [ ] **Step 4: Change the Logo.dev line in Privacy** to "bank and merchant logos on the website and in the mobile app". It goes out here so it is live before any phone asks for a bank logo. If the Logo.dev account is on the free plan, add "Logos provided by Logo.dev" to the website footer in this step.
- [ ] **Step 5: Full check:** web suite, lint, build; both scripts from task 10. Expected: PASS.
- [ ] **Step 6: Look at it** against a local server with a seeded account: 375, 768, 1440 and 1800 pixels; light and dark; 200% text; reduced motion; reduced transparency; keyboard only; VoiceOver; Chrome, Safari and Firefox; slow, failed and offline requests. Layout shift under 0.1.
- [ ] **Step 7: Commit:** `feat(web): the money flow dashboard`, then open the pull request with screenshots. After it is live, check the production page with Sid's own account.

---

# Pull request 4: phone dashboard

Branch `feature/mobile-money-flow-dashboard`. Use the test server address, never the production one, in `mobile/.env.local`.

### Task 16: Bank logos

**Files:**
- Create: `mobile/src/components/BankLogo.tsx` and test
- Modify: `mobile/src/components/MerchantLogo.tsx` (share `logoDevUrl` and the 1.5 second limit)

- [ ] **Step 1: Write the failing tests:** asks by the bank's web address only; the bank's initials on its own colour when there is no address, an error, or 1.5 seconds pass; same size in every state; the bank's name is not in the request.
- [ ] **Step 2: Implement,** taking the address from `bank.websiteUrl` as web does. Run the tests. Expected: PASS.
- [ ] **Step 3: Before the store build,** confirm the new Privacy wording is live, and check the App Store and Play privacy answers against it. Commit: `feat(mobile): real bank logos`

### Task 17: The switch, with today's dashboard kept for one release

**Files:**
- Create: `mobile/src/lib/dashboardSwitch.ts`, `mobile/src/screens/ClassicDashboardScreen.tsx`
- Modify: `mobile/src/screens/DashboardScreen.tsx`, `mobile/src/context/AuthContext.tsx:227` (`clearLocalState`)
- Modify: `scripts/check-reporting-period-labels.py` (`DASHBOARD_SCREENS` gains the two new screens)
- Test: `dashboardSwitch.test.ts`; today's `DashboardScreen.test.tsx` becomes `ClassicDashboardScreen.test.tsx`

**Interfaces:**
- Produces: `useMoneyFlowDashboard(): 'new' | 'classic' | 'waiting'`

- [ ] **Step 1: Write the failing tests**

```ts
it('shows the classic dashboard when the server says off')
it('changes at the next refresh, without a restart')
it('uses the last value it saw when there is no answer')      // offline start
it('waits, showing grey shapes, when it has never had an answer')
it('treats a saved answer from the old app as no answer')     // moneyFlowEnabled undefined: no crash, no classic flash
it('forgets the last value on sign-out')
```

- [ ] **Step 2: Implement.** `git mv` today's screen so its history stays, and change only its name. The value is kept with `safeStorage`.
- [ ] **Step 3: Run the tests.** Expected: PASS, including all moved tests unchanged. Commit: `feat(mobile): choose the dashboard from a server switch`

### Task 18: The phone hero

**Files:**
- Create: `mobile/src/components/moneyFlow/MoneyFlowHero.tsx`, `FlowBar.tsx`, and tests
- Modify: `mobile/src/lib/heroTones.ts`, `heroTones.test.ts`

- [ ] **Step 1: Write the failing tests:** the task 12 list, with three named categories, three to a row under the bar, and "All categories" opening the full list. Add: first tap chooses, second tap opens the payments; `hapticSelectionIfChanged` on choosing; amounts whole at the largest text size and in crores; every target at least 44 by 44; every hero and bar colour measured over both backdrop images.
- [ ] **Step 2: Implement** with `GlassSurface` at `HERO_GLASS_ALPHA`, and Reanimated for all movement with no render per frame. Mock repeating animations in tests.
- [ ] **Step 3: Run the tests.** Expected: PASS. Commit: `feat(mobile): the money flow hero`

### Task 19: The phone page

**Files:**
- Create: `mobile/src/screens/MoneyFlowScreen.tsx`, `mobile/src/lib/useMoneyMonth.ts`, `mobile/src/lib/noticeQueue.ts`, and `MonthSheet.tsx`, `SixMonths.tsx`, `NeedsYou.tsx`, `NoticeSlot.tsx`, `TodayPart.tsx`, `HealthLine.tsx` in `components/moneyFlow/`; tests for each

- [ ] **Step 1: Write the failing tests:** the lists from tasks 11, 13 and 14, through this screen. Add: the page order in the design; the FYNORA row keeps the Plus badge and takes "need you" and search; the month picker is the app's bottom sheet; pull to refresh; a saved month shows offline with its time; a month never saved says "October isn't saved on this phone. Connect to see it." and shows no figures; nothing nests a pop-up inside another; the page is blocked from screenshots, as today.
- [ ] **Step 2: Implement.** Reuse `DashboardCard`, one per section. Transactions open the ledger with `categoryId` and the month's dates. Keep `useMarkInteractive`, `useScrollToTop`, `usePrefetchAdjacentScreens` and every `trackNavigation` call today's screen makes.
- [ ] **Step 3: Check the order of loading.** `['report', 'trend', …]` starts with `report`, so it is saved on the phone. Confirm the saved data's size on a 12-month account before and after, and note it in the pull request.
- [ ] **Step 4: Run the tests.** Expected: PASS. Commit: `feat(mobile): the money flow dashboard`

### Task 20: Real phones and release

**Files:**
- Modify: `mobile/.maestro/flows/dashboard.yaml`, the app version in `mobile/app.config.ts`
- Not modified: anything in `mobile/src/navigation/`, and the glass values in `mobile/src/theme/palette.ts`

- [ ] **Step 1: Check the bottom bar is untouched.** Run `git diff --stat origin/main -- mobile/src/navigation mobile/src/theme/palette.ts`. Expected: nothing.
- [ ] **Step 2: Update the Maestro flow** for a new account: "Import a statement to see where your money goes.", then Home's other fixed text, and run it.
- [ ] **Step 3: Full check:** suite, type-check, lint, and both scripts from task 10. Expected: PASS.
- [ ] **Step 4: Check on real phones,** an iPhone on iOS 26, an iPhone on an older iOS, and an Android phone, with a release build: the bottom bar's labels while the dark hero is behind them in light mode, in a month with uncounted money (measured 4.1:1 without the blur; if hard to read, change the page, not the bar); the iOS glass; VoiceOver and TalkBack; largest text; reduced motion and transparency; scrolling at 60 frames a second, with any slow panel moved to the plain `row` surface; offline; a cold start from saved data on Android. Screenshots are off on money screens, so this needs Sid to look.
- [ ] **Step 5: Test the undo:** on the test server, turn `DASHBOARD_MONEY_FLOW` off and refresh. Expected: today's dashboard. Turn it on and refresh. Expected: the new one.
- [ ] **Step 6: Commit:** `test(mobile): the dashboard's test flow for the money flow page`, open the pull request, and after merging make the store builds.

---

## After the release

- Delete `ClassicDashboardScreen.tsx`, `lib/dashboardSwitch.ts`, parts only it used, and the switch's row (by a new migration), in the release after.
- Moving other web pages onto glass is separate work, and not planned here.

## What needs Sid

1. Approve this plan, including the rounding correction at the top.
2. Say which Logo.dev plan the account is on, before task 15.
3. Look at the app on real phones in task 20.
4. Approve each pull request. `main` needs one approving review.

## Not estimated or not known yet

- How long each step takes.
- How often real customers' months will read "isn't settled yet" because of the same-sender rule. It can be counted after step 1 without reading anyone's transactions, if wanted.
- How the glass and the bar perform on real phones. Task 20 measures it.
