# Transactions (Phone) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The owner does not want subagents, for building or for reviewing.

**Goal:** Give the phone's Transactions screens the approved design, with the same figures and words as the web page.

**Architecture:** The web's rules are shared word for word. One hook holds what is shown (a `LedgerView`), one asks for the list, one for the totals. A payment opens in one `FaceSheet` whose content is replaced. The server does not change.

**Tech Stack:** Expo 58, React Native, TypeScript, react-query, React Navigation, react-native-svg, jest with React Native Testing Library.

**Spec:** [design](../specs/2027-01-01-transactions-phone-redesign-design.md). Section numbers refer to it. The web's words and behaviour: [web design](../specs/2026-12-27-transactions-web-redesign-design.md), `frontend/src/components/transactions/`. Mock-up, version 3: https://claude.ai/artifact/1Usz7mnPppe4jUR7XYrqdQ

## Global Constraints

- No server change.
- Every figure for money is the server's. The phone adds up nothing.
- A failed or waiting total is never shown as ₹0, and never as another filter's total.
- Words are the web's, letter for letter, except where the design says otherwise.
- Money out red, money in green. Lists in whole rupees, details in paise.
- No modal opens from inside the sheet. Only `AppAlert` and the phone's own date picker may show above it.
- Only the app's glass (`GlassScreen`, `GlassSurface`, `theme/glass.ts`). No new colour, blur or shadow.
- Touch targets are at least 44 pt on iPhone and 48 on Android, by size or `hitSlop`. No fixed text heights.
- `usePreventScreenCapture` stays. Search words, names and amounts never go to logs, monitoring or analytics.
- Dates stay `YYYY-MM-DD` text.
- Test data is made up. Commit messages carry no AI attribution (CLAUDE.md).
- Phone commands run from `mobile/` with Node 22: `NODE_OPTIONS=--experimental-vm-modules npx -y node@22 node_modules/.bin/jest <files>`. Web: `npx -y node@22 node_modules/.bin/vitest run <files>` from `frontend/`.

## Review Focus

1. **A link arrives while filters from an earlier visit are still on.** The list shows exactly what the link promised. (Task 4)
2. **The list loads and the totals do not, or the other way round.** Each says so by itself. No ₹0. (Tasks 5 and 6)
3. **The person taps a category on one row, then another row, before the first save answers.** Both are saved and each message names its own payment. (Task 10)
4. **The payment is changed or deleted on the web while it is open here.** Nothing is overwritten, typed text stays, and the sheet never shows a different payment in its place. (Tasks 3, 9 and 11)
5. **The phone's text is at its largest, with the keyboard open, on a small phone.** The field and Save stay in sight. (Tasks 11 and 15)

## Pull requests

| PR | Tasks | Branch, each fresh from `origin/main` after the one before merges | Customers notice |
|---|---|---|---|
| 1. Rules and requests | 1 to 3 | `feature/transactions-phone-rules` | An edit can no longer overwrite a newer one |
| 2. The screen | 4 to 8 | `feature/transactions-phone-screen` | New card, filters, dates and list. Today's sheets still open |
| 3. The payment's sheet | 9 to 13 | `feature/transactions-phone-payment` | New details, category, edit and transfer |
| 4. Split, Quick sort, Add | 14 and 15 | `feature/transactions-phone-finish` | The rest in the same look |

The design and this plan go in PR 1. Before each push, check the repository's visibility: when private, the PR needs the `full-ci` label (CLAUDE.md). Every merge needs the owner's word. Customers get nothing until a store build.

## Files

