# Statement History Screen (Phone) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The owner does not want subagents, for building or for reviewing.

**Goal:** Replace the phone's Statement History screen with the approved design, giving the same answers as the web page.

**Architecture:** The web's two rule files are copied word for word and a repository check keeps them the same. Phone-only rules go in one more file with no screen code. One hook holds the data, the year and what is open; small components draw it. The server does not change.

**Tech Stack:** Expo and React Native, TypeScript, react-query, React Navigation, jest with React Native Testing Library.

**Spec:** [design](../specs/2026-12-28-statement-history-phone-design.md). Section numbers below refer to it. Mock-up: https://claude.ai/artifact/Gtq8FySfozsF2ChgSUtova

## Global Constraints

- The phone never says a statement is missing, only that none covers those days.
- Every new field in the phone's types is optional. The screen works when an older server leaves them out.
- `mobile/src/lib/statementRows.ts` and `statementTimeline.ts` and `statementName.ts` are identical to the files of the same name in `frontend/src/lib`.
- No modal opens from inside the sheet. Only `AppAlert` may show above it.
- Money out red, money in green, amounts to the paisa. The original is free on every plan.
- Buttons are at least 44 pt, by size or `hitSlop`. No fixed text heights. The bottom bar does not change.
- `usePreventScreenCapture` stays on this screen. A statement password is never kept, logged or offered to the keychain.
- Dates stay `YYYY-MM-DD` text and are compared as text.
- Test data is made up. Commit messages carry no AI attribution (CLAUDE.md).
- Run phone commands from `mobile/` with Node 22: `npx -y node@22 ...`. Jest needs `NODE_OPTIONS=--experimental-vm-modules`.

## Review Focus

1. **A year holds only a statement with no dates, or only a replaced one.** The web's year list leaves such a year out, and here the year limits the rows, so it could never be reached. (Task 3)
2. **The list refreshes while the sheet is open and that statement is gone** (deleted on the web). The sheet closes and says so; it never shows another statement in its place. (Tasks 4 and 8)
3. **The chosen account has nothing in the shown year.** The list says so, never blank. (Task 6)
4. **A download or a delete finishes after the person moved to another statement.** Its error is not shown under the wrong one. (Task 8)
5. **A second notification about an upload arrives when uploads were closed by hand.** They open again. (Task 9)

## Pull requests

| PR | Tasks | Branch | Can ship alone |
|---|---|---|---|
| 1. Rules | 1 and 2 | `feature/statement-history-phone` | Yes. Nothing on screen changes |
| 2. Screen | 3 to 10 | `feature/statement-history-phone-screen`, fresh from `origin/main` after PR 1 merges | Yes |

This plan and the design go in PR 1. Before each push, check the repository's visibility: when private, the PR needs the `full-ci` label (CLAUDE.md). Merging needs the owner's word.

## Files

| File in `mobile/src` | Holds |
|---|---|
| `lib/statementRows.ts`, `lib/statementTimeline.ts` | The web's rules, copied |
| `lib/statementScreen.ts` | Phone-only rules: years, row order, what shows, sentences |
| `test/statementData.ts` | Made-up statements, from the web's file of the same name |
| `screens/statementHistory/useStatementScreen.ts` | Data, year, search, what is open |
| `screens/statementHistory/useStatementActions.ts` | Import again, delete, downloads |
| `screens/statementHistory/CoverBand.tsx` | The dark band |
| `screens/statementHistory/YearStrip.tsx` | The picture of a year |
| `screens/statementHistory/AccountCard.tsx` | One account: head, strip, rows |
| `screens/statementHistory/StatementSheet.tsx` | The sheet: frame, arrows, which face shows |
| `screens/statementHistory/StatementFace.tsx`, `GapFace.tsx`, `ImportAgainFace.tsx`, `PlusFace.tsx` | What the sheet can hold |
| `screens/statementHistory/UnfinishedUploads.tsx` | Today's uploads card, folding |
| `screens/StatementHistoryScreen.tsx` | Puts them together. Under 200 lines |

---

### Task 1: The web's rules on the phone

