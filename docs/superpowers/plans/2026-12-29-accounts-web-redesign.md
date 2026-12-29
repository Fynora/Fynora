# Accounts Page (Web) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The owner does not want subagents used for building or checking.

**Goal:** Replace the web Accounts page with the approved design: every balance says where it comes from, a balance nothing ever stated says "not known", and it can be corrected.

**Architecture:** One server rule decides "not known" and every total uses it. The account list gains a few optional fields. The page joins the account list, the Dashboard summary and the statement list; its wording and sums live in files with no screen code.

**Tech Stack:** Spring Boot, Maven, Flyway, Testcontainers; React, TypeScript, Vite, Tailwind, react-query, vitest.

**Spec:** [design](../specs/2026-12-29-accounts-web-redesign-design.md). Section numbers below refer to it. Look: https://claude.ai/artifact/LACLAMBkh5rdjQCMAXomV2 (version 3).

## Global Constraints

- Net worth on this page is the Dashboard summary's figure. The page never adds one up.
- Every new server field is added; none is removed or renamed. Requests from today's web and phone apps keep working.
- No figure is called today's unless it was entered today. Nothing suggests a bank feed.
- Money out stays red and money in stays green. Other colours follow the approved mock-up. Only the shared `glass-page`, `glass-panel`, `glass-bar`, `glass-menu`, `flow-hero` styles are used.
- Prices and plan claims come from `pages/landing/plans.ts` and `useBillingOffers`. No "Free forever".
- Dates stay `YYYY-MM-DD` text and are compared as text. A balance is old after 45 days.
- Text reaches 4.5 to 1 in both themes. Buttons are at least 44 px tall below 768 px.
- Test data is made up. Commit messages carry no AI attribution (CLAUDE.md).
- Run web commands with `npx -y node@22`. Regenerate the API file and both `generated-types.ts` in the commit that changes a DTO.

## Review Focus

1. **Every account is "not known".** Net worth shows "Incomplete" and the count, not a confident ₹0. (Task 7)
2. **Save or Delete is pressed twice quickly.** One request is sent. (Tasks 9 and 10)
3. **The open account is deleted in another tab.** Its panel closes with "This account is no longer here", and nothing keeps retrying. (Task 6)
4. **A balance is typed as `1,00,396.53`, `-500` or `12,50`.** The first two are read; the third is refused, never read as 1,250. (Task 5)
5. **A long name or a 12-digit balance at 390 px.** Nothing is cut off and the page does not scroll sideways. (Task 11)

## Pull requests

| PR | Tasks | Branch | Can ship alone |
|---|---|---|---|
| 1. Server, plus the words today's web needs | 1 to 4 | `feature/accounts-page` (this branch) | Yes, after the production count |
| 2. New page | 5 to 11 | `feature/accounts-page-web`, fresh from `origin/main` | Yes, after PR 1 is live |

The phone gets its own mock-up, design and plan after PR 2.

## Files

Server, under `backend/src/main/java/com/finora/`:

| File | Job |
|---|---|
| `accounts/AmountOwedRule.java` | Which balances are not known, all account types |
| `accounts/BalanceFacts.java` (new) | Where a balance comes from, its date, payments after it |
| `accounts/AccountDto.java`, `AccountService.java` | New fields, version check, repeat key, emptying fields |
| `dto/DashboardSummaryDto.java`, `DashboardRangeSummaryDto.java`, `NetWorthDto.java` | Count of accounts left out |
| `service/NeedsYou.java`, `DashboardService.java`, `FynBalanceLookup.java` | Skip accounts that are not known |

Web, under `frontend/src/`:

| File | Job |
|---|---|
| `lib/accountWords.ts` (new) | Row line, source line, "Incomplete" label, date range, delete wording |
| `lib/accountMonths.ts` (new) | Month bars from statements |
| `pages/accounts/useAccountsPage.ts` (new) | Data, chosen account, address |
| `pages/accounts/NetWorthPanel.tsx`, `AccountList.tsx`, `AccountDetails.tsx`, `BalanceChart.tsx`, `AddAccountDialog.tsx`, `CorrectBalanceDialog.tsx`, `DeleteAccountDialog.tsx`, `PlusOffer.tsx`, `FirstAccount.tsx` (new) | One part each |
| `components/EditAccountDialog.tsx` | Gains the new fields |
| `pages/Accounts.tsx` (new) | Puts the parts together. Target under 200 lines. Replaces `pages/Setup.tsx` |

---

## PR 1: server

### Task 1: One rule for every balance

**Files:** `AmountOwedRule.java`, `DashboardService.java`, `DashboardRangeService.java`, `NetWorthService.java`, `DataExportService.java`, `NeedsYou.java`, `FynBalanceLookup.java`, `GmailReviewService.java`, the three summary DTOs. Tests: `AmountOwedRuleTest`, `UnknownAmountOwedTotalsIT`, `NeedsYouTest`, `NetWorthServiceTest`, `DashboardRangeServiceTest`, and the existing test of `FynBalanceLookup`.

**Interfaces:**
- Produces: `Set<UUID> AmountOwedRule.unknownBalanceIds(UUID userId, Collection<Account> accounts)`, replacing `unknownCardIds`; `boolean isUnknown(Account)`, now for any type; `int accountsWithUnknownBalance` on the three DTOs, for bank accounts and wallets. `cardsWithUnknownAmountOwed` keeps meaning cards only.

- [x] **Step 1: Write failing rule tests.**
  - `unknownWhenNothingStated`: for each of `SAVINGS`, `WALLET`, `CREDIT_CARD`, with no statement and with only `ADDITIVE` ones, the id is returned.
  - `investmentIsNeverUnknown`, `gmailReceiptsIsNeverUnknown` (a `SAVINGS` account named "Gmail receipts").
  - `oldStatementThatSetTheBalanceStaysKnown`: one `ABSOLUTE` or one `UNKNOWN_LEGACY` statement, not returned, for each type.
  - Change `knownWithNoImports` to `unknownWithNoImports`. This is the design's decision, not a broken test.
- [x] **Step 2:** Run `./mvnw -q test -Dtest=AmountOwedRuleTest` in `backend/`. Expected: the new cases fail.
- [x] **Step 3: Implement.** A candidate is any account with `!balanceStated(a)`, not `INVESTMENT`, and not the Gmail bucket. It is unknown unless one of its statements is `ABSOLUTE` or `UNKNOWN_LEGACY`. Move the name constant to `Account.GMAIL_RECEIPTS_NAME` and use it in `GmailReviewService`. Rewrite the class comment, which says the opposite about cards with no statements.
- [x] **Step 4: Write failing tests for the totals** in `UnknownAmountOwedTotalsIT`: a user with one stated account of 50,000, one unstated of 7,000 (added up) and one unstated card. Dashboard, date range and net worth all give 50,000, `accountsWithUnknownBalance == 1` and `cardsWithUnknownAmountOwed == 1`. The export marks both unstated ones as not known.
- [x] **Step 5: Implement.** Count the two groups by type; do not pass `unknown.size()` into the card field.
- [x] **Step 6: Low balance.** Tests `anUnknownBalanceIsNeverLow` in `NeedsYouTest` and for the notifications text. Give `lowBalances` the unknown set and skip its members in both places.
- [x] **Step 7: Ask Fyn.** Tests: an unstated account is not in the rows or the total, and the answer says "The balance of Sample Wallet isn't known, so it isn't in this."; when none is known, the answer says so and gives no amount. Replace the "money in minus money out" sentence.
- [x] **Step 8:** Run the six named test classes and commit: `feat(backend): leave balances nothing stated out of every total`.

One known side effect, kept: a saved net worth can step up when an account with a negative sum leaves the total, and that step can record the "Saved your first ₹10,000" milestone.