| File in `mobile/src` | Holds |
|---|---|
| `lib/rupees.ts`, `ledgerView.ts`, `ledgerWords.ts`, `ledgerRow.ts`, `summaryBars.ts`, `statementReach.ts`, `readPayment.ts`, `suggestCategoryLook.ts`, `cardInstalment.ts` | Shared with the web, the same file in both |
| `lib/ledgerLink.ts` | A link from another screen, turned into a `LedgerView` |
| `lib/transferMatch.ts` | What to ask for to find the other side of a transfer |
| `screens/transactions/useLedgerView.ts` | What is shown, and the ways to change it |
| `screens/transactions/useLedgerList.ts`, `useLedgerTotals.ts` | The rows; the totals |
| `screens/transactions/SummaryCard.tsx`, `SummaryBars.tsx`, `CountedFace.tsx` | The dark card |
| `screens/transactions/FilterChips.tsx`, `FilterSheet.tsx`, `DatesFace.tsx` | Filters and dates |
| `screens/transactions/PaymentDay.tsx`, `PaymentRow.tsx`, `ListStates.tsx` | The list |
| `screens/transactions/ChangeNote.tsx` | What was saved, with Undo |
| `screens/transactions/useOpenPayment.ts`, `PaymentSheet.tsx` | Which payment is open, and which face shows |
| `screens/transactions/DetailsFace.tsx`, `PayeeHistory.tsx`, `BankFacts.tsx`, `CategoryFace.tsx`, `ScopeFace.tsx`, `CategoryLookFace.tsx`, `EditFace.tsx`, `TransferFace.tsx`, `WhyFace.tsx`, `BankCorrectionFace.tsx`, `SplitFace.tsx` | What the sheet can hold |
| `screens/LedgerScreen.tsx` | Puts them together. Under 250 lines |

---

## PR 1

### Task 1: One set of rules for both apps

**Files:** Create the nine shared files' missing copies in `frontend/src/lib` and `mobile/src/lib`, with their tests. Modify on the web: `lib/ledgerAddress.ts`, `lib/calendar.ts` (both apps), `pages/dashboard/rupees.ts`, `pages/reportSections/reportFormat.ts`, `components/transactions/StatementReach.tsx`. Modify `scripts/check-shared-client-files.py`, `mobile/src/types/index.ts`, `mobile/src/api/endpoints.ts` (types only).

**Interfaces, produces:**
- `rupees.ts`: `rupees(n)`, `signedRupees(n)`, `exactPaise(n)`, moved from `pages/dashboard/rupees.ts`, which exports them again.
- `calendar.ts` gains `lastDayOf(month: string): string`, moved from `reportFormat.ts`, which exports it again.
- `ledgerView.ts`: `Period`, `LedgerView`, `periodOf`, `datesOf`, `barsDates`, `monthName`, `periodName`, `up`, `filtersOf`, `withoutFilters`, `narrows`, moved from `ledgerAddress.ts`. Only `readView` and `writeView` stay there, and it exports the rest again.
- `statementReach.ts`: `statementReach(period: Period, accounts: Account[], accountId?: string): { text: string; incomplete: boolean } | null`, taken out of `StatementReach.tsx`.
- The other five keep every export they have.
- Phone types: `Transaction.version?: number`; `SummaryFilters`, `CategoryTotal`, `SummaryBucket`, `TransactionSummary`, `SpendingAdjustments`, copied from the web with their comments; `TransactionFilters.needsReview?: boolean`.

- [ ] **Step 1: Write the new tests, in both apps.** `statementReach`: every account on All dates; only those that stop short of a chosen month, with `incomplete: true` and `December is not complete. Statements go up to 28 Dec for HDFC Savings.`; `null` when the month is covered and when no account has a statement; one account only when filtered by it. `lastDayOf('2028-02')` is `2028-02-29`. Copy the web's tests for `ledgerWords`, `summaryBars`, `suggestCategoryLook` and the moved half of `ledgerAddress`, dropping only the `vitest` import. Write tests for `ledgerRow.ts` and `readPayment.ts`, which have none: each `rowWords` case, `isPerson`, `dayHeading` in this year and another; `readPayment` on a second page, missing, and a page that returns nothing new.
- [ ] **Step 2: Run.** Expected: FAIL, modules not found.
- [ ] **Step 3: Move the code on the web**, changing imports only. Expected: the web's existing tests for Transactions, Reports and the dashboard PASS unchanged.
- [ ] **Step 4: Copy to the phone with `cp`** and add all nine to `SHARED`. Run the check with and without `--self-test`. Expected: 17 files the same. `cardInstalment.ts` differs today in one comment naming the other app: reword it to suit both.
- [ ] **Step 5: Run** both type checks and lints, and the tests above in both apps. Expected: PASS. **Commit** `refactor(shared): one set of transaction rules for web and phone`.

