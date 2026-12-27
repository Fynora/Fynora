# Statement History Page (Web) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The owner does not want subagents or delegated review on this repository.

**Goal:** Replace the web Statement History page with the approved design: which dates each account covers, every statement two presses from its original, and honest words before a delete or another import.

**Architecture:** The server adds four optional fields to two existing answers. All rules about bars, gaps, labels and delete wording live in two files with no screen code. The page is split into small parts around one hook that holds the data and the chosen statement.

**Tech Stack:** Spring Boot, Maven, Testcontainers; React, TypeScript, Vite, Tailwind, react-query, vitest.

**Spec:** [design](../specs/2026-12-27-statement-history-redesign-design.md). Section numbers below refer to it. Mock-up: https://claude.ai/artifact/QuFjcCoYd2zCGTqkxiR6mb

## Global Constraints

- The page never says a statement is missing. It says no statement covers those days.
- No figure is shown that the server did not give or that is not a sum of the rows on screen.
- Every new server field is added, none removed or renamed. The page works when they are absent.
- No migration. How statements are read, replaced, deleted or counted does not change.
- Money out is red, money in is green, amounts show paise.
- The original file is free to download on every plan. The page mentions Plus only as in section 7.
- `/app/statements` uses the shared `glass-panel`, `glass-bar`, `glass-menu`, `flow-hero`. No colour, blur or shadow is defined for this page alone.
- Text reaches 4.5 to 1 in both themes. Buttons are at least 44 px tall below 768 px.
- Dates stay `YYYY-MM-DD` strings and are compared as text, so no time zone can move a day.
- Test data is made up. No real name, number or payment in tests, comments or pictures.
- Commit messages carry no AI attribution (CLAUDE.md).
- Run web commands with Node 22: `npx -y node@22`.

## Review Focus

1. **The statement was deleted in another tab.** Opening, downloading or deleting it says it is no longer there and reloads the list. No endless retry. (Task 8)
2. **Delete or "Read it again" is pressed twice quickly.** One request is sent. (Task 8)
3. **The address names a statement hidden under "Show more" or by the search.** Its details open anyway, and its account shows it. (Task 5)
4. **Statements are switched quickly.** The panel never shows one statement's transactions under another's name. (Task 7)
5. **Three or more statements share the same days.** Every one can be reached from the timeline. (Task 3)

## Pull requests

| PR | Tasks | Branch | Can ship alone |
|---|---|---|---|
| 1. Server | 1 and 2 | `feature/statement-history-api` | Yes. Nothing uses it yet |
| 2. New page | 3 to 10 | `feature/statement-history-page` | Yes, but after PR 1 is live |
| 3. Latest month only | 11 | `feature/statement-history-latest-month` | Needs PR 2 and the Free limit work merged |

Each branch starts fresh from `origin/main` in its own worktree, after the one before it is merged. This plan and the design go in PR 1.

Two other pieces of work touch the same lines. The Import page plan also adds `accountsApi.coverage` and changes the glass check in `App.tsx`; the Transactions plan changes the glass check too. Whichever lands later keeps the others' lines and does not add a second copy.

## Files

Server, under `backend/src/main/java/com/finora/`:

| File | Job |
|---|---|
| `dto/StatementImportDto.java`, `service/StatementImportService.java`, `repository/StatementImportRepository.java` | `supersededBy`, `sameFileAs` |
| `imports/StatementCoverageAnalyzer.java`, `dto/CoverageDto.java` | Balances on each gap |

Web, under `frontend/src/`:

| File | Job |
|---|---|
| `lib/statementTimeline.ts` (new) | Bars, levels, gaps, years, sentences |
| `lib/statementRows.ts` (new) | Labels, search, order, sums, delete wording |
| `pages/statements/useStatementPage.ts` (new) | Data, chosen statement, address |
| `pages/statements/Timeline.tsx`, `UnfinishedUploads.tsx`, `StatementList.tsx`, `StatementDetails.tsx`, `GapDetails.tsx`, `DetailsFrame.tsx`, `StatementDialogs.tsx` (new) | One part of the page each |
| `pages/StatementHistory.tsx` | Puts the parts together. Target under 250 lines |