**Found while building, and done in this task:** the health score's Emergency Fund part and its card part (migration V400), the second Ask Fyn balance path (`FynGetBalanceTool`), and the staff portal's tag, which said "amount owed not known" for a bank account. An account that has not been saved yet has no answer, so it is never in the set.

### Task 2: Where a balance comes from

**Files:** `accounts/BalanceFacts.java` (new), `AccountDto.java`, `AccountService.java`, `repository/AccountRepository.java`. Test: `backend/src/test/java/com/finora/accounts/BalanceFactsIT.java` (new).

**Interfaces:**
- Consumes: `unknownBalanceIds` (Task 1).
- Produces on `AccountDto`: `String balanceSource` (`STATEMENT`, `TYPED`, `ADDED_UP`, `NOT_KNOWN`; null for investments), `LocalDate balanceAsOf`, `Integer paymentsAfterBalance`, `Integer handTypedPayments`, `Long version`. `create` and `update` also fill `balanceSource`, `balanceAsOf` and `version`.

- [x] **Step 1: Write failing tests**, one account each:
  - Statement ending 2026-11-30 set the balance, then one payment on 2 Dec and one transfer on 3 Dec: `STATEMENT`, `2026-11-30`, 2. A transfer moves the balance, so it counts.
  - The same, plus a row marked `DUPLICATE` and one `SUPERSEDED`: still 2.
  - A statement with no printed dates whose last row is 28 Nov: `2026-11-28`.
  - Typed on 12 Dec with older payments present, then one payment dated 12 Dec added afterwards: `TYPED`, `2026-12-12` in the user's own time zone, 1.
  - Typed on 12 Dec, then a statement ending 31 Dec set it: `STATEMENT`, `2026-12-31`.
  - Only an opening balance: `ADDED_UP`, the last day its statements reach.
  - Nothing stated: `NOT_KNOWN`, null, null.
  - `handTypedPayments` counts `source = MANUAL` rows only, not Gmail or Bank Sync rows.
  - `listingTenAccountsRunsTheSameQueriesAsListingOne`, counted with Hibernate statistics.
- [x] **Step 2: Implement** with one native query per user returning, per account: the setting statement's day (`COALESCE` of its period end and its last row's date), payments after that day, payments dated after `balance_baseline_date` and created after `balance_typed_at`, and hand-typed payments. Rows that are deleted, `DUPLICATE` or `SUPERSEDED` are not counted.
  - The source follows `BalanceCoverage.knownThrough`: the statement when its day is on or after the baseline date, or when there is no baseline; otherwise typed when `balance_typed_at` is set; otherwise added up.
- [x] **Step 3:** Run `BalanceFactsIT`, regenerate the API files, commit: `feat(backend): send where each balance comes from`.

**Decided while building:**
- "Payments after" counts only payments that moved the balance on top of the figure. A payment already on the account when the statement or typed figure replaced the balance is left out, and so are Bank Sync rows, which never move a balance.
- `paymentsAfterBalance` is null for `ADDED_UP` and `NOT_KNOWN`: there is no stated figure to be after.
- The five fields are null in the import result and the data export, which do not look them up.
- `create` now answers `amountOwedKnown=false` for an account made without a balance. It always said true before.
- `create` and `update` flush before answering, so the version sent is the stored one. Task 3 relies on this.

### Task 3: Saving safely

**Files:** `AccountDto.java`, `AccountService.java`, `AccountRepository.java`, `entity/Account.java`, `exception/ErrorCode.java`, migration `V<next>__account_idempotency_key.sql`. Tests: `AccountServiceTest`, `backend/src/test/java/com/finora/accounts/AccountSavingIT.java` (new).