### Task 2: The requests the phone is missing

**Files:** Modify `mobile/src/api/endpoints.ts`, `api/errorCodes.ts`. Test `mobile/src/api/transactionTotals.test.ts`.

**Interfaces, produces:** `transactionsApi.summary(filters: SummaryFilters, by: 'month' | 'day')`, `transactionsApi.undoCategory(id)`, `peopleApi.spendingAdjustments()`, `UpdateTransactionPayload.version?: number`, `TXN_CHANGED_SINCE`.

- [ ] **Step 1: Write failing tests** for the exact address, method and parameters of each, matching `frontend/src/api/transactionTotals.test.ts`. **Step 2: Run, FAIL. Step 3: Implement. Step 4: PASS. Step 5: Commit** `feat(mobile): ask the server for totals, undo and shares`.

### Task 3: An edit cannot overwrite a newer one

**Files:** Modify `screens/EditTransactionSheet.tsx`, `EditTransactionSheet.test.tsx`.

- [ ] **Step 1: Write failing tests.**
  - The version of the payment is sent. None is sent when the payment has none (an older server, or a list saved before this update).
  - A 409 with `TXN_CHANGED_SINCE` or `CONFLICT`: the newest values load with `readPayment`, a typed name stays, an untouched note shows the newer text, the message is `This payment changed since you opened it. What you typed is kept. Save again to use it.`, and the next save sends the newer version.
  - The payment is no longer there: `This payment changed since you opened it. Close it and open it again to change it.`
- [ ] **Step 2: Run, FAIL. Step 3: Implement** as the web does: `base` and `typed` kept apart. **Step 4: PASS**, with all 282 lines of today's tests unchanged.
- [ ] **Step 5: Full checks:** both type checks and lints, the full phone and web suites, every `scripts/check-*` CI runs. **Commit** `fix(mobile): an edit no longer overwrites a newer one`, **and open PR 1.**

---

## PR 2

### Task 4: What is shown, and links into it (sections 4.1 and 9)

**Files:** Create `lib/ledgerLink.ts`, `screens/transactions/useLedgerView.ts`, and tests.

**Interfaces:**
- `viewOfLink(link: LedgerDrillThroughFilters): LedgerView`. Every field not in the link is off.
- `useLedgerView(params)` returns `{ view, filters: SummaryFilters | null, categories, arrived: LedgerDrillThroughFilters | null, seed: { text: string; version: number }, setPeriod, setFilter(patch), setSearch(text), clearFilters, showEverything }`. `filters` is null while a category given by name waits for the category list. `seed` refills the search box when the search is not typed here.

- [ ] **Step 1: Write the failing tests.**
  - One for every caller of `navigate('Transactions', …)` in the app, with the filters that caller sends today, comparing what is asked for. List the callers with `grep` and name each test after its screen.
  - A new link drops an earlier search, dates, type, kind, account and amounts. The same `nonce` twice applies once; a new one applies again. `everything` clears all.
  - A link for 1 to 30 September gives the month; a category named but not in the list falls back to no category; while the list loads, `filters` is null.
  - A search from a month looks through all dates, and clearing it puts the month back. A link with both keeps both. Dates chosen during a search are kept after it is cleared.
  - Changing any filter other than the payee keeps the payee.
