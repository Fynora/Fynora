# Transactions page redesign (web) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. This repository's CLAUDE.md does not allow handing implementation review to sub-agents, so superpowers:subagent-driven-development is not used here. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the web Transactions page with the approved design, with totals that match the Dashboard and Reports.

**Architecture:** The server gains a totals endpoint built on the same rows as the list and the same rules as Reports, plus search, undo and stale-edit support. The web page then reads all its state from the address and is split into small parts. Built-in category colours change last, after a phone build knows them.

**Tech Stack:** Java 25 and Spring Boot, PostgreSQL with Flyway, React 19, TanStack Query, Tailwind, Vitest, Expo (icon list only).

**Spec:** `docs/superpowers/specs/2026-12-27-transactions-web-redesign-design.md`. Section numbers below (§) refer to it. Look and wording: mock-up version 7, https://claude.ai/artifact/8nMUMhAM2W8kVknUexD9Jd

## Global Constraints

- Money out is red and money in is green. Lists show whole rupees. Details show paise.
- No figure is worked out outside `ReportRows`, `RefundNetting` and `FlowTotals`. `ReportRowsGuardTest` and `IncomeSingleEntryPointTest` must pass unchanged.
- Phone apps already installed send and receive what they do today. Every new request field is optional and every new response field is an addition.
- No colour, blur or shadow is defined for this page alone. Use `.glass-panel`, `.glass-menu`, `.glass-bar` and `.flow-hero`.
- Text is at least 4.5 to 1 on its background, icons and bars at least 3 to 1. Buttons are at least 44 px tall on touch screens.
- Search words, names and amounts are never sent to analytics or logs.
- Tests and comments use made-up values only.
- Commit messages carry no AI attribution of any kind.
- Merging needs the owner's own yes, for each pull request.
- Run web and phone checks on Node 22 (`npx node@22`), as CI does.

## Review Focus

1. **A refund for a purchase in another month, or hidden by the filter:** the purchase's month drops, the refund's month does not change. Pinned in Task 2.
2. **"Money out" pressed on a month with an unlinked refund:** Spending must not jump up because the refund row is filtered out of the list. Pinned in Task 2.
3. **Undo when the rule that chose the old category has been deleted:** it must work, not fail with a server error. Pinned in Task 4.
4. **Typing fast in the search box, then pressing Back once:** returns to the page before the search, not to one letter less. Pinned in Task 9.
5. **A payment edited or deleted while forty or more rows are loaded:** the list keeps its length and place, with no repeated or missing row. Pinned in Task 11.

## Pull requests

| PR | Branch | Tasks | Needs first |
|---|---|---|---|
| A | `feature/transactions-totals` | 1 to 3 | nothing |
| B | `feature/transactions-undo` | 4, 5 | A merged |
| C | `feature/category-palette` | 6, 7 | nothing |
| D | `feature/transactions-page` | 8 to 15 | A, B, C merged and the server deployed |
| E | `feature/category-colours` | 16 | C in a phone build live on both stores |

Each branch starts from a fresh `origin/main` in its own worktree. Before each push: `gh repo view --json visibility`. If it says `PRIVATE`, follow the `full-ci` steps in CLAUDE.md.

Checks at the end of every PR, all from the worktree:

```bash
cd backend && ./mvnw -q verify
cd frontend && npx tsc -b && npm run lint && npm test && npm run build
cd mobile && npm run typecheck && npm run lint && npm test
```

Run only the lines for the modules the PR touched. After any server request or response changes, run `backend/scripts/generate-openapi-spec.sh`, then `npm run generate:types` in `frontend`, `mobile` and `admin-portal`, and commit the results.

## File map

New on the server, in `backend/src/main/java/com/finora/transactions/`: `TransactionSummaryDto.java` (totals response), `TransactionSummaryService.java` (filter to totals), `CategoryUndoStore.java` (last "only this one" choice), `CategoryUndoRetentionSweep.java` (daily cleanup).

New on the web, in `frontend/src/`:

| File | Job |
|---|---|
| `lib/ledgerAddress.ts` | Address to view, and view to address. Pure functions. |
| `lib/summaryBars.ts` | Totals to bars. Pure functions. |
| `lib/categoryIcons.ts` (grown) | Icon, colour and tile lookups |
| `lib/suggestCategoryLook.ts` | Name to icon and colour |
| `components/transactions/useLedgerAddress.ts` | The hook over `ledgerAddress` |
| `components/transactions/SummaryCard.tsx` | Dark card: figures, bars, categories, back |
| `components/transactions/PeriodPicker.tsx` | Date button and month arrows |
| `components/transactions/StatementReach.tsx` | "Statements go up to…" |
| `components/transactions/FilterBar.tsx` | Filters, chips, Quick sort button |
| `components/transactions/TransactionList.tsx`, `TransactionRow.tsx` | Days and rows |
| `components/transactions/CategoryMenu.tsx`, `CategoryTile.tsx` | Row category change |
| `components/transactions/TransactionPanel.tsx` | Payment details |
| `components/transactions/EditTransactionModal.tsx`, `MarkTransferModal.tsx`, `BankCorrectionModal.tsx` | Moved from `Ledger.tsx` |

`frontend/src/pages/Ledger.tsx` keeps its name and route and only puts these together.

---

# PR A. Server totals and search

### Task 1: Review filter, bank reference and amount search