**Files:** Create `lib/statementRows.ts`, `lib/statementTimeline.ts`, their `.test.ts` files, `test/statementData.ts`. Modify `types/index.ts` (`StatementSummary`), `api/endpoints.ts` (`AccountCoverage`).

**Interfaces, produces:** every export of the two web files, unchanged. `aStatement`, `aGroup`, `aCoverage`, `aTransaction`.

- [ ] **Step 1: Bring the tests over.** Copy the two web test files and `statementData.ts`; the only changes are dropping the `vitest` import and `storedSize`, which the phone's type does not have. 58 tests in all.
- [ ] **Step 2: Run them.** `jest src/lib/statementRows.test.ts src/lib/statementTimeline.test.ts`. Expected: FAIL, cannot find `./statementRows`.
- [ ] **Step 3: Add the fields.** `StatementSummary`: `totalAmountDue?: number | null`, `paymentDueDate?: string | null`, `supersededBy?: string | null`, `sameFileAs?: string | null`, `latestMonthOnly?: boolean`. `AccountCoverage`: segments gain `approximate?: boolean`; gaps gain `balanceBefore?: number | null`, `balanceAfter?: number | null`. Keep the web's comments on them.
- [ ] **Step 4: Copy the two rule files with `cp`.** Expected: tests PASS and `npm run typecheck` is clean. A trial on 2026-12-28 did exactly this: both files compiled unchanged and all 58 passed.
- [ ] **Step 5: Commit** `feat(mobile): bring over the web's statement rules`.

### Task 2: A check that keeps the copies the same

**Files:** Create `scripts/check-shared-client-files.py`. Modify `.github/workflows/ci.yml`, after "Nav taxonomy drift".

The design calls this a test. It has to be a repository check instead: a change to the web copy alone does not run the phone's tests.

- [ ] **Step 1: Write the script** in the form of `check-nav-taxonomy-drift.py`: a list of file names that must be identical in `frontend/src/lib` and `mobile/src/lib` (`statementName.ts`, `statementRows.ts`, `statementTimeline.ts`), a `--self-test`, exit 1 with the file name and the first different line. A missing file is a failure.
- [ ] **Step 2: Prove it fails.** Change one word in the phone copy and run it. Expected: exit 1 naming `statementRows.ts`. Undo; expected: exit 0.
- [ ] **Step 3: Add the CI step** `python3 scripts/check-shared-client-files.py`. Mark the script executable if the others are.
- [ ] **Step 4: Commit** `ci: fail when the phone's and web's statement rules differ`, then run the full phone suite, lint and typecheck, and open PR 1.

### Task 3: The phone's own rules

**Files:** Create `lib/statementScreen.ts` and its test.

**Interfaces, produces:**

```ts
type StatementDates = ReadonlyMap<string, { start: string; end: string; approximate: boolean }>;
type Entry = { kind: 'statement'; statement: StatementSummary; group: AccountStatementGroup }
           | { kind: 'gap'; gap: GapBar; group: AccountStatementGroup };
statementDates(groups, coverageByAccount): StatementDates
yearsToShow(groups, dates): number[]                    // oldest first
entries(row: Row, dates): Entry[]                       // oldest first, gaps in place
entriesInYear(list: Entry[], dates, year): Entry[]      // newest first
firstEntries(list: Entry[], all: boolean): { shown: Entry[]; hidden: number }
datesLine(s, dates): string | null
bandLine(rows: Row[], year: number, checking: boolean): { text: string; gaps: GapBar[] } | null
stripSpoken(row: Row, year: number): string
rowSpoken(s, group, dates): string
sameFile(s, all): StatementSummary[]                    // as in the web's StatementDetails
```