- [ ] **Step 2: Run, FAIL. Step 3: Implement,** following `useLedgerAddress.ts`, with state in place of the address. **Step 4: PASS. Step 5: Commit** `feat(mobile): one place for what Transactions shows`.

### Task 5: The list and the totals (sections 5, 6 and 10)

**Files:** Create `useLedgerList.ts`, `useLedgerTotals.ts`, tests. Modify `api/queryPersistence.ts`, `lib/prefetchAdjacentScreens.ts`, `lib/ledgerDefaults.ts`. Move `LedgerPageParam`, `ledgerPageRequest`, `getLedgerNextPageParam` and `differsOnlyInKeyword` from `LedgerScreen.tsx` to `lib/ledgerDefaults.ts`.

**Interfaces:**
- `useLedgerList(filters: SummaryFilters | null)` returns `{ rows, loading, old, failed, retry, hasMore, loadingMore, moreFailed, showMore, refreshing, refresh }`. The query key stays `['transactions', { ...DEFAULT_LEDGER_FILTERS, ...filters }]`, so the saved list and Home's prefetch still match. Twenty at a time, as today.
- `totalsQuery(by, filters)` with the key `['transactions', 'summary', by, filters]`, as on the web.
- `useLedgerTotals(view, filters, rows, old)` returns `{ figures, bars, categoryCounts, months, dayTotals: Map<string, SummaryBucket>, failed, retry }`. Dates, by month or day: `barsDates`. Day headings outside a month: from the last row's date to the first's, as `useDayTotals` does on the web.

- [ ] **Step 1: Write the failing tests.**
  - Figures for one filter are never given while another's load, nor while `filters` is null.
  - A day keeps its month's bars, and its figures are the day's.
  - The category list's amounts leave the chosen category out of the filter.
  - The list fails and the totals work; the other way round; `retry` asks only for what failed.
  - Rows stay on screen only when the typed search alone changed. A search that found nothing is not kept. No next page is asked for from kept rows.
  - Opening on All dates with no filter asks for the month totals once, not three times.
  - Saved: the default list and `['transactions','summary','month',{}]`. No filtered list, search or other total is saved. A cache saved by today's app still opens.
- [ ] **Step 2: Run, FAIL. Step 3: Implement. Step 4: PASS,** with `queryPersistence` and `prefetchAdjacentScreens` tests. **Step 5: Commit** `feat(mobile): the server's totals for Transactions`.

### Task 6: The dark card (section 5)

**Files:** Create `SummaryCard.tsx`, `SummaryBars.tsx`, `CountedFace.tsx`, tests.

**Interfaces:** `SummaryCard({ view, totals, categories, accountName, payeeName, onPeriod, onOpenDates, onCategory, onClearFilters, onExplain })`. `SummaryBars({ bars, by, chosen, out, into, colour, onOpen })`.

- [ ] **Step 1: Write the failing tests.**
  - `₹48,210 spent` and `Received ₹92,000`. Money in on: received is the large one and spending is not shown. Money out on: received is not shown.
  - Waiting: a placeholder. Failed: `Couldn't load the totals. Try again.`, no figure. Both are checked for the absence of `₹0`.
  - Top four categories, each with its share of spending as a whole percent, then `3 more`. A share under 1 reads `under 1%`. No share when spending is zero or less. Pressing one filters by it; pressing it again takes it off.
  - Back: a day to its month, a month or range to All dates, with the web's label.
  - A tap anywhere in the chart's height picks the nearest bar with something in it; empty bars are never picked. Arrows go to the next day that has payments and stop at the ends.
  - A screen reader gets one adjustable item that says `Friday, 25 December 2026, ₹379 spent, ₹92,000 received`, moves with increment and decrement, and opens on activate.
  - A cut bar has a gap near the top, and the explanation says so only when one is cut.
  - `What is counted?` lists only the lines that are true, in the web's words, including your part of bills friends paid.