**Interfaces:**
- Produces on `AccountDto.CreateRequest`: `Long version`, `String idempotencyKey` (max 255), `Boolean balanceTyped`, `Boolean clearCreditLimit`, `Boolean clearDueDate`. The existing 11-argument constructor stays. `ErrorCode.ACCOUNT_CHANGED_SINCE_OPENED("ACC_004", CONFLICT, "This account changed since you opened it.")` and `ACCOUNT_KEY_REUSED("ACC_005", CONFLICT, "This request was already used for a different account.")`.

- [x] **Step 1: Write failing tests.**
  - `anOldVersionIsRefusedAndNothingChanges`; `twoSavesAtOnceKeepOne`; `noVersionStillSaves` (today's phone app).
  - `theSameKeyReturnsTheFirstAccount`, also on Free with both places used, which is why the key is checked before the limit; `theSameKeyAfterDeletingReturnsTheFirstAccount`; `theSameKeyForADifferentAccountIsRefused`; `twoAddsAtOnceWithOneKeyMakeOne`.
  - `typedZeroIsKnown` with `balanceTyped: true`; `zeroWithoutTheFlagIsNotKnown` (the accounts the app makes itself); `noBalanceIsNotKnown`.
  - `clearingTheLimitAndDueDateEmptiesThem`; `leavingThemOutKeepsThem`; `blankHolderIsStoredAsNone`.
  - `aBankSyncAccountKeepsItsBankNumberAndIfsc`: an edit that changes one is refused with 400. An edit that sends them unchanged is accepted.
- [x] **Step 2: Implement.** Copy V97 for the column and its index. Copy `TransactionRepository.findByUserIdAndIdempotencyKey`, which is native so that it also sees deleted rows. Read the key after `lockById` and before the limit. Take the migration number from `origin/main` and open branches at that moment. Flush before building the answer, so the version sent is the stored one.
- [x] **Step 3:** Run both classes, regenerate the API files, commit: `feat(backend): safe repeats and stale edits for accounts`.

Decided while building:

- The migration is `V401`. The number is taken again at merge if `main` has moved past it.
- A key is refused with `ACC_005` when any detail of the request differs from the account it made, the balance and whether it was typed included. So a retry after that account's balance or name has changed is refused too, rather than answered with something the person did not ask for.
- Emptying a limit or date wins over a value sent in the same request.
- A blank account holder is stored as none on an edit as well as on adding.

### Task 4: Today's web says "not known", and the production count

**Files:** `frontend/src/types/index.ts`, `lib/amountOwed.ts`, `pages/Setup.tsx`, `pages/dashboard/TodayPart.tsx`, `components/AddAmountOwedDialog.tsx`, `components/investments/NetWorthCard.tsx`, and their tests.

**Interfaces:**
- Produces: `isBalanceUnknown(account: { balanceSource?: string | null; accountType: string; amountOwedKnown?: boolean }): boolean`; `leftOutNote(accounts?: number | null, cards?: number | null): string | null`; `readBalance(raw: string): AmountOwedAnswer`, like `readAmountOwed` but accepting a leading minus.

- [x] **Step 1: Write failing tests.** `leftOutNote(1, 1)` is "Leaves out 1 account and 1 card whose balance isn't known."; `leftOutNote(0, 2)` keeps today's card sentence; `leftOutNote(0, 0)` is null. The Dashboard and today's Accounts page show "Balance not known" with a button for an unstated bank account and no amount.
- [x] **Step 2: Implement.** For a bank account or wallet the same dialog asks "What is the balance today?" and takes a negative. This button matters: today's web page has no other way to enter a balance.
- [x] **Step 3:** Run the web tests, type check and lint. Commit: `feat(frontend): say when a balance is not known`.
- [x] **Step 4: Trace deleting an account that had a transfer** (section 6.5). Add `deletingOneSideOfATransfer` to `AccountsAndDashboardBreaksIT`: two accounts with a matched transfer, one deleted, and the month's income and spending read before and after. Record in the design what it showed. If the totals change, Task 10 adds the line "Transfers to it may start counting as spending", or "as income", as the test shows.
- [x] **Step 5: Production count.** Read only, counts only, no names or amounts. Report to Sid how many accounts and people change from a shown figure to "not known", split by type and by whether the account has any payment. **Do not merge PR 1 before Sid has seen it.**
- [x] **Step 6:** Run the full backend suite and the web suite. Open PR 1.

Decided while building:

- `isAmountOwedUnknown` and `unknownCardsNote` are replaced, not kept beside the new functions.
- The balance box opens the full keyboard on a phone: the number pad has no minus key.
- Today's "Add an account manually" sends `balanceTyped`, or a typed 0 would come back as "not known".
- Step 4 found no change in the totals in either direction, so Task 10 adds no line about transfers.

---

## PR 2: the new page

### Task 5: Words and months

**Files:** `lib/accountWords.ts`, `lib/accountMonths.ts` (new) with tests; `types/index.ts`; `api/endpoints.ts` (`AccountRequest` gains Task 3's fields).

**Interfaces:**
- Produces:
  - `rowLine(a: Account, today: string): { text: string; old: boolean }`
  - `sourceLine(a: Account): string`
  - `incompleteLabel(accounts: number, cards: number): string | null`
  - `datesLine(accounts: Account[], today: string): { recorded: string; oldest: Account | null; ending: string } | null`; `isOld(a: Account, today: string): boolean`
  - `deleteLines(a: Account, matchedElsewhere: boolean): string[]`
  - `monthBars(statements: StatementSummary[], accountType: string, today: string, coverage?: AccountCoverage): MonthBar[]`, with `MonthBar = { month: string; value: number | null; statement: boolean }`

- [x] **Step 1: Write failing tests** with the exact words of 4.1 to 4.3 and 6.5:
  - Rows: "On 30 Nov", "30 Nov + 2 after", "You entered, 12 Dec", "Balance not known", "Pay by 4 Jan". A due date of yesterday is not shown. Another year is written "30 Nov 2025".
  - 45 days is not old; 46 is.
  - `incompleteLabel(1, 1)` is "Incomplete: 1 account and 1 card not known".
  - Months: twelve at most, ending with the newest statement's month; a gap is `{ value: null, statement: false }`; a statement with no balance is `{ value: null, statement: true }`; two in one month use the later; replaced ones are left out; a card uses its total due.
  - `readBalance`: `1,00,396.53` and `-500` are read; `12,50` is invalid.
  - `deleteLines` leaves out each line that is not true: no payments, no statements, none typed by hand.
- [x] **Step 2:** Implement, run, commit: `feat(frontend): words and months for the accounts page`.

Decided while building:

- `datesLine` gives its parts, not one sentence: the approved look makes the oldest account's name a link.
- A balance that was worked out had no row wording. It says "Worked out, 30 Nov".
- "Pay by" is never amber. An old card balance is still named in the net worth line and in its details (`isOld`).
- A statement that printed no dates is placed only when `monthBars` is given the account's coverage (`accountsApi.coverage`). Task 8 passes it for the chart. Without it that month would wrongly look as if it had no statement, so Task 7's small bars have the same limit.
- `deleteLines` holds only the lines that depend on the account. "Nothing changes at your bank." and "This can't be undone." are always shown, so Task 10's window says them itself.

### Task 6: Data and the chosen account

**Files:** `pages/accounts/useAccountsPage.ts` (new) with test; `hooks/useChosenInAddress.ts` (new); `pages/statementHistory/StatementList.tsx` and its test.

**Interfaces:**
- Produces: `useAccountsPage()` returning `{ accounts, summary, statementsFor(id), chosen, choose(id), close(), openedByPerson, refreshAll(), plan }`, where `plan` is `'loading' | 'free' | 'plus'`. Address: `?account=<id>`.

- [x] **Step 1: Write failing tests.** Refresh keeps the account; Back closes a drawer; an unknown id is ignored; a wide screen opens the first account and a narrow one opens none; an account that disappears closes with the message in Review Focus 3; `refreshAll` refreshes accounts, statements and every money figure. Investments are not in `accounts`. A failed plan check counts as `loading`, so no offer is shown.
- [x] **Step 2: Implement**, following `useStatementPage.ts` for the address. Use the query keys `['accounts']`, `['statement-imports']`, `['entitlements']` and the Dashboard's own summary key.
- [x] **Step 3:** Statement History starts its account filter from `?account=<id>`, ignoring an id it does not have. Commit: `feat(frontend): accounts page data`.

Decided while building:

- The address handling is one hook, `useChosenInAddress`, used by Statement History and this page, instead of a second copy.
- `useAccountsPage` also returns what the later tasks need: `status`, `stale`, `retry`, `summaryFailed`, `retrySummary`, `statementsFailed`, `retryStatements`, `wide`, `gone` (Review Focus 3; the page shows the message) and `removed(id)` (Task 10 calls it, then `refreshAll`).
- `statementsFor` answers null until the statements have loaded, and when they could not be.
- On a wide screen, when the open account is gone the first account takes its place and the message stays until another is chosen.
- An account deleted in another tab is noticed on the next refresh: the app does not read lists again when a tab is returned to. So a save or delete that is answered "not found" must call `refreshAll` (Tasks 9 and 10).
- On a wide screen Statement History opens a statement by itself. With `?account=<id>` it now opens that account's newest, or the filter would be cleared at once.

### Task 7: Net worth and the list

**Files:** `NetWorthPanel.tsx`, `AccountList.tsx`, `FirstAccount.tsx`, `pages/Accounts.tsx`, `App.tsx`, with tests.

- [x] **Step 1: Write failing tests.** The figure equals `summary.netWorth` even when the listed balances add up to something else. Lanes use `currentBalance`, `totalAssets - currentBalance` and `totalLiabilities`. A card in credit or an overdrawn account has no bar and keeps its sign. "Incomplete" opens the first account that is not known. All not known: Review Focus 1. "Which bank is this?" can be answered or dismissed and stays dismissed. A failed account list shows "Try again", never the first-time screen. A failed summary leaves the list working and shows no total.
- [x] **Step 2: Implement.** Point `/app/accounts` at the new page, add `accounts` to the `glass` check in `App.tsx`, and keep the tour's `accounts` target. Commit: `feat(frontend): the new accounts page`.

Decided while building:

- "Add account" and "Add an account by hand" are not on the page yet. Task 9 adds both with their window, so no button does nothing. Choosing an account marks its row; its details come in Task 8.
- An account that is not known says "Amount owed not known" on a card, as the mock-up does, not "Balance not known".
- A card in credit says "₹50 in credit", in its row and its lane. A minus would read as money owed, which is how the lane writes what is owed.
- When every balance is not known and there are no investments, net worth says "Not known" (Review Focus 1). A lane with nothing known says the same.
- The "showing what was last loaded" line also covers a net worth that could not be refreshed.
- Bars are kept out of the reach of a finger below 768 px, so the Investments link is only in the menu there.
- The month bars end with the newest statement (Task 5), so an old account has no dashed bars after it. Its amber date says it is old.

### Task 8: Details and chart

**Files:** `AccountDetails.tsx`, `BalanceChart.tsx`, with tests; `pages/statementHistory/DetailsFrame.tsx` (takes its label as a prop, default unchanged).

- [x] **Step 1: Write failing tests.** The five source sentences of 4.3. No chart under three known months. Each bar's month and amount can be read by a screen reader. Statements failing to load removes the chart and says so. "Statements" links to `/app/statements?account=<id>`; "Import a statement" links to `/app/import`. Focus returns to the row on close.
- [x] **Step 2: Implement.** "Transactions" links to `/app/transactions?account=<id>` only if `lib/ledgerAddress.ts` is on `main` by then; otherwise the button is left out and added by a small PR after that work merges. Commit: `feat(frontend): account details`.

Decided while building:

- `lib/ledgerAddress.ts` is on `main`, so "Transactions" opens that account's payments. A link with nothing behind it is left out: no "Transactions" at 0 and no "Statements" at 0.
- "Edit details" opens today's window (name and bank) and "Enter the balance" today's window for a balance that is not known. Task 9 replaces both, adds "Correct the balance" and makes the credit limit editable. "Delete account" comes in Task 10.
- The mock-up says "the limit you entered". An import can also read the limit from the statement, so the page says only "10% of the ₹1,50,000 limit".
- The note on an old balance gives the balance's own date. The mock-up says "Your newest statement here ends on", which is wrong when a later statement printed no balance or the balance was typed.
- An account whose statements don't show its balance is told so, and is not asked for another statement.
- A month covered whole by a longer statement says that, and does not offer the import (`MonthBar.inside`).
- When a statement printed no dates, the chart waits for the coverage report. If that fails, the chart gives way to the "couldn't load" line, so no month is wrongly called missing.
- Bank Sync accounts are not offered the import, which refuses them, unless their sync has stopped working.
- The two windows moved up a layer (`z-40`): they opened behind the drawer.

### Task 9: Add, edit, correct

**Files:** `AddAccountDialog.tsx`, `CorrectBalanceDialog.tsx`, `components/EditAccountDialog.tsx`, with tests.

- [x] **Step 1: Write failing tests.**
  - Add: no bank is chosen beforehand; changing the type keeps the text; an unreadable amount keeps the window open; an empty balance sends none; a typed 0 sends `balanceTyped: true`; same bank, type and last four digits asks first and can still add; every try from one opening sends the same key; two quick presses send one request.
  - Edit: the warning appears only when the bank, number, IFSC or holder changed; emptying the limit sends `clearCreditLimit: true`; Bank Sync fields are locked with the reason; the version is sent.
  - Correct: starts with the present figure, or empty when not known. On `ACC_004` all three keep what was typed, show the present figures and ask to try again.
- [x] **Step 2:** Implement with the approved words, delete `AddAmountOwedDialog` only if nothing else uses it, and commit: `feat(frontend): add, edit and correct an account`.

Decided while building:

- `AddAmountOwedDialog` stays: the Dashboard still opens it. The new Accounts page uses `CorrectBalanceDialog` for a balance that is not known too.
- The three windows share `components/AccountWindow.tsx` (frame, fields, buttons, messages) and `lib/accountForm.ts` (reading what was typed, and what a refused save means).
- Edit sends only what changed. After a change made somewhere else it takes the rest from the account as it is now, so saving undoes nothing, and names each field that both sides changed.
- A key refused with `ACC_005` means the first try did add the account. The window says so and reads the accounts again; it never sends a new key by itself, which could add a second account.
- A window closed after a try that got no answer also reads the accounts again.
- Save with an empty name is no longer switched off: it says "Enter a name."
- The mock-up said the "Pay by" date goes away once it has passed. The details show it as "Payment was due", so the line now says "Statements don't update these two, so change them here."
- A card's balance may be typed with a minus, for one in credit, and the window says what that means.
- "Add account" on Free with both places used shows the server's refusal for now. The Plus window is Task 10.

### Task 10: Delete and Plus

**Files:** `DeleteAccountDialog.tsx`, `PlusOffer.tsx`, with tests; `pages/dashboard/NeedsYou.tsx`.

- [x] **Step 1: Write failing tests.**
  - Delete shows only true lines, plus the transfer line if Task 4 found it is needed. After deleting, the next account opens and every figure refreshes. Two quick presses send one request.
  - Plus: hidden for `plus` and `loading`, on the first-time screen, and for Free with one account. Shown at 2 of 2 below the list and in "Add account". Five accounts on Free say "5 accounts. Free adds up to 2." The server's `ENTITLEMENT_002` opens the same window. The price is read from `plans.ts`, and a running offer replaces it.
  - "Open card" and "Open account" on the Dashboard open that account when there is one.
- [x] **Step 2: Implement.** The Dashboard row already carries the id (`NeedsYouAction.targetId`); link to `/app/accounts?account=<targetId>` when `count` is 1 and it is set. Commit: `feat(frontend): delete an account and the Plus offer`.

Decided while building:

- The server does not say whether anything in an account is matched with another one. The line reads "Any refunds or card payments matched with your other accounts lose that match.", which is true either way. It shows when the account has transactions and there is another account.
- A delete answered "not found" counts as done: another tab did it, or a first try whose reply was lost.
- After a delete the page says "<name> was deleted from Fynora." until something else is opened. It takes the focus on a wide screen; on a narrow one the drawer of the next account keeps it.
- "2 of 2 accounts on the Free plan" is left out for someone with more than two. Their window is titled "Add another account with Plus", since theirs is not a third.
- An offer is shown with `offerHeadline`, the public site's own words for it, so its terms read the same everywhere.
- While the plan is not known "Add account" opens as usual, and the server's refusal opens the Plus window.
- The number of places on Free is Billing's `FREE_ACCOUNT_LIMIT` in `billingStatus.ts`, so the web has it once.
- `useAccountsPage` opens the next account at once after a delete. The list loses the deleted one a moment before the address names the next, and the drawer closed and opened again in between.

### Review of Tasks 5 to 10 (2026-12-29)

Each fault below was shown by a failing test first, then fixed.

- After "This account changed while the window was open", the accounts were taken from a copy up to 30 seconds old, so saving again was refused again. They are now always read from the server.
- A save, a correction, an add or a delete that got no answer (or a 5xx answer) may have gone through. Closing its window now reads the page again. Before, only adding tried to, from the same old copy.
- A correction whose first answer was lost, saved again, counts as saved when the account already has that figure as typed today.
- On a narrow screen "… was deleted from Fynora." was on the page behind the next account's drawer. It is now said in the drawer.
- Someone who got Plus elsewhere since the page was opened was still offered Plus. "Add account" now asks for the plan again, and the window turns into the one for adding.
- A change to an account also refreshes the timeline, the year's summary, the import page's history, transfer choices, joined payees and the two learning reports.

### Task 11: Remove the old page and check it for real

- [x] **Step 1:** Delete `pages/Setup.tsx`. Move each check in `Setup.test.tsx` that still applies to the new tests, and list in the PR any that was dropped and why.
- [x] **Step 2:** Run the full web suite, type check, lint and build.
- [x] **Step 3:** Run the app against a local server with made-up accounts. Look at it at 1440, 1024, 768 and 390 px, light and dark. Go through it by keyboard. Compare with the mock-up. Check Review Focus 5.
- [x] **Step 4:** Check net worth is the same on Accounts and the Dashboard for the same data, before and after an edit.
- [x] **Step 5:** Check it in Safari. A real phone browser and a screen reader stay on the list for Sid if they cannot be done here.
- [x] **Step 6:** Open PR 2 with pictures.

Found while checking on a real server (2026-12-29 and 30):

- The server gave the accounts in no order of its own, and Postgres moves an edited row, so the account just edited jumped down the list and a wide screen could then open another one. `AccountService.listForUser` now keeps the order they were made in.
- Every old test's rule is in a new test. Three had none until this task and got one: narrowing the bank list, a refused save in the edit window, and not asking "Which bank?" of a Bank Sync account. The account number is no longer hidden behind a toggle: the page shows the last four digits only.
- The page was opened in Chrome's and Safari's engines. The Safari app, a real phone and a screen reader were not used.
- With only accounts that are not known left, the Dashboard says ₹0 with a note and this page gives no figure, as designed in Task 7.