- [ ] **Step 1: Write the failing tests.**
  - `yearsToShow`: dated 2025 and 2026 gives `[2025, 2026]`; an undated statement imported in 2024 adds 2024; a replaced statement dated 2023 adds 2023; a gap alone adds nothing.
  - `entries`: a gap between June and August statements sits between them; replaced ones follow the one that replaced them, as `newestFirst` does.
  - `entriesInYear`: 16 Dec 2025 to 15 Jan 2026 is in both years; an undated one is in its import year.
  - `firstEntries`: 11 statements and a gap in ninth place gives four statements and the gap, `hidden: 7`; four statements give `hidden: 0`; `all: true` hides none.
  - `datesLine`: null for 1 to 30 Nov and 1 Jan to 31 Mar; `16 Mar to 15 Apr` for a card cycle; null when the name already starts with a day ("1–15 Nov 2026"); `About 3 to 28 August` style with "About" when approximate; `No dates printed` when there are none.
  - `bandLine`: one gap `SBI Savings has no statement for 1 to 30 September.`; two `2 stretches have no statement.`; none `No days missed between your statements.`; none but `row.unsure` touches the year `No clear gaps between your statements.`, since those days are not known to be covered; none with a deleted account `No days missed, leaving out deleted and Bank Sync accounts.`; one unchecked `We couldn't check SBI Savings for gaps.` and never "No days missed"; both a gap and an unchecked account give both sentences; `checking: true` gives null; only deleted accounts gives null.
  - `stripSpoken`: `2026: 5 statements, none for 1 to 30 September`; `2026: 5 statements` with no gap; `1 statement`.
  - `rowSpoken`: `Aug 2026 statement, 21 transactions, 2 possible duplicates, closing balance ₹1,70,719.24`; no `••` ever.
- [ ] **Step 2: Run.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement**, using `datesOf`, `newestFirst`, `spanText`, `checksGaps`, `isLive`, `rowName`, `rowLabel`, `money` from Task 1. Import years use the phone's own time zone, as `countInYear` does.
- [ ] **Step 4: Run.** Expected: PASS. **Step 5: Commit** `feat(mobile): work out what the statement screen shows`.

### Task 4: The data and what is open

**Files:** Create `useStatementScreen.ts` and its test.

**Interfaces, produces:** `useStatementScreen()` returning `status: 'loading' | 'ready' | 'failed'`, `refreshing`, `refresh()`, `groups`, `rows`, `dates`, `checkingGaps`, `years`, `year`, `setYear(y)`, `search`, `setSearch(text)`, `account: string | null`, `setAccount(id | null)`, `clear()`, `open: Entry | null`, `openStatement(id)`, `openGap(gap)`, `close()`, `previous`, `next` (`(() => void) | null`), `gone: boolean`, `clearGone()`.

Query keys: `['statement-imports']` and `['account-coverage', accountId]` with `retry: false`, the same as today and as `YourStatements`.

- [ ] **Step 1: Write the failing tests.**
  - Starts at the newest year. `next` stops at the newest entry and `previous` at the oldest; both pass through gaps.
  - Stepping to a statement of another year moves `year`. Stepping within a statement that touches the shown year does not.
  - Two accounts, one coverage failing: `status` is `ready`, that row's `gapsKnown` is false.
  - `account` falls back to null when the account goes. Choosing an account with nothing in the shown year moves to its newest year.
  - The open statement disappears from a refreshed list: `open` is null and `gone` is true. After the app's own delete, `gone` stays false.
  - A refresh that fails keeps the list already loaded. Deleted and Bank Sync accounts are never asked for coverage.
- [ ] **Step 2: Run, FAIL. Step 3: Implement.** Store ids, not objects, for what is open, so a refresh updates the sheet. **Step 4: PASS. Step 5: Commit** `feat(mobile): load statements with what they cover`.

### Task 5: The band and the strip

**Files:** Create `CoverBand.tsx`, `YearStrip.tsx`, tests.

**Interfaces:** `CoverBand({ screen, onOpenGap, onImport })`, `YearStrip({ row, year, today })` with `today` as `YYYY-MM-DD`.

- [ ] **Step 1: Write the failing tests.**
  - Band: `26 statements in 2026` from `countInYear`; the arrows are buttons named `Year 2025` and `Year 2027`, disabled at the ends; `See what's not covered` shows for exactly one gap and opens it; `shortHistory` replaces the count for one account with under four statements; with no statements it explains the screen and offers `Import a statement`.
  - Strip: one image with `stripSpoken` as its label and nothing pressable; `place` gives left and width; two levels for overlapping statements; no today line in another year; today on 1 January and 31 December stays inside; 29 February 2028.