---

## PR 1: server

### Task 1: Which statement replaced it, and which is the same file

**Files:**
- Modify: `dto/StatementImportDto.java` (`Summary` and its four `from` methods), `service/StatementImportService.java` (`listGroupedByAccount`), `repository/StatementImportRepository.java`
- Test: `backend/src/test/java/com/finora/service/StatementHistoryFactsIT.java` (new), `StatementImportServiceRetentionTest.java`

**Interfaces:**
- Produces: `Summary` gains `UUID supersededBy, UUID sameFileAs` at the end. Other callers of `from` pass `supersededBy` from the row and `null` for `sameFileAs`.
- Repository:

```java
interface FileKey { UUID getId(); UUID getAccountId(); String getContentHash(); Integer getSourceSectionIndex(); }
/** Live, not replaced, with a hash. Oldest first (importedAt, then id). */
List<FileKey> findFileKeys(@Param("userId") UUID userId);
```

- `sameFileAs` is the first `FileKey` with the same account, hash and section, for every later one. The first has null. A null section equals a null section.

- [ ] **Step 1: Write the failing test** `StatementHistoryFactsIT extends AbstractIntegrationTest`, reading through `listGroupedByAccount`:

```java
@Test void aReplacedStatementNamesItsReplacement()      // old.supersededBy == new.id; new.supersededBy == null
@Test void theSecondImportOfAFileNamesTheFirst()        // second.sameFileAs == first.id; first.sameFileAs == null
@Test void aThirdImportNamesTheFirstToo()               // third.sameFileAs == first.id
@Test void twoAccountsInOneFileAreNotTheSameFileTwice() // same hash, sections 0 and 1, two accounts: both null
@Test void theSameFileInAnotherAccountIsNotACopy()      // same hash and section, two accounts: both null
@Test void anotherPersonsSameFileIsNeverNamed()
@Test void aDeletedFirstImportIsNotNamed()              // delete first: second.sameFileAs == null
@Test void aReplacedStatementIsNeitherCopyNorFirst()    // replaced one: null, and nothing points to it
@Test void oldRowsWithoutAHashHaveNone()
@Test void deletingTheMiddleOfAChainMovesTheLink()      // A<-B<-C, delete B: A.supersededBy == C.id
```

- [ ] **Step 2: Run it.** `./mvnw -q -Dit.test=StatementHistoryFactsIT -DfailIfNoTests=false verify` in `backend`. Expected: does not compile, `supersededBy()` not found.
- [ ] **Step 3: Implement.** One query for the whole list, not one per account. The hash is never put in the answer.
- [ ] **Step 4: Run it, and `StatementImportServiceRetentionTest`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): say which statement replaced one and which is the same file`

### Task 2: Balances on each side of a gap

**Files:**
- Modify: `imports/StatementCoverageAnalyzer.java` (`CoverageGap`, `mergeIntoCoveredBlocksAndGaps`), `dto/CoverageDto.java` (`Gap`)
- Modify (generated): `backend/openapi/openapi.json`, `frontend/src/api/generated-types.ts`, `mobile/src/api/generated-types.ts`, `admin-portal/src/api/generated-types.ts`
- Test: `StatementCoverageAnalyzerTest.java`, `AccountCoverageServiceTest.java`

**Interfaces:**
- Produces: `CoverageGap(LocalDate gapStart, LocalDate gapEnd, long daysMissing, BigDecimal delta, BigDecimal balanceBefore, BigDecimal balanceAfter)`. Keep a four-value constructor that fills the last two with null, so existing callers do not change. `CoverageDto.Gap` gains the same two at the end.

- [ ] **Step 1: Write the failing tests**

```java
@Test void aGapCarriesTheClosingBeforeAndTheOpeningAfter()  // 100.00 then 250.00: before 100.00, after 250.00, delta 150.00
@Test void aFallKeepsItsDirection()                         // 250.00 then 100.00: before 250.00, after 100.00, delta 150.00
@Test void oneUnknownBalanceStillGivesTheOther()            // closing null: before null, after 250.00, delta null
@Test void theBalanceBeforeComesFromTheStatementThatEndsLast() // a longer statement round a shorter one
```

- [ ] **Step 2: Run them, see them fail** (`./mvnw -q -Dtest=StatementCoverageAnalyzerTest test`), then implement and see them pass.
- [ ] **Step 3: Regenerate the API types.** `./mvnw -q -DskipTests package`, `backend/scripts/generate-openapi-spec.sh`, then `npm run generate:types` in `frontend`, `mobile` and `admin-portal`. The difference must be only the four new fields.
- [ ] **Step 4: Full server suite, and type checks in all three apps.** Expected: green.
- [ ] **Step 5: Commit** `feat(backend): give the balances on each side of a gap`, then open PR 1.

---

## PR 2: the page

### Task 3: Bars and gaps

**Files:**
- Create: `lib/statementTimeline.ts`, `lib/statementTimeline.test.ts`
- Modify: `types/index.ts` (`supersededBy?: string | null; sameFileAs?: string | null` on `StatementSummary`), `api/endpoints.ts` (`accountsApi.coverage(accountId): Promise<AccountCoverage>`, type as in `mobile/src/api/endpoints.ts` plus `approximate` on a segment and `balanceBefore?`, `balanceAfter?` on a gap; use the Import page's if it is already there)

**Interfaces:**

```ts
export interface Bar { ids: string[]; start: string; end: string; approximate: boolean; level: number }
export interface GapBar { accountId: string; start: string; end: string; before: number | null; after: number | null }
export interface Row { group: AccountStatementGroup; bars: Bar[]; gaps: GapBar[]; levels: number; gapsKnown: boolean }