- [ ] **Step 2: Run, FAIL. Step 3: Implement** with `react-native-svg` and `onDark(colorHexFor(...))`. Bars grow once, on opening, not with Reduce Motion. At text size 1.6 and over, figures stack. **Step 4: PASS. Step 5: Commit** `feat(mobile): the Transactions summary card`.

### Task 7: Filters, dates and the list (sections 4.2, 4.3 and 6)

**Files:** Create `FilterChips.tsx`, `FilterSheet.tsx`, `DatesFace.tsx`, `PaymentDay.tsx`, `PaymentRow.tsx`, `ListStates.tsx`, tests. Modify `lib/ledgerRows.ts`.

**Interfaces:**
- `FilterSheet({ open: 'category' | 'account' | 'more' | 'dates' | 'counted' | null, … })`: one `FaceSheet` for all five.
- `PaymentRow({ transaction, category, accountName, share, onOpen, onCategory, onDelete })`, memoised. All three functions keep their identity between renders.
- `buildDayPieces(rows, today)` loses `subtotal`. `rowTitle`, `softenCapitals` and `mergePagesById` do not change. `rowSpokenLabel` uses `rowWords`.

- [ ] **Step 1: Write the failing tests.**
  - Chips: a filter that is on reads as pressed. Account is not there with one account. `3 to sort` is not there at zero, or while one payee is shown. An arrived payee or person shows as a chip with its current name and a cross.
  - Category lists those with payments, biggest first, with amount and count. More: the seven kinds and Any, International, amounts, Check category. `Show 42 payments`, `Show 1 payment`, and `Done` while it counts or fails. Least above most is refused with a message and changes nothing.
  - Dates: All dates, months that have payments by year, From and To. A last date before the first is refused. Neither date can be after tomorrow, as today.
  - Day heading: `Friday, 25 December` with `₹379 spent, ₹92,000 received`; the date alone while totals wait or fail. `Today` and `Yesterday` stay, and turn over at midnight.
  - Row: title, then category and account. `Check category`, `Bank correction`, `Transfer`, `Refund` or `Your share ₹1,000` in the category's place. Whole rupees; out red with a minus, in green with a plus. A person has an icon and no brand is looked up. The tile calls `onCategory` and does not open the payment.
  - Spoken as one sentence, with `Change category` and `Delete` as actions.
  - The share is the amount less the others' part, never below zero. When shares fail to load, the full amount shows and nothing is said about a share.
  - States of section 10, each with its button. `No payments yet` only when every payment was asked for and there is none.
- [ ] **Step 2: Run, FAIL. Step 3: Implement. Step 4: PASS. Step 5: Commit** `feat(mobile): filters, dates and the list for Transactions`.

### Task 8: The new screen

**Files:** Rewrite `screens/LedgerScreen.tsx` and `LedgerScreen.test.tsx`. Delete `components/ledger/` (six parts and their tests), `lib/ledgerFilterTotals.ts` and its test. Modify `scripts/check-reporting-period-labels.py`, `onboarding/tourSteps.ts` and any doc comment that names a deleted file.