- [ ] **Step 2: FAIL. Step 3: Implement** with `HeroPanel`, `HeroText`, `HeroButton`, `HeroLink`. A bar narrower than 3 pt is drawn 3 pt wide. **Step 4: PASS. Step 5: Commit** `feat(mobile): show which dates statements cover`.

### Task 6: The accounts and their rows

**Files:** Create `AccountCard.tsx` and its test. Modify `components/skeletons/ScreenSkeletons.tsx` (`StatementGroupCardsSkeleton`: band, search, two cards with a strip and three rows).

**Interfaces:** `AccountCard({ row, entries, searching, year, dates, onOpen })`. `onOpen(entry: Entry, from: View | null)`: `from` is the pressed row, for returning focus.

- [ ] **Step 1: Write the failing tests.** Section 4.2 and 4.3 as cases: name, dates, count, one label, `Closing balance` or `Total due`, no amount when none printed; `Show 7 more` opens that account only; a gap row reads `No statement` and its dates; days left on a deleted account (today, 1 day, 6 days); `Bank Sync active`; `searching` hides strip, gap rows and "Show more"; each row is one button labelled by `rowSpoken`; at font scale 1.6 the amount is under the name.
- [ ] **Step 2: FAIL. Step 3: Implement** with `Card` and `BankLogo`. Move `daysUntilRemoved` here. **Step 4: PASS. Step 5: Commit** `feat(mobile): list statements by account and year`.

### Task 7: Import again, delete and downloads

**Files:** Create `useStatementActions.ts` and its test.

**Interfaces, consumes:** `StatementSummary`, `deleteLines`, `returningWith`. **Produces:** `useStatementActions({ onDeleted(id), onGone(id) })` returning `importAgain(s, password?)`, `again: { statementId; needsPassword; wrong; error } | null`, `startAgain(s)`, `endAgain()`, `askDelete(s, group, held, returning)`, `original(s)`, `summary(s)`, `busyId`, `downloading`, `errorFor(id): string | null`, `summaryIncluded: boolean | null`, `wholeFileAllowed: boolean | null`.

- [ ] **Step 1: Move today's tests here first**: re-import with and without a password, wrong password, double tap, the `onlyMonth` hand-over, delete haptics, one download at a time, plan refusal, safe summary name. Then add:
  - The delete question is `Delete Aug 2026 statement?` with `Keep it` and `Delete`, and its text is `deleteLines(...)` main then `comesBack`. All three messages, and counts not known.
  - Confirming twice quickly sends one request. A failed delete sets the error for that statement and calls no `onDeleted`.
  - A 404 from any action calls `onGone` and refreshes; it is not shown as a failure.
  - An error for statement A gives `errorFor(B) === null`.
  - A refused summary refreshes the plan and shows the Plus face, not an error.
- [ ] **Step 2: FAIL. Step 3: Implement** by moving `handleReimport`, `handleDelete`, `download`, `handleShare` and `handleSummary`. Keep `useKeyedSingleFlight`, `reportTransportFailure`, `invalidateFinancialData` and `trackNavigation` calls. A deleted row leaves the saved list at once with `setQueryData`. **Step 4: PASS. Step 5: Commit** `feat(mobile): say truthfully what deleting a statement does`.

### Task 8: The sheet

**Files:** Create `StatementSheet.tsx`, `StatementFace.tsx`, `GapFace.tsx`, `ImportAgainFace.tsx`, `PlusFace.tsx`, one test file each for the sheet and the statement face.

**Interfaces:** `StatementSheet({ screen, actions, onImport, onPlans, onClosed })`. One `AppModal` with `face: 'details' | 'again' | 'plus'`; the face returns to `details` when the open entry changes.