/** coverage: undefined when it failed or is still loading. */
export function timelineRow(group: AccountStatementGroup, coverage: AccountCoverage | undefined): Row;
export function yearsWithStatements(rows: Row[]): number[];                       // oldest first
export function place(start: string, end: string, year: number): { left: number; width: number } | null; // 0 to 1; null outside
export function countInYear(groups: AccountStatementGroup[], rows: Row[], year: number): number;
export function gapLine(rows: Row[], year: number): string;
export function shortHistory(rows: Row[]): { title: string; line: string } | null;
```

Rules the tests fix:

- Replaced statements give no bar. The same start and end give one bar with every id, newest first. `level` is the first level whose last bar shares at most one day with this one, in order of start.
- Dates come from the statement, or from its segment when it prints none. Neither: no bar, but still counted.
- A gap is kept unless a file without printed dates is alone on either side of it. Then it is kept only if it holds a whole calendar month.
- Deleted and Bank Sync accounts: no gaps, and `gapsKnown` is true.

- [ ] **Step 1: Write the failing tests**

```ts
it('draws a calendar month and a 16th to 15th card period from their real dates')
it('joins two statements for the same dates into one bar with both ids')
it('puts two that share 2 days on two levels, and two that share 1 day on one')
it('gives every one of three overlapping statements its own level')
it('leaves replaced statements out of the bars and the count')
it('keeps a one-day gap between printed periods')
it('drops 27 Nov to 2 Dec beside a file with no dates, and keeps 27 Sep to 2 Nov')
it('judges a gap by the printed statement when one also touches that side')
it('has no gaps for deleted and Bank Sync accounts')
it('draws a statement over the new year in both years')
it('places 29 February and 31 December of a leap year inside the row')
it('says it could not check, never no gaps, when one coverage is missing')
```

  with these exact sentences:

```ts
gapLine → 'No gaps between them.'
gapLine → "One stretch isn't covered: SBI Savings, 1 to 30 September."
gapLine → "2 stretches aren't covered: SBI Savings, 1 to 30 September; HDFC Savings, 3 to 9 May."
gapLine → "We couldn't check HDFC Savings for gaps."            // added after any gaps that are known
shortHistory → { title: 'HDFC Savings is covered from 1 Oct to 30 Nov 2026', line: '2 statements, with no gap between them.' }
shortHistory → { title: 'HDFC Savings has 2 statements', line: 'Nothing covers 1 to 31 October 2026.' }
```

  `shortHistory` is null with two accounts, or with four or more statements that are not replaced.

- [ ] **Step 2: Run, see them fail, implement, see them pass.** `npx vitest run src/lib/statementTimeline.test.ts`
- [ ] **Step 3: Commit** `feat(frontend): rules for the statement timeline`

### Task 4: Labels, search and wording

**Files:** Create `lib/statementRows.ts`, `lib/statementRows.test.ts`

**Interfaces:**

```ts
export type RowLabel = 'Replaced, not counted' | 'Imported again' | `${number} possible duplicate${'' | 's'}`;
export function rowLabel(s: StatementSummary): RowLabel | null;                    // in that order
export function matches(s: StatementSummary, g: AccountStatementGroup, search: string): boolean; // every word must match
export function newestFirst(s: StatementSummary[]): StatementSummary[];            // end date, else import date; a replaced one after its replacement
export function orderedGroups(g: AccountStatementGroup[]): AccountStatementGroup[]; // deleted last, otherwise as sent
export function moneyInOut(t: Transaction[]): { out: number; in: number };          // skips reconciliationStatus DUPLICATE; adds in paise
export function importAgainBlocked(s: StatementSummary, g: AccountStatementGroup): string | null;
export function deleteLines(s: StatementSummary, all: StatementSummary[], count: number | null): { main: string; comesBack: string | null };
```

- [ ] **Step 1: Write the failing tests.** Search: `aug 2026`, `august`, `hdfc aug`, the last four digits and the uploaded file name find it; `aug 2025` does not. A period from 16 July to 15 August is found by both months. Sums: 0.10 and 0.20 give 0.30. The exact texts:

```ts
importAgainBlocked → "You can't import this again because its account was deleted."
importAgainBlocked → "You can't import into an account that uses Bank Sync."
importAgainBlocked → 'A newer statement replaced this one. Import that one again instead.'