- [ ] **Step 1: Go through the 3,046 lines of today's tests** and write, in the PR's description, one line per `describe`: kept, moved to which file, or removed and why. Expected removals: the month card, the phone's own sums, day subtotals, the "Needs review" and "Recurring" row tags (Recurring is told on details), and the old filter sheet. Nothing else goes without being named to the owner.
- [ ] **Step 2: Write the failing tests for the whole screen:** opens on All dates; a link wins; list, card and day headings ask with the same filters; the small bar says `October 2026, Dining` and `₹6,240 spent`, and goes to the top; Android's back button goes up one period first and then leaves the tab, and does nothing while a sheet is open; pull to refresh asks for both; a second tab tap scrolls to the top; the 1.5 second checklist; screenshots blocked.
- [ ] **Step 3: Implement,** still opening today's details, edit, category and transfer windows, so this PR can ship alone. A row's tile opens today's category window.
- [ ] **Step 4: Remove `LedgerScreen.tsx` from `DASHBOARD_SCREENS` and `COMPANION_FILES`:** it no longer shows the Dashboard's figures. Run the check and its self-test.
- [ ] **Step 5: Compare figures.** On the local server with made-up data, the same filters on web and phone must give the same spending, received and words: a linked refund, an unlinked one, a shared bill, a friend's bill, a transfer, a duplicate, a date in the future, and money not yet placed. Write the table into the PR.
- [ ] **Step 6: Measure** scrolling 1,000 payments on the slow Android emulator, this branch against `main`, three runs each. Expected: not slower. If it is, fix it before the PR opens.
- [ ] **Step 7: Look at it** on an iPhone simulator and an Android emulator: small and large phone, both themes, largest text, Reduce Transparency, keyboard open. The first payment must be in the top half of a normal phone.
- [ ] **Step 8: Full checks** as in Task 3. **Commit** `feat(mobile): the new Transactions screen`, **and open PR 2.**

---

## PR 3

### Task 9: One sheet for a payment (section 7)

**Files:** Create `useOpenPayment.ts`, `PaymentSheet.tsx`, `DetailsFace.tsx`, `PayeeHistory.tsx`, `BankFacts.tsx`, tests. Reuse without change: `RefundDetails`, `CountsAsSection`, `CounterpartyChangeRow`, `PayeeJoinPicker`, `PeopleTransactionSection`. Delete `TransactionDetailSheet.tsx`, `TransactionSourceModal.tsx`.

**Interfaces:**
- `useOpenPayment(rows)` returns `{ payment, open, close, update, canStep(by), step(by), removed(id) }`, by the web's rules: kept whole, and replaced by a row only when that row's version is not older.
- `type PaymentFace = 'details' | 'category' | 'scope' | 'look' | 'edit' | 'transfer' | 'why' | 'correction' | 'split'`.
- `PaymentSheet({ payment, face, onFace, … })` built on `FaceSheet`. `faceKey` is the face and the payment's id.

- [ ] **Step 1: Write the failing tests.**
  - Order of section 7. Each button only when it applies: Split by the server's `canSplit`, Transfer on an ordinary payment, `Not a transfer` on a matched one, Ask Fyn on counted spending while Fyn is on.
  - `Is Shopping right for this payment?` with Yes and Choose another, only when it waits for an answer. With no category yet: `Which category is this payment?` and `Choose a category`, with no Yes, or a category called Uncategorized would be made. Yes asks Task 10's question and then saves, as on the web.
  - Exact paise, foreign amount, `Your share`. Bank text and reference in full, each with Copy. Balance, method, card instalment note, repeats. The statement it came from, or that it was deleted. Each fact only when there is one. `Reviewed` and `Categorized` appear nowhere.
  - A refund says which purchase it was for, with its date, and opens it in the same sheet. The list's row says only `Refund`: the server does not send the purchase with a row.
  - The payee's history: count, total and bars from `summary({ payeeOf }, 'month')`. Not there for one payment, no payee, or a failed request. `See all` shows that payee's payments.
  - Previous and next follow the list and stop at its ends. Nothing typed on another face is carried across.
  - It left the list: it stays open. Deleted elsewhere: the sheet closes and the screen says so.
  - Nothing can be pressed, and the sheet cannot be closed, while a delete or `Not a transfer` is running.
  - Delete asks `Delete this payment from Fynora?` with the web's text, naming the account.