**Files:**
- Modify: `backend/src/main/java/com/finora/repository/TransactionRepository.java` (`searchFromPlace` and its `search` overloads)
- Modify: `backend/src/main/java/com/finora/transactions/TransactionDto.java` (`FilterRequest`), `TransactionService.java` (`search`), `TransactionController.java`
- Test: `backend/src/test/java/com/finora/transactions/TransactionSearchEndpointIT.java`

**Interfaces:**
- Produces: `FilterRequest(..., UUID personOf, Boolean needsReview)`, with the current 17-value constructor kept and passing `null`.
- Produces: `TransactionService.matching(UUID userId, FilterRequest f, Pageable pageable): Page<Transaction>`, the one place filters become a query. `search` calls it. It runs `searchFromPlace` for both the plain and the "after" case.
- Produces: `record KeywordAmount(BigDecimal from, BigDecimal to)` with `static Optional<KeywordAmount> KeywordAmount.of(String keyword)`, package-private in `com.finora.transactions`.
- Request parameter: `needsReview` (true or absent).

- [ ] **Step 1: Write failing tests.** `KeywordAmountTest`:

```java
assertThat(KeywordAmount.of("450")).contains(new KeywordAmount(new BigDecimal("450.00"), new BigDecimal("450.99")));
assertThat(KeywordAmount.of("₹1,250")).contains(new KeywordAmount(new BigDecimal("1250.00"), new BigDecimal("1250.99")));
assertThat(KeywordAmount.of("450.50")).contains(new KeywordAmount(new BigDecimal("450.50"), new BigDecimal("450.50")));
assertThat(KeywordAmount.of("450.5")).contains(new KeywordAmount(new BigDecimal("450.50"), new BigDecimal("450.50")));
for (String none : new String[]{null, "", "swiggy", "24x7", "-450", "1e9", "450.505", "999999999999999999"})
    assertThat(KeywordAmount.of(none)).as(String.valueOf(none)).isEmpty();
```

In `TransactionSearchEndpointIT`, seed one row with `referenceNumber = "SAMPLE00042"`, amount 450.50 and `needsCategoryReview = true`:

```java
assertThat(count(user, "?keyword=sample00042")).isEqualTo(1);
assertThat(count(user, "?keyword=450")).isEqualTo(1);
assertThat(count(user, "?keyword=450.50")).isEqualTo(1);
assertThat(count(user, "?keyword=450.51")).isZero();
assertThat(count(user, "?needsReview=true")).isEqualTo(1);
assertThat(count(user, "")).isEqualTo(4);
assertThat(count(otherUser, "?keyword=sample00042")).isZero();
```