deleteLines(plain, all, 39).main → 'This deletes the statement and the 39 transactions it added. Your account balance may change. Your other transactions stay.'
deleteLines(plain, all, 0).main → 'This deletes the statement. It has no transactions now. Your account balance may change.'
deleteLines(plain, all, null).main → 'This deletes the statement and the transactions it added. Your account balance may change. Your other transactions stay.'
deleteLines(replaced, all, 37).main → "This deletes the replaced copy and its 37 transactions. They aren't counted now, so your balance stays the same."
deleteLines(replacement, all, 39).comesBack → 'The earlier copy comes back. Its 37 transactions will count again.'
deleteLines(middleOfChain, all, 39).comesBack → null
```

- [ ] **Step 2: Run, see them fail, implement, see them pass. Step 3: Commit** `feat(frontend): rules for statement rows and delete wording`

### Task 5: Data and the chosen statement

**Files:** Create `pages/statements/useStatementPage.ts`, `useStatementPage.test.tsx`

**Interfaces:**

```ts
export type Chosen = { kind: 'statement'; statement: StatementSummary; group: AccountStatementGroup } | { kind: 'gap'; gap: GapBar; group: AccountStatementGroup } | null;
export function useStatementPage(): {
  status: 'loading' | 'failed' | 'ready'; retry: () => void;
  groups: AccountStatementGroup[]; rows: Row[];
  chosen: Chosen; choose: (id: string) => void; chooseGap: (g: GapBar) => void; close: () => void;
  previous: (() => void) | null; next: (() => void) | null;                         // same account, by date, gaps included
};
```

- List key `['statement-imports']`, as today. Coverage key `['account-coverage', accountId]`, for accounts that are neither deleted nor Bank Sync. `invalidateEverything` in the page also clears `['account-coverage']`, and so does Import's set in `pages/Import.tsx`.
- Choosing a statement writes `?statement=<id>`: a new history entry from a closed panel, a replacement when one is already open. A gap is not in the address.
- At 1240 px and wider, with nothing in the address, the newest statement of the first account is chosen without changing the address.

- [ ] **Step 1: Write the failing tests:** a failed list is `failed`, never empty groups; one failed coverage leaves the page `ready` and that row `gapsKnown: false`; an id in the address is chosen; an unknown id is ignored; Back closes the panel; nothing is chosen at 390 px; next and previous step over a gap; no coverage request for deleted or Bank Sync accounts; after a delete the next statement in that account is chosen, or the panel closes.
- [ ] **Step 2: Fail, implement, pass. Step 3: Commit** `feat(frontend): data for the new statement page`

### Task 6: Timeline, uploads and list

**Files:** Create `Timeline.tsx`, `UnfinishedUploads.tsx`, `StatementList.tsx` in `pages/statements/`, each with a test

**Interfaces:**

```ts
Timeline({ rows, groups, chosen, onChoose, onChooseGap })
UnfinishedUploads({ jobs })                                                       // moved from RecentImportsSection
StatementList({ groups, chosenId, onChoose, onDownload, downloadError })
```

- [ ] **Step 1: Failing tests, Timeline.** Every bar and gap is a button named with account, dates and state ("SBI Savings, 1 to 30 September, no statement"). A joined bar shows "×2" and opens the newest. The year arrows are disabled at the ends. Below 768 px only the heading and gap line show until "Show timeline" (`aria-expanded`), which opens at the newest end. `shortHistory` replaces the chart. The bars line up with the month lines: 1 March starts at the March line in a leap year and in a normal one.
- [ ] **Step 2: Failing tests, uploads.** Move the 15 tests under "recent imports" with only their imports and heading text changed. Closed by default. Its summary counts what waits: "2 uploads aren't finished."
- [ ] **Step 3: Failing tests, list.** Four newest then "Show 6 more"; the chosen one is always shown, even past the fourth or outside the search; one label at a time; total due for a card and closing balance otherwise, nothing when neither is known; days left on a deleted account; "Bank Sync active"; account choice only with two or more; "Clear search" on no match; a failed download says so in that row.
- [ ] **Step 4: Implement, pass. Step 5: Commit** `feat(frontend): statement timeline, uploads and list`

### Task 7: Details

**Files:** Create `DetailsFrame.tsx`, `StatementDetails.tsx`, `GapDetails.tsx` in `pages/statements/`, each with a test

**Interfaces:**

```ts
DetailsFrame({ open, onClose, labelledBy, children })    // beside at 1240 px and up; drawer below; bottom sheet below 768 px
StatementDetails({ chosen, all, summaryIncluded, summaryBusy, downloadError, onOriginal, onSummary, onImportAgain, onDelete, onChoose, previous, next })
GapDetails({ chosen, previous, next, onImport })
```

- `DetailsFrame` uses `useDialogA11y` only for the drawer and sheet. Beside the list it is a plain region that never takes focus.
- Transactions use today's key `['statement-import-transactions', id]`.

- [ ] **Step 1: Failing tests.** The order and every note in section 5, with its exact text; for the same file twice, the counts come from both statements' transactions and the note waits for both; five newest then "Show all 37"; out is red and in is green; a statement without balances shows no balance lines; transactions failing says so with "Try again" and keeps the rest; switching from A to B while A's are still loading shows only B's; the drawer returns focus to its row; Escape closes the top window only.
- [ ] **Step 2: Failing tests, gap.** "No statement here", "Nothing you imported covers these days, so transactions from those days may not be in your totals."; before, after and difference only when both are known, without a sign; none of them for a credit card; the button goes to `/app/import`.
- [ ] **Step 3: Implement, pass. Step 4: Commit** `feat(frontend): statement and gap details`

### Task 8: The three windows

**Files:** Create `StatementDialogs.tsx` and its test in `pages/statements/`

**Interfaces:**

```ts
ImportAgainDialog({ statement, busy, needsPassword, wrong, error, onSubmit, onClose })   // onSubmit(password?: string)
DeleteStatementDialog({ lines, title, busy, error, onConfirm, onClose })                  // built on ConfirmDialog
SummaryPlusDialog({ onPlans, onClose })
```

Texts:

- Import again: "Import <name> again?", "Fynora reads the stored file again and shows you what it found. Nothing changes until you confirm.", "The statement you have stays, and the new one is added beside it.", button "Read it again".
- Plus: "Fynora summary is part of Plus", "A PDF of this statement, made by Fynora from your transactions.", "Your original file is always free to download.", buttons "Not now" and "See Plus".
- Gone: "This statement is no longer here. It may have been deleted in another tab."

- [ ] **Step 1: Failing tests.** Move the password tests (one press when none is needed apart from the window's own button, asked when protected, wrong then right, not offered to a password manager, the exact state passed to Import). Then: the first focus in Delete is "Keep it"; a second press while busy sends nothing; an error stays inside the window; a 404 shows the "gone" text, closes the window and reloads the list; `summaryIncluded` false opens the Plus window, null asks the server, and ENTITLEMENT_REQUIRED opens the Plus window.
- [ ] **Step 2: Implement, pass. Step 3: Commit** `feat(frontend): import again, delete and Plus windows`

### Task 9: Put the page together

**Files:**
- Modify: `pages/StatementHistory.tsx`, `pages/StatementHistory.test.tsx`, `App.tsx:95`, `App.glass.test.tsx`, `pages/Import.tsx` (clear `['account-coverage']`)
- Delete if nothing else uses it: the hero picture

- [ ] **Step 1: Write the test table.** Every one of today's tests in `StatementHistory.test.tsx`: kept, moved to which file, or removed with the reason. It goes in the pull request. Only tests for things in section 9 may be removed, and "opens the plans instead of downloading" changes to "opens the Plus window".
- [ ] **Step 2: Failing page tests.** Loading shows the page's shape; a failed list says "We couldn't load your statements." with "Try again" and never "No statements"; empty shows "Every statement you import is kept here" and the import button; `StatementRefreshBanner` is above the timeline; the same data refreshes after a delete as today, plus coverage; server answers without the four new fields still draw the page. In `App.glass.test.tsx`: `/app/statements` and `/app/statements/` are glass.
- [ ] **Step 3: Implement.** Real `BankLogo`. The page file ends under 250 lines.
- [ ] **Step 4: Full web suite, lint, type check and build on Node 22.** Expected: green.
- [ ] **Step 5: Commit** `feat(frontend): new Statement History page`

### Task 10: Check it for real

- [ ] **Step 1: Run the server and web locally** with made-up statements: 12 accounts with five years; one account with two; a card; a CSV with no dates; a replaced pair; a file imported twice; two accounts in one PDF; a locked PDF; a held upload; a Bank Sync and a deleted account; Free and Plus.
- [ ] **Step 2: Check each delete message against what happens.** Read the account balance and the restored statement's rows before and after, for all three messages.
- [ ] **Step 3: Look at it** at 1440, 1100, 820, 390 and 360 wide in both themes. Keyboard only. VoiceOver. Less motion. Less transparency. Measure contrast on bars, the gap and the labels (`src/lib/glassContrast.test.ts`).
- [ ] **Step 4: Fix what this finds, with a test for each, and run the full web suite again.** Then open PR 2 with pictures and the test table.

---

## PR 3: latest month only

### Task 11: The note and label

Start only when the Free limit work is merged and its rule is known. Read what it added to `Summary` first. If the approved rule differs from section 8, stop and ask the owner for the new text.

**Files:** `types/index.ts`, `lib/statementRows.ts`, `pages/statementHistory/StatementDetails.tsx`, their tests. Also `StatementImportDto.Summary`: #3030 records the mark but does not send it.

- [x] **Step 1: Failing tests.** `rowLabel` gives "Latest month only" after "Imported again" and before duplicates. On Free: "Only November was added from this file. Plus can add the rest." and "See Plus". With `EXTENDED_HISTORY`: "Only November was added from this file. Import it again to add the rest." and no "See Plus". Plan unknown: only the first sentence. No mark: nothing.
- [x] **Step 2: Implement, pass, full web suite, commit** `feat(frontend): say when only the latest month was added`, open PR 3.

## Going back

PR 2 can be reverted alone. PR 1 only adds fields and can stay.