- [ ] **Step 2: Run, FAIL. Step 3: Implement. Step 4: PASS,** with every case of today's 521 lines of details tests placed or named as removed. **Step 5: Commit** `feat(mobile): a payment's details in one sheet`.

### Task 10: Changing the category (section 7.1)

**Files:** Create `CategoryFace.tsx`, `ScopeFace.tsx`, `CategoryLookFace.tsx`, `ChangeNote.tsx`, tests. Modify `lib/askCategoryScope.ts`, `components/CategoryPickerModal.tsx`, `CategoryEditSheet.tsx`, `CategoryDeleteSheet.tsx`.

**Interfaces:**
- `scopeQuestion(id, change?): Promise<ScopeQuestion | { scope: CategoryScope | undefined }>`: today's lookups without the alert, where `ScopeQuestion` is `{ kind: 'others'; similar: number; keptByUser: number } | { kind: 'tag'; person: PersonRef; tag: Relationship; filesInto: string }`. `askCategoryScope` uses it and behaves as today for Quick sort, Review and Edit's other callers.
- The bodies of the three category windows become `CategoryList`, `CategoryLookForm` and `CategoryDeleteForm`, used by both the windows and the faces. The windows' other callers do not change.
- `ChangeNote({ change: { text: string; undo?: string } | null, onUndone, onClose })`, drawn by the screen, and by the sheet while it is open. Ten seconds, as on the web. It does not go while a screen reader is on.

- [ ] **Step 1: Write the failing tests.**
  - From the row's tile the sheet opens on the category face, and Back closes it. From details, Back returns to details.
  - `Only this one`, and `All 8, and future ones` with how many keep their own. Closing saves nothing. No other payments: saved without a question. A failed lookup saves as today, sending no scope.
  - The tag question, its Yes, its No, and a tag that could not be taken off.
  - Undo after `Only this one`, not after `All`. After ten minutes: `This change can't be undone any more.` Another failure: `Couldn't undo that. Try again.`
  - The words after saving are the web's (`saved` in `CategoryMenu.tsx`), such as `Saved. Only this payment is now Dining.`
  - Two rows changed quickly: two saves, each named. A failed save keeps the old category and says so. Picking the category it already has closes without saving, unless the payment waits for an answer: then it is confirmed and saved. Today the phone ignores that tap.
  - New category: the name suggests an icon and colour with `suggestCategoryLook`, a chosen one is not changed by more typing, a name already taken is refused, and the new category is used at once. Edit and delete still work from here.
  - Under 360 points wide, or at text 1.3 and over, the tiles are a list.
- [ ] **Step 2: Run, FAIL. Step 3: Implement. Step 4: PASS,** with today's tests for the three windows and `askCategoryScope` unchanged. **Step 5: Commit** `feat(mobile): change a category from the row, with undo`.

### Task 11: Edit (section 7.2)

**Files:** Create `EditFace.tsx`, tests. Delete `EditTransactionSheet.tsx`; its tests move.

- [ ] **Step 1: Write the failing tests.**
  - Order: amount with money in or out, name, date, category, note, tags, `What the bank wrote` with `Changing this can change who the payment is matched to.`
  - Name edits `merchant`; the last field edits `description`. For a person the user has named, the name cannot be typed here and a link opens that person.
  - Save is off with nothing changed, no amount, zero, or an empty bank text. An untouched field is sent as it was; an emptied note is saved as empty.
  - Leaving with a change asks `Leave without saving?`, from the cross, outside, Android's back and the arrows. Not with nothing changed.
  - Task 3's tests for a newer version, and Task 10's question when only the category changed. Two quick presses save once. No reply: the payment is read again before the person is told it failed.
  - On a small phone with the keyboard open, the field and Save are both in sight.
- [ ] **Step 2: Run, FAIL. Step 3: Implement. Step 4: PASS. Step 5: Commit** `feat(mobile): edit a payment in its sheet`.

### Task 12: Transfer (section 7.4)

**Files:** Create `lib/transferMatch.ts`, `TransferFace.tsx`, tests. Delete `MarkTransferModal.tsx`; its tests move.

**Interfaces:** `matchFilters(t: Transaction): TransactionFilters`: the opposite direction, `amountMin` and `amountMax` both the amount, five days each way, 100 rows. `likelyMatches(t, rows): Transaction[]`: not the same account, not already joined, nearest day first.

- [ ] **Step 1: Write the failing tests:** dates across a year's end; nearest first; the same account, joined payments and itself left out, and one waiting for its partner kept; no match says so and leaves the search; two matches show both; choosing shows both sides and saves nothing until `Yes, join them`; a failed save stays on the face; a search's late answer does not replace a newer one.
- [ ] **Step 2: Run, FAIL. Step 3: Implement. Step 4: PASS. Step 5: Commit** `feat(mobile): find the other side of a transfer`.

### Task 13: Why, and bank corrections (sections 7.5 and 7)

**Files:** Create `WhyFace.tsx`, `BankCorrectionFace.tsx`, tests. Modify `LedgerScreen.tsx`. Delete `TransactionExplanationModal.tsx`, `BankCorrectionModal.tsx`; their tests move.

- [ ] **Step 1: Write the failing tests:** reason, evidence and confidence as today, with Change at the bottom; a failed answer says so with Try again; `More choices` on a credit opens what it counts as; a correction shows its history, and accepting it takes it off the details.
- [ ] **Step 2: Run, FAIL. Step 3: Implement. Step 4: PASS.**
- [ ] **Step 5: Prove nothing is left behind:** `grep` finds no import of a deleted file, and on this screen no `AppModal` is open at the same time as the sheet (a test opens every face and counts one `Modal`).
- [ ] **Step 6: Look at every face** on both systems, as in Task 8 Step 7, with VoiceOver's and TalkBack's order checked through the accessibility tree. **Full checks. Commit** `feat(mobile): why a category, in the payment's sheet`, **and open PR 3.**