- [ ] **Step 2: Run and see them fail.** `./mvnw -q -Dtest=KeywordAmountTest test`, then `./mvnw -q -Dit.test=TransactionSearchEndpointIT -DfailIfNoSpecifiedTests=false verify`.
- [ ] **Step 3: Implement.** In the query add `AND (:needsReview = false OR t.needsCategoryReview = true)`; inside the keyword group add the `referenceNumber` LIKE with the same `CAST` and `ESCAPE` as `description`, and `(:keywordAmount = 1 AND t.amount BETWEEN :keywordAmountFrom AND :keywordAmountTo)`. When there is no amount bind 0 and `BigDecimal.ZERO`, never null (see the repository's note on untyped nulls). A keyword amount above `MAX_TRANSACTION_AMOUNT` counts as not an amount.
- [ ] **Step 4: Run both again, then `TransactionRepositoryIT`, `TransactionSearchDateFilterIT`, `TransactionSearchPagingStabilityIT`, `PersonPaymentsIT` and `TransactionServiceTest`.** Expected: all pass.
- [ ] **Step 5: Commit.** `feat(transactions): search by bank reference and amount, and filter by payments to check`

### Task 2: Totals

**Files:**
- Create: `TransactionSummaryDto.java`, `TransactionSummaryService.java`
- Modify: `backend/src/main/java/com/finora/service/ReportService.java`, `TransactionController.java`
- Test: create `backend/src/test/java/com/finora/transactions/TransactionSummaryIT.java`

**Interfaces:**
- Consumes: `TransactionService.matching`.
- Produces: `GET /api/v1/transactions/summary`, with the list's filters (without page, size, sort and after) and `by` = `month` or `day` (default `month`).

```java
public record TransactionSummaryDto(int count, BigDecimal spending, BigDecimal received,
        List<CategoryTotal> categories, List<Bucket> buckets, NotCounted notCounted, BigDecimal friendBills) {
    /** categoryId null: payments with no category. */
    public record CategoryTotal(UUID categoryId, BigDecimal spending, int count) {}
    /** period: yyyy-MM or yyyy-MM-dd, oldest first, only periods with something in them. */
    public record Bucket(String period, BigDecimal spending, BigDecimal received, int count, List<CategoryTotal> categories) {}
    /** count: listed payments in no figure. waiting: money in not placed yet. */
    public record NotCounted(int count, BigDecimal waiting, int waitingCount) {}
}
```

- Produces: `ReportService.summaryOf(UUID userId, List<Transaction> rows, Transaction.Type listed, ReportRows.Window window, UUID ledgerCategoryId, Function<LocalDate, String> periodOf): TransactionSummaryDto`.

Rules the builder cannot guess:

1. Rows are read with `type` removed from the filter. Spending and received come from all of them. `count`, and every category's and bucket's count, include only rows of the listed type. So "Money out" does not lose the refunds that lower Spending.
2. `reportable` runs once over all rows, then rows are grouped by period and each period goes through `withUnlinkedOffsets` and `totalsOf` by itself, as `spendByMonth` does. The overall figures come from one pass over all rows.
3. Refund legs come from `readerFor(userId)`, never from the filtered rows.
4. Category amounts are `RefundNetting.spendByCategoryId` over `excludingInvestmentTransfers`, so they add up to Spending.
5. `window` is `Window.of(from, to)` when the only filters are dates, category and type, and `Window.NONE` otherwise. `from` and `to` may be null. Rows made by the ledger are kept only when their category is the filtered one, or when there is no category filter. They never add to any `count`. `friendBills` is their sum.
6. `notCounted.count` is listed rows missing from the rows used for totals. `waiting` is `FlowTotals.unresolvedInflow`.

- [ ] **Step 1: Write failing tests in `TransactionSummaryIT`.** Follow `TransactionSearchEndpointIT` for seeding and sign-in. One test each:

| Test | Data (made up) | Assertion |
|---|---|---|
| `matchesReportsAndTheDashboardForAMonth` | purchases, a linked partial refund, an unlinked refund, a shared bill, a loan, a friend's bill, a transfer, an investment, a duplicate, a future row | `spending` equals `reportService.forRange(...).expense()` and `received` equals `.income()`, for October alone and for all dates (`forRange` given the first and last seeded day); October also equals `dashboardService.summarize(...)`'s month when it is the reporting month |
| `aRefundLowersThePurchasesMonth_notItsOwn` | ₹1,000 on 30 Sep, ₹400 back on 3 Oct, linked | September bucket 600, October bucket spending 0 and received 0 |
| `aRefundOutsideTheFilterStillCounts` | same, `dateTo=2026-09-30` | spending 600 |
| `moneyOutKeepsSpendingWhereItWas` | ₹500 purchase and an unlinked ₹200 refund, same category | spending 300 with and without `type=EXPENSE`; count 1 with it and 2 without |
| `moneyInWaitingIsNamed_notReceived` | a ₹4,000 credit from a person, unanswered | received 0, `notCounted.waiting` 4000, `waitingCount` 1 |
| `friendBillsJoinOnlyDatesAndCategory` | ₹300 friend-paid part in Dining | `friendBills` 300 for the month and for Dining; 0 for another category, for `keyword`, for `accountId` |
| `sameRowsAsTheList` | the first test's data | for each of 12 filter combinations (each filter alone, and three pairs), `count` equals the list's `totalElements` |
| `byDayGivesDays` | two days | `period` values `2026-10-02`, `2026-10-05` |
| `deletedAccountsAreLeftOut` | a row on a deleted account | absent from every figure |
| `nothingMatches` | none | zeros and empty lists, status 200 |
| `anotherPersonsRowsNeverAppear` | `payeeOf` and `personOf` naming another user's row | count 0 |
| `badByIsRefused` | `by=week` | 400 |

- [ ] **Step 2: Run and see them fail** with 404. `./mvnw -q -Dit.test=TransactionSummaryIT -DfailIfNoSpecifiedTests=false verify`
- [ ] **Step 3: Implement** the service, `summaryOf` and the endpoint. `TransactionSummaryService.summary(UUID userId, FilterRequest f, String by)` is `@Transactional(readOnly = true)` and calls `matching(..., Pageable.unpaged())`.
- [ ] **Step 4: Run it again, then `ReportRowsGuardTest`, `IncomeSingleEntryPointTest` and every `Report*` and `Dashboard*` test.** Expected: all pass, guards unchanged.
- [ ] **Step 5: Regenerate the API description and types.** Expected: only additions in the diff.
- [ ] **Step 6: Commit.** `feat(transactions): totals for a filtered list, by the rules Reports use`

### Task 3: Measure totals at 20,000 payments

**Files:**
- Create, not committed: a timing test in the scratchpad copied into `backend/src/test/java/com/finora/transactions/` for the run, then removed.

- [ ] **Step 1:** Seed 20,000 payments over 36 months for one user, with 3% refunds. Call the endpoint ten times for all dates by month, one month by day, and all dates with a keyword. Record the median and the slowest.
- [ ] **Step 2:** If the median for all dates is one second or less, write the three figures in the pull request and go on. If not, stop: find where the time goes, move the slow part into the query, and run Task 2's tests again before going on.
- [ ] **Step 3:** Run the end-of-PR checks for `backend`, `frontend`, `mobile` and open PR A.

---

# PR B. Undo and stale edits

### Task 4: Undo for "Only this one"

**Files:**
- Create: `backend/src/main/resources/db/migration/V<next>__category_undo.sql`, `CategoryUndoStore.java`, `CategoryUndoRetentionSweep.java`
- Modify: `TransactionService.java` (`applyChosenCategory`, new `undoCategory`), `TransactionController.java`, `exception/ErrorCode.java`, `service/AccountPurgeLooseTables.java`
- Test: create `CategoryUndoIT.java`; modify `AccountPurgeSweepServiceIT.java`

**Interfaces:**
- Produces: `POST /api/v1/transactions/{id}/category/undo`, returning the `TransactionDto`.
- Produces: `CategoryUndoStore.remember(UUID userId, UUID txnId, Transaction.CategoryChoice before, UUID changedTo)`, `forget(UUID txnId)`, `find(UUID userId, UUID txnId): Optional<Kept>` where `record Kept(Transaction.CategoryChoice before, UUID changedTo)`. `find` answers only for rows under ten minutes old, by the database's clock.
- Produces: `ErrorCode.TXN_UNDO_GONE("TXN_036", CONFLICT, "This change can't be undone any more.")`. Check that 036 is still free.

Table `transaction_category_undo`: `txn_id UUID PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE`, `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`, `category_id UUID`, `manually_set BOOLEAN NOT NULL`, `needs_review BOOLEAN NOT NULL`, `decision_source VARCHAR(30) NOT NULL` (as V292 keeps it), `decision_rule_id UUID`, `decision_confidence INTEGER`, `changed_to UUID NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`. No foreign key on the category or rule columns: either may be deleted within the ten minutes.

- [ ] **Step 1: Fetch `origin/main` and list the migrations.** Take the next free number.
- [ ] **Step 2: Write failing tests in `CategoryUndoIT`:**
  - `undoPutsBackExactlyWhatWasThere`: a row filed by a rule at confidence 80, needing review. PATCH with `ONLY_THIS`, then undo. `CategoryChoice.of(row)` equals the one read before.
  - `confirmingTheSameCategoryCanBeUndoneToo`: the review flag comes back.
  - `undoWorksWhenTheRuleWasDeletedSince`: 200, the category is back, `decisionRuleId` is null.
  - `undoIsRefusedWhenTheOldCategoryWasDeleted`, `...AfterAnotherChange`, `...AfterTenMinutes` (set `created_at` back with SQL), `...ASecondTime`: 409, `TXN_036`, and the row is unchanged.
  - `choosingAllLeavesNothingToUndo`: `SIMILAR`, and a request with no `applyTo`, both give 409.
  - `anotherPersonsPayment`: 404, the same as for any payment that is not theirs.
  - `theSweepRemovesOldRowsOnly`: one row 11 minutes old goes, one row a minute old stays.
- [ ] **Step 3: Run and see them fail.**
- [ ] **Step 4: Implement.** `applyChosenCategory` reads `CategoryChoice.of(t)` before `markChosen`. `ONLY_THIS` calls `remember`, which replaces any earlier row for that payment. Every other scope calls `forget`. `undoCategory` uses `restoreCategoryChoice`, passing `before.withoutRule()` when the rule no longer exists, then `forget`. When it returns false, throw `TXN_UNDO_GONE`. The sweep runs at `0 25 3 * * *`, following `StatementSendCodeRetentionSweep`. `AccountPurgeLooseTables` deletes by `user_id`.
- [ ] **Step 5: Run it again, with `AccountDeletionTableCoverageIT`, `AccountPurgeSweepServiceIT`, `UserForeignKeyDeleteRuleIT`, `ApplyCategoryToSimilarIT`, `QuickSortIT`.** Expected: all pass.
- [ ] **Step 6: Commit.** `feat(transactions): undo a category change made to one payment`

### Task 5: Refuse a save over a newer change

**Files:**
- Modify: `TransactionDto.java`, `TransactionService.update`, `ErrorCode.java`
- Test: `TransactionServiceTest.java`, `TransactionUserEditedFieldsIT.java`

**Interfaces:**
- Produces: `TransactionDto.version` (long, last field) and `UpdateRequest.version` (`Long`, last, optional; the current nine-value constructor stays and passes `null`).
- Produces: `ErrorCode.TXN_CHANGED_SINCE_OPENED("TXN_037", CONFLICT, "This payment changed since you opened it.")`.

- [ ] **Step 1: Write failing tests.** `anOldVersionIsRefusedAndNothingChanges`: read, change the category, then PUT the amount with the first version. 409, `TXN_037`, and the amount and account balance are unchanged. `noVersionSavesAsBefore`: 200. `theCurrentVersionSaves`: 200, and the answer's version is higher. `theVersionInAnAnswerCanBeUsedStraightAway`: PUT twice in a row using each answer's version, both 200.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** Compare before anything is changed. The last test is there because `update` saves and then reconciles, which can raise the version again: flush, and build the answer from the row as it stands at the end. Carry `version` through every `with…` copy in `TransactionDto`.
- [ ] **Step 4: Run again, regenerate types, run the end-of-PR checks, commit, open PR B.** `feat(transactions): refuse an edit made from an out-of-date copy`

---

# PR C. More icons and colours

### Task 6: One palette in three places

**Files:**
- Modify: `backend/src/main/java/com/finora/util/CategoryPalette.java`, `frontend/src/lib/categoryIcons.ts`, `mobile/src/lib/categoryIcons.ts`
- Test: `CategoryPaletteTest.java`; create `frontend/src/lib/categoryIcons.test.ts`, `mobile/src/lib/categoryIcons.test.ts`

**Interfaces:**
- Produces: `CategoryPalette.ICONS` with today's 26 first, in today's order, then the appendix's new ones in the appendix's order. `COLORS` with today's 9 first, then `olive`, `forest`, `sky`, `navy`, `indigo`, `magenta`, `rose`, `brown`, `slate`, with the appendix's values. Existing labels do not change. New labels are the icon's plain name ("Coffee", "Ice cream").
- Produces, web: `iconFor(token: string)` and `colorHexFor(token: string)`, falling back to `tag` and `gray`. Every current direct lookup that has its own fallback moves to these.
- Produces, web: `ICON_GROUPS: { name: string; icons: string[] }[]`, the appendix table.

Phone glyphs for the new icons. Ionicons has no exact match for some, so the nearest is used. All names below are in the installed list and take the `-outline` ending:

`coffee` cafe, `cookie` fast-food, `pizza` pizza, `sandwich` fast-food, `soup` restaurant, `ice-cream-cone` ice-cream, `cake-slice` ice-cream, `wine` wine, `apple` nutrition, `milk` pint, `shopping-basket` basket, `droplets` water, `flame` flame, `wifi` wifi, `smartphone` phone-portrait, `tv` tv, `washing-machine` shirt, `wrench` build, `spray-can` brush, `key` key, `lightbulb` bulb, `car-front` car-sport, `bike` bicycle, `bus` bus, `train-front` train, `fuel` speedometer, `square-parking` trail-sign, `hotel` bed, `luggage` briefcase, `tree-palm` sunny, `map-pin` location, `shirt` shirt, `footprints` footsteps, `watch` watch, `gem` diamond, `glasses` glasses, `laptop` laptop, `headphones` headset, `sparkles` sparkles, `pill` medkit, `stethoscope` medical, `dumbbell` barbell, `baby` happy, `heart-handshake` heart, `dog` paw, `cat` paw, `flower-2` flower, `clapperboard` videocam, `gamepad-2` game-controller, `music` musical-notes, `ticket` ticket, `volleyball` football, `trophy` trophy, `camera` camera, `party-popper` balloon, `book-open` book, `pencil` pencil, `coins` server, `piggy-bank` wallet, `sprout` leaf, `credit-card` card, `building-2` storefront, `hand-heart` hand-right, `undo-2` arrow-undo, `arrow-left-right` swap-horizontal, `star` star, `globe` globe.

- [ ] **Step 1: Write failing tests.** Server: `bothAppsKnowEveryIconAndColour` reads the two `categoryIcons.ts` files and asserts that the key sets equal `ICONS.keySet()` and `COLORS.keySet()`, and that hex values match. Also assert `ICONS` has 93 entries and `COLORS` 18. (86 in the appendix plus the 7 kept from today.) Web and phone: each reads `CategoryPalette.java` and asserts the same, so a change on either side fails in its own CI job. Each also asserts that an unknown token gives the tag and grey.
- [ ] **Step 2: Run and see them fail.** Then implement and run again. Count the `ICONS` entries with the test, not by eye.
- [ ] **Step 3: Commit.** `feat(categories): more icons and colours on the server, web and phone`

### Task 7: New category box

**Files:**
- Modify: `frontend/src/components/CategoryCreateEditPanel.tsx` and its test
- Create: `frontend/src/lib/suggestCategoryLook.ts` and its test, `frontend/src/components/transactions/CategoryTile.tsx`

**Interfaces:**
- Consumes: `iconFor`, `colorHexFor`, `ICON_GROUPS`.
- Produces: `suggestCategoryLook(name: string): { icon: string; color: string }`.
- Produces: `<CategoryTile icon color size={28|32|40} />`, the pale tile with the coloured icon, decorative (`aria-hidden`).
- `CategoryCreateEditPanel` keeps its current props.

- [ ] **Step 1: Write failing tests.**

```ts
expect(suggestCategoryLook('Cat food').icon).toBe('cat');
expect(suggestCategoryLook('Education').icon).toBe('graduation-cap'); // not 'cat'
expect(suggestCategoryLook('petrol').icon).toBe('fuel');
expect(suggestCategoryLook('Zzyzx')).toEqual({ icon: 'tag', color: 'gray' });
expect(suggestCategoryLook('')).toEqual({ icon: 'tag', color: 'gray' });
```

Panel: the preview shows the typed name; the suggestion follows typing; after the person picks an icon, typing no longer changes it, and the same for colour; edit mode never suggests; a name that exists shows "You already have Coffee" and a "Use Coffee" button that calls `onSaved` with the existing category; saving is off while the name is blank; the existing tests for the failed icon list and Fynora's reason still pass.

- [ ] **Step 2: Run and see them fail, implement, run again.** Matching is on whole words, first match in name order, with the word lists in the mock-up's icon table. In edit mode for a name that differs only by capitals from itself, no "already have" message.
- [ ] **Step 3: Look at it** in the budget screen and in a category picker, light and dark, 1440 and 390 wide.
- [ ] **Step 4: Run the end-of-PR checks, commit, open PR C.** `feat(web): new category box with preview and suggested icon`

---

# PR D. The page

Tasks 8 to 14 build parts with their own tests while the old page stays in place. Task 15 switches over. The pull request is opened after Task 15.

### Task 8: Client calls

**Files:** Modify `frontend/src/api/endpoints.ts` and its test.

**Interfaces, all on `transactionsApi`:**
- `summary(filters: SummaryFilters, by: 'month' | 'day'): Promise<TransactionSummary>`, where `SummaryFilters = Omit<TransactionFilters, 'page' | 'size' | 'sortField' | 'sortDir' | 'after'>`
- `undoCategory(id: string): Promise<Transaction>`
- `source(id: string): Promise<TransactionSource>`
- `TransactionFilters.needsReview?: true`, `UpdateTransactionPayload.version?: number`, `Transaction.version?: number`

- [ ] Write a test per call asserting method, path and parameters. See it fail, implement, pass, commit. `feat(web): client calls for totals, undo and source`

### Task 9: The address

**Files:** Create `lib/ledgerAddress.ts`, its test, `components/transactions/useLedgerAddress.ts`, its test. Modify `components/TopBar.tsx` and its test.

**Interfaces:**
- Consumes: `parseLedgerUrlFilters`, `categoryIdByName`.
- Produces:

```ts
export type Period = { kind: 'all' } | { kind: 'month'; month: string }
  | { kind: 'day'; day: string } | { kind: 'range'; from?: string; to?: string };
export interface LedgerView {
  period: Period; q?: string; categoryId?: string; categoryName?: string; accountId?: string;
  type?: 'EXPENSE' | 'INCOME'; status?: string; international?: boolean; needsReview?: true;
  amountMin?: number; amountMax?: number; payeeOf?: string; personOf?: string; sortOpen: boolean;
}
export function readView(params: URLSearchParams): LedgerView;
export function writeView(view: LedgerView): URLSearchParams;
export function up(period: Period): { to: Period; label: string } | null;
export function datesOf(period: Period): { dateFrom?: string; dateTo?: string };
export function barsDates(period: Period): { dateFrom?: string; dateTo?: string; by: 'month' | 'day' };
// hook
export function useLedgerAddress(): { view: LedgerView; filters: SummaryFilters | null;
  setPeriod(p: Period): void; setFilter(patch: Partial<LedgerView>): void; setSearch(q: string): void; clearFilters(): void };
```

`filters` is null while a category name waits for the categories to load.

- [ ] **Step 1: Write failing tests for the pure functions.** `readView(writeView(v))` equals `v` for one view of each period and for every filter. `from=2026-10-01&to=2026-10-31` is a month; the same day twice is a day; February 2028 to the 29th is a month and to the 28th is a range; one end only is a range; a backwards range is dropped. `up` gives `{ month 2026-10, 'October 2026' }` for a day, `{ all, 'All dates' }` for a month or range, null for all. `barsDates` gives the whole month by day for a day; by day for a range of 31 days and by month for 32. Unknown `status` or `type`, a negative or non-number `min`, and a malformed `account` are ignored.
- [ ] **Step 2: Write failing tests for the hook**, in a `MemoryRouter`:
  - `setPeriod` adds a history entry. `setFilter` and `setSearch` replace it.
  - From October, typing "s", "sw", "swi", then Back once: the page before October.
  - A search from October takes the dates out and keeps them in `location.state.beforeSearch`. An empty search puts them back. A link with `q` and dates keeps both.
  - Leaving a payee or person removes it from the address. `clearFilters` keeps the dates.
  - A category name that matches none gives `filters` without a category. When the categories fail to load, the same.
- [ ] **Step 3: Write failing tests for the top bar.** On `/app/transactions` its box shows `q`, filters 300 ms after the last key with no Enter, clears at once when emptied, and its hint is "Name, amount or bank reference". On other pages it is as today, and typing never moves the person. "Ask Fyn" still shows. Search words reach no tracking call.
- [ ] **Step 4: Implement, run, commit.** `feat(web): the Transactions page reads its state from the address`

### Task 10: Summary card and dates

**Files:** Create `lib/summaryBars.ts`, its test, `SummaryCard.tsx`, `PeriodPicker.tsx`, `StatementReach.tsx` and their tests. Modify `index.css` and `lib/glassContrast.test.ts`.

**Interfaces:**
- Consumes: `TransactionSummary`, `Period`, `up`.
- Produces:

```ts
export interface Bar { period: string; label: string; spending: number; received: number;
  parts: { categoryId: string | null; share: number }[]; height: number; cut: boolean }
export function barsOf(summary: TransactionSummary, by: 'month' | 'day', range: { dateFrom?: string; dateTo?: string }): { bars: Bar[]; more: boolean };
export function topCategories(summary: TransactionSummary): { top: CategoryTotal[]; rest: CategoryTotal[] };
export function onDark(hex: string): string; // mix 62% colour, 38% white
```

- `SummaryCard` props: `{ view, figures, bars, categories, onPeriod, onCategory, onClearFilters, failed, onRetry }`.

- [ ] **Step 1: Write failing tests for `summaryBars`.** All dates: the newest 12 months, empty months included, `more` true at 13. A month by day: every day of the month, empty ones at height 0. A range: only its days. The top four are taken over the whole period shown, so a colour means the same thing in every bar. Categories at zero are left out. Cutting: a bar more than twice the next tallest is `cut` and drawn at full height with the rest scaled to the second tallest; exactly twice is not cut; one bar alone is never cut; all zero gives no division error.
- [ ] **Step 2: Write failing tests for the card.**
  - Shows ₹ figures by the page's rounding, and "Bars show the newest 12 months." only when `more`.
  - Back button: absent on all dates; "Back to October 2026" as its spoken name on a day; first in the card.
  - Focus moves to Back after opening a month, and returns to that month's bar after going back.
  - Arrow keys move along the bars, Enter opens, and the bars are one Tab stop. Spoken label: "5 October 2026, ₹1,250 spent, ₹0 received".
  - Money out hides Money received. Money in hides Spending and the categories.
  - "What is counted?" lists only the lines in §5.2 that apply. "₹4,000 received is not counted yet." with `waiting` 4000, absent at 0. The friend-bill line names the amount.
  - `failed`: "—" for each figure with "Couldn't load the totals. Try again.", never ₹0.
  - Day selected: figures come from the day's own totals and the bars stay the month's.
- [ ] **Step 3: Write failing tests for the picker and the reach line.** The month arrows stop at the first and last month with payments. From and To refuse a backwards range with "The end date is before the start date." The reach line leaves out accounts with no statement, shows nothing with none, and says "December is not complete." when a shown account's `lastStatementPeriodEnd` is before the month's last day. An account filter narrows it to that account.
- [ ] **Step 4: Add contrast tests** for the selected row, tile icons in both themes, and every palette colour through `onDark` on the hero (3 to 1).
- [ ] **Step 5: Implement, run, commit.** `feat(web): Transactions summary card, dates and back`

### Task 11: The list

**Files:** Create `TransactionList.tsx`, `TransactionRow.tsx` and tests.

**Interfaces:**
- Consumes: `transactionsApi.search`, `transactionsApi.summary(…, 'day')`, `rowTitle`, `MerchantLogo`, `CategoryTile`, `cardInstalment`.
- Produces: `useTransactionPages(filters: SummaryFilters | null)`, a `useInfiniteQuery` on key `['transactions', 'list', filters]`, 40 rows a page, next page `after` the last row's id, more when `totalElements > content.length` in the newest page.
- Produces: `<TransactionList filters selectedId onSelect onChangeCategory … />`. Totals use keys `['transactions', 'summary', by, filters]`.

- [ ] **Step 1: Write failing tests.**
  - "Friday, 25 December" with "₹379 spent, ₹92,000 received"; the received part only when above zero; the year is added when it is not this year.
  - Show more asks with `after` of the last row, adds rows, and moves focus to the first new row.
  - A day split across two pages shows one heading.
  - With 80 rows loaded, deleting one and refetching leaves 79 rows, none repeated.
  - One test per status word in §6, and none for an ordinary payment. "Your share ₹1,000" on a shared bill, from `peopleApi.spendingAdjustments().sharedByBill` as today; when that call fails the row shows the amount alone. Red for out and green for in. A person row shows the person icon and sends nothing to Logo.dev.
  - A row is one button for details, and its category is a second. Neither is inside the other.
  - Loading, dimmed old rows, failed, and each empty state in §12, with their buttons.
- [ ] **Step 2: Implement, run, commit.** Day headings on All dates use one `by=day` call bounded by the newest and oldest day on screen; inside a month they reuse the bars' data. `feat(web): Transactions list grouped by day`

### Task 12: Change a category from the row

**Files:** Create `CategoryMenu.tsx`, its test. Modify `CategoryCombobox.tsx` (take out its list as `CategoryList`), `CategoryScopePrompt.tsx`, and their tests.

**Interfaces:**
- Produces: `CategoryList` with the Combobox's search, "did you mean", edit, delete and New category, used by both.
- Produces: `useCategoryScopePrompt()` also returns `question: { summary: SimilarSummary } | { drift: Drift } | null` and `answer(value: ScopeAnswer): void`. `ask` and `prompt` keep working for the edit form and the review cards.
- Produces: `<CategoryMenu transaction anchor onClose onSaved />`.

- [ ] **Step 1: Write failing tests.**
  - Picking with other payments asks "Shopping for which payments?" inside the menu, with "Only this one" and "All 8, and future ones" (7 others), and "2 you sorted yourself will stay as they are." Nothing is sent before the answer. Escape sends nothing.
  - "Only this one" sends `ONLY_THIS` and shows Undo. Undo calls `undoCategory` and the row returns. A 409 shows "This change can't be undone any more."
  - "All" sends `SIMILAR`, shows how many changed, and no Undo. A payment with no others sends `SIMILAR` without asking, and shows no Undo.
  - A tagged person is asked "Is … still your Cook?" as today. A failed lookup sends no scope, as today.
  - A failed save keeps the old category on the row and says so.
  - Picking the category it already has, on a payment to check, confirms it.
  - Up, Down, Enter and Escape work. Focus returns to the row's category. The menu stays inside the window near the bottom of the page and on a 390 px screen.
- [ ] **Step 2: Implement, run every `Category*` test, commit.** `feat(web): change a category from the row`

### Task 13: Payment details

**Files:** Create `TransactionPanel.tsx` and its test. Move the three windows out of `Ledger.tsx` with their tests. Modify `pages/StatementHistory.tsx` and its test.

**Interfaces:**
- Consumes: everything `ExplanationModal` shows today, `transactionsApi.source`, `qualifiesForPeople`.
- Produces: `<TransactionPanel transaction onClose onStep={(1 | -1) => void} … />`.
- Produces: `/app/statements?statement=<id>` opens that statement's account, scrolls to the statement and moves focus to it. An unknown or malformed id opens the page as normal.

- [ ] **Step 1: Write failing tests.**
  - Order and content of §7, with paise. Copy copies the bank reference and says "Copied".
  - Where the row came from: a link to the statement; "The statement this came from was deleted."; "Not from a statement." for one that never had one.
  - Each action appears under today's condition and not otherwise.
  - Up and Down step through payments, and do nothing while a menu, window or text box has focus. Escape closes only the topmost thing. Focus returns to the row.
  - From 1180 px it sits beside the list and does not trap focus. Below that it is a dialog and does.
  - Delete uses §7's sentence with the account's name, deletes only on Delete, and closes.
  - Edit sends `version`. On `TXN_037` it says "This payment changed since you opened it.", loads the latest version, keeps what was typed, and Save then works.
  - The statement link opens the right account and statement.
- [ ] **Step 2: Implement, run, commit.** `feat(web): payment details beside the list`

### Task 14: Filters and Quick sort

**Files:** Create `FilterBar.tsx` and its test. Modify `components/QuickSortCard.tsx`, `QuickSortCta.tsx`, `AiSortCard.tsx`, `pages/dashboard/MoneyFlowHero.tsx` ("Sort them"), and their tests.

**Interfaces:**
- Produces: `<FilterBar view categories counts accounts waiting onFilter onClear />`, where `waiting` is the question count from `transactionsApi.quickSort(true)`.

- [ ] **Step 1: Write failing tests.** Each filter sets and clears its part of the view. A chip per active filter, each removed by its cross, whose spoken name says what it removes. Category counts come from the totals call without the category; the chosen one stays listed at 0. Amounts refuse minimum above maximum and more than two decimals. The Quick sort button says "3 payees to check, Quick sort", is hidden at 0 and on a person's payments, and opens the panel by `sort=1`. The panel holds `QuickSortCard` and "See all waiting payments" with the three review cards. The four links go to `/app/transactions?sort=1`.
- [ ] **Step 2: Implement, run, commit.** `feat(web): Transactions filters and Quick sort panel`

### Task 15: Switch over and check everything

**Files:** Rewrite `pages/Ledger.tsx` and `Ledger.test.tsx`. Modify `App.tsx`, `App.glass.test.tsx`. Delete `lib/ledgerStats.ts`, `lib/ledgerPaging.ts` and their tests if nothing else uses them. Check `e2e/tests/user-portal/card-instalment.spec.ts`, `contrast.spec.ts`, `field-zoom.spec.ts`.

- [ ] **Step 1: List every test in `Ledger.test.tsx`** with kept, moved (to which file) or removed (why) in the pull request text. Only tests for things in §9 may be removed.
- [ ] **Step 2: Write failing page tests.** Opens on All dates. Every way in from §14's link search opens the right list, one test per link shape: `q`; `from` with `to`; `category` with dates; `categoryId` with dates; one day; `payee`; `person`; `sort=1`. No unfiltered list is requested first while a category name resolves. The payee heading and its renaming rule. "Review transactions" completes after 1.5 seconds. A failed totals call leaves the list working. `/app/transactions` has glass; the other pages in that test stay plain.
- [ ] **Step 3: Put the page together** and change the `App.tsx` rule to `/^\/app(\/insights|\/fyn|\/transactions)?\/?$/i`. After any change to a payment refresh `transactions`, `dashboard-summary`, `accounts`, `recent-transactions`, `budgets`, `goals`, `insights`, `ai-insights`, `report`, `report-months`, and `recurring`, which is today's list without `transactions-stats`.
- [ ] **Step 4: Run the end-of-PR checks and the three end-to-end files.**
- [ ] **Step 5: Look at it running** against a local server with made-up data. 1440, 1024, 768 and 390 wide; light and dark; keyboard only; less motion; less transparency. Compare with mock-up version 7 side by side. Check the browser's Back through day, month, all dates and an arrival by link. Compare Spending and Money received with the Dashboard and Reports for the same month, by eye.
- [ ] **Step 6: Scroll 400 loaded rows** with the browser's CPU slowed four times and record the frame rate in the pull request.
- [ ] **Step 7: Fix what steps 4 to 6 find, run them again, commit, open PR D.** `feat(web): new Transactions page`

Going back: revert PR D alone. A, B and C only add.

---

# PR E. Built-in category colours, later

### Task 16

**Files:** Create `V<next>__built_in_category_looks.sql`. Modify `DefaultCategories.java`, `DefaultCategoriesTest.java`. Create `BuiltInCategoryLooksMigrationIT.java`.

- [ ] **Step 1: Confirm in App Store Connect and Play Console** that a build made after PR C merged is live on both stores. If not, stop.
- [ ] **Step 2: Write failing tests.** `DefaultCategories.iconAndColor()` equals the appendix's 29 rows. After the migration a built-in row has the new look, a person's own category called "Coffee" is untouched, and so is a person's own category that shares a built-in name.
- [ ] **Step 3: Write the migration**: one `UPDATE categories SET icon, color WHERE is_system AND name = '…'` for each of the 29. The server refuses edits to built-in categories, so no one has their own look on one. Update the comments in `DefaultCategories` that explain the old colours, and keep the old values in the migration's header for going back.
- [ ] **Step 4: Run, commit, open PR E.** `feat(categories): one look for each built-in category`

---

## Spec coverage

| Spec | Task |
|---|---|
| §4 page order, §9 what goes away | 15 |
| §5.1, 5.3 card, bars, back | 10 |
| §5.2 what counts | 2, 10 |
| §5.4, 5.5 address and search | 9, 1 |
| §6 list; 6.1 category; 6.2 new category | 11; 12; 7 |
| §7 details | 13 |
| §8.1; 8.2; 8.3; 8.4; 8.5 | 2, 3; 1; 5; 4; 6, 16 |
| §10 Quick sort | 14 |
| §11 look | 10, 12, 15 |
| §12 states | 10, 11, 15 |
| §14 proof | 2, 3, 4, 15 |