- [ ] **Step 1: Write the failing tests.**
  - Statement: every line of section 5 in order; the notes with the web's words (replaced, replaced an earlier copy, imported twice, only November was added on Free, Plus and plan not known, no printed dates); a card shows `Total due` and `Due date`, not balances; five transactions then `Show all 37`; a duplicate is left out of the sums; loading; a failed load offers `Try again`; each reason "Import this file again" is off, shown beside it.
  - Gap: the web's text; balances only when both are known and never for a card; `Import a statement for these days`.
  - Import again: the password field appears only when asked for, has `autoComplete="off"` and `textContentType="none"`, and keeps what was typed after a wrong one; closing, back and the arrows are off while busy; success closes the sheet.
  - Plus: `See Plus` closes the sheet and opens Subscription; back returns to the statement.
  - Only one `AppModal` is ever rendered. Android's back goes from a face to the details, then closes.
  - Switching statements quickly never shows one's transactions under another's name.
- [ ] **Step 2: FAIL. Step 3: Implement.** Transactions use `['statement-import-transactions', id]` with `staleTime: 0`. The password face uses `KeyboardAvoidingView` as `CategoryEditSheet` does. On open, focus goes to the title; `onClosed` returns it to the row. **Step 4: PASS. Step 5: Commit** `feat(mobile): open a statement in one sheet`.

### Task 9: Unfinished uploads and coming from a notification

**Files:** Create `UnfinishedUploads.tsx` and its test. Modify `navigation/types.ts`, `usePushNotificationNavigation.ts`, `useAppPathDeepLink.ts` and their tests.

**Interfaces:** `Statements: { openUploads?: number } | undefined`, the number being `Date.now()` so a second tap is a new value. `UnfinishedUploads({ openedBy?: number, onUploadAnother })`.

- [ ] **Step 1: Write the failing tests.** Move today's uploads and locked-password tests here, opening the card first. Add: closed at first with `3 uploads aren't finished` and `One needs its password`; `openedBy` opens it, and a new `openedBy` opens it again after it was closed by hand; the card renders nothing with no uploads. Navigation: HELD, REJECTED, PASSWORD_NEEDED, PASSWORD_REMINDER, PASSWORD_RESUMED, CLOSED_NO_PASSWORD and `/app/imports/<id>` pass `openUploads`; RESOLVED, STATEMENT_REFRESH_AVAILABLE and STATEMENT_CORRECTED_BY_SUPPORT do not; every jump keeps `initial: false`.
- [ ] **Step 2: FAIL. Step 3: Implement** by moving `RecentImportsCard` and `RowAction`. Keep `recentImportsRefetchIntervalMs`. Expanded state goes to `accessibilityState`. **Step 4: PASS. Step 5: Commit** `feat(mobile): fold unfinished uploads, open them from a notification`.

### Task 10: The screen, checked on devices

**Files:** Rewrite `StatementHistoryScreen.tsx` and its test. Modify `navigation/AppTabs.tsx`: `Statements` gets `{ title: '' }` as `People` has, and the screen sets an `Import` button on the right.

- [ ] **Step 1: Write the failing tests** for the whole screen: order of parts (title, `StatementRefreshBanner`, band, uploads, search, accounts); an empty list with an upload being checked shows both; a failed list says `We couldn't load your statements` with `Try again`; pull to refresh reads the list, coverage and uploads again; search over every year; `Nothing matches "zzz"` and `Clear search`; account buttons only with two or more accounts; an account with nothing in the shown year says `SBI Savings has no statements in 2024`; `gone` says `That statement is no longer here.`; screenshots stay blocked.
- [ ] **Step 2: FAIL. Step 3: Implement**, delete the old parts, and use `padForTabBar` as today. **Step 4: PASS.**
- [ ] **Step 5: Go through today's test file one by one.** List every old test as kept, moved (where) or removed (why) in the pull request.
- [ ] **Step 6: Full checks.** `npm run typecheck`, `npm run lint`, the full phone suite, and the repository's `scripts/check-*` for navigation and shared files. Expected: all clean.
- [ ] **Step 7: Look at it** on an iPhone simulator and an Android emulator with made-up statements on a local server: smallest and largest phone, both themes, largest text, less motion, less transparency, screen reader order, 12 accounts with five years, a locked PDF, a failed delete, no connection. Fix what is found, each with a test. One device at a time on this Mac.
- [ ] **Step 8: Commit and open PR 2** with pictures of both themes, the list from step 5, and what was not checked: a real phone with a store build.

## After merging

Nothing reaches customers until the next store build. A real-phone check is asked for then.