---

## PR 4

### Task 14: Split in the sheet (section 7.3)

**Files:** Modify `components/people/SplitBillSheet.tsx` and `BillPickerSheet.tsx`, taking out `SplitBillForm` and `BillPickerForm`. Create `SplitFace.tsx`, tests.

**Interfaces:** `SplitBillForm({ transaction, onBusy, onLinkIt })` holds every rule and request there is today. `SplitBillSheet` stays as a thin window around it for the trip screen and Insights.

- [ ] **Step 1: Take the two forms out** with no change in behaviour. Expected: today's tests for both PASS without one line changed.
- [ ] **Step 2: Write the failing tests:** the form is a face with Back; it cannot be left while saving; leaving with something changed asks; `Your share` and `They owe you` are named and right for equal, parts and amount; `Link it` opens the picker as a face; the row's share changes after a save.
- [ ] **Step 3: Run, FAIL. Step 4: Implement. Step 5: PASS,** and the trip screen and Insights still open it. **Commit** `feat(mobile): split a bill in the payment's sheet`.

### Task 15: Quick sort, Add, and the last look (section 8)

**Files:** Modify `LedgerScreen.tsx`, `screens/AddTransactionSheet.tsx`, `onboarding/tourSteps.ts` if its sentence is no longer true. Create `screens/transactions/SortSheet.tsx`, tests.

- [ ] **Step 1: Write the failing tests:** `3 to sort` opens `QuickSortPanel` in a `FaceSheet`; the count uses the preview request, which records nothing as shown; an answer updates the list, card and count; at zero the chip goes and the sheet says it is done; `See all` closes the sheet and narrows the list. Add: every field and check as today, from Transactions and both Home screens.
- [ ] **Step 2: Run, FAIL. Step 3: Implement. Step 4: PASS.**
- [ ] **Step 5: The design's list in section 14, one by one,** each with what was run and what it showed. Repeat Task 8's figure comparison and scroll measurement on the finished screens.
- [ ] **Step 6: Full checks. Commit** `feat(mobile): quick sort and add in the new look`, **and open PR 4.** Say in it that no real phone has been used.

## After the last merge

A store build is the owner's decision. Before one is sent: a real iPhone and a real Android phone, largest text, a screen reader, and a slow connection.
