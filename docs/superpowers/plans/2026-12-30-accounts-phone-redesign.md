# Accounts Screen (Phone) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The owner does not want subagents, for building or for reviewing.

**Goal:** Replace the phone's Accounts screen with the approved design, and stop the phone showing a figure for any balance that is not known.

**Architecture:** The web's rule files are shared word for word, and the repository check keeps them the same. One hook holds the data and which account is open. One sheet shows one of seven faces. The server does not change.

**Tech Stack:** Expo and React Native, TypeScript, react-query, React Navigation, jest with React Native Testing Library.

**Spec:** [design](../specs/2026-12-30-accounts-phone-redesign-design.md). Section numbers refer to it. The web's words and checks: [web design](../specs/2026-12-29-accounts-web-redesign-design.md) and `frontend/src/pages/accounts/`. Mock-up: https://claude.ai/artifact/QKNyATeCqpVgfD9F9D1Cp2

## Global Constraints

- Net worth and its parts are the server's figures. The phone never adds up a total.
- A balance that is not known is never shown as a figure, on any screen.
- Words are the web's, letter for letter, except where the design says otherwise.
- Every new field in the phone's types is optional. The screen works with an older server.
- No modal opens from inside the sheet. Only `AppAlert` may show above it.
- No Plus price or button on an iPhone while `IOS_PURCHASES_ENABLED` is false.
- Buttons are at least 44 pt, by size or `hitSlop`. No fixed text heights. Lists scroll with `TabScrollView`.
- `usePreventScreenCapture` stays on this screen. No account detail goes to logs or monitoring.
- Dates stay `YYYY-MM-DD` text and are compared as text.
- Test data is made up. Commit messages carry no AI attribution (CLAUDE.md).
- Run phone commands from `mobile/` with Node 22: `npx -y node@22 ...`. Jest needs `NODE_OPTIONS=--experimental-vm-modules`.

## Review Focus

1. **The reply to "Add account" is lost and the person presses again.** One account, not two. If they closed the form instead, the list is read again. (Task 9)
2. **The account changes on the web while a form is open here.** Nothing is saved, the typed text stays, and the next save uses the new version. (Task 8)
3. **The open account is deleted on the web.** The sheet closes and the screen says so. It never shows another account in its place, and a form open on it closes with that message, not without a word. (Tasks 5 and 8)
4. **The plan fails to load on Free with two accounts.** No offer shows, adding is allowed, and the server's refusal opens the Plus face. (Task 9)
5. **"Add it" on Home is pressed twice for the same account,** with the Accounts screen still open underneath. It opens both times. (Task 10)

## Pull requests

| PR | Tasks | Branch | Can ship alone |
|---|---|---|---|
| 1. Rules and "not known" | 1 to 3 | `feature/accounts-page-phone` | Yes. Today's screens stop showing unknown figures |
| 2. The screen | 4 to 11 | `feature/accounts-page-phone-screen`, fresh from `origin/main` after PR 1 merges | Yes |

The design and this plan go in PR 1. Before each push, check the repository's visibility: when private, the PR needs the `full-ci` label (CLAUDE.md). Merging needs the owner's word.

## Files

| File in `mobile/src` | Holds |
|---|---|
| `lib/calendar.ts` | Shared: dates and months in words. New in both apps |
| `lib/amountOwed.ts`, `accountWords.ts`, `accountMonths.ts`, `accountForm.ts` | Shared: the web's rules |
| `test/accountData.ts` | Made-up accounts, from the web's file |
| `components/sheet/FaceSheet.tsx`, `components/sheet/SheetParts.tsx` | The sheet's frame and small parts, taken out of Statement History |
| `lib/plusPrice.ts` | Whether Plus is sold here, and its monthly price |
| `screens/accounts/useAccountsScreen.ts` | Data, order, which account is open |
| `screens/accounts/useAccountForm.ts` | Saving: one request at a time, lost replies, leaving with something typed |
| `screens/accounts/NetWorthCard.tsx`, `AccountRows.tsx`, `FirstAccount.tsx`, `PlusOffer.tsx` | The parts of the screen |
| `screens/accounts/AccountSheet.tsx` | Which face shows, its title, back and close |
| `screens/accounts/DetailsFace.tsx`, `BalanceChart.tsx`, `EditFace.tsx`, `BalanceFace.tsx`, `AddFace.tsx`, `PlusFace.tsx` | What the sheet can hold |
| `screens/AccountsScreen.tsx` | Puts them together. Under 200 lines |

---

## PR 1

### Task 1: One set of date words and one "not known" rule

**Files:** Create `lib/calendar.ts` and `lib/calendar.test.ts` in both apps. Modify in `frontend/src`: `utils/date.ts`, `lib/people.ts`, `lib/statementMonths.ts`, `lib/ledgerAddress.ts`. Modify `lib/amountOwed.ts` in both, and `scripts/check-shared-client-files.py`.

**Interfaces, produces:** `calendar.ts` exports `withSep`, `formatDate(value, options?)`, `dayMonth(date)`, `daysBetween(from, to)`, `longMonth(month, withYear?)`, `monthsBetween(first, last)`: the web's functions, moved and not rewritten. `amountOwed.ts` gains on the phone `readBalance`, `isBalanceUnknown`, `leftOutNote`.

- [x] **Step 1: Write `calendar.test.ts`** with the web's existing cases for these six functions, and `daysBetween` over 29 February 2028. Run it in both apps. Expected: FAIL, module not found.
- [x] **Step 2: Move the six functions on the web.** The four old files export them again from `calendar.ts` (`export { formatDate, withSep } from '../lib/calendar'`), so no other web file changes.
- [x] **Step 3: Copy `calendar.ts` to the phone.** The phone's own `format.ts` and `personSummary.ts` stay as they are.
- [x] **Step 4: Make `amountOwed.ts` one file.** Take the web's, with the two comments that name a side reworded to suit both. The phone's `isAmountOwedUnknown` and `unknownCardsNote` stay in a second file, `lib/amountOwedOld.ts`, until Task 3 removes it.
- [x] **Step 5: Add `amountOwed.ts` and `calendar.ts` to `SHARED`.** Run the check with and without `--self-test`. Expected: 5 files the same.
- [x] **Step 6: Run** both type checks, the web tests that import the four changed files, and the phone's `calendar` and `amountOwed` tests. Expected: PASS. **Commit** `refactor(shared): one set of date words and balance rules`.

### Task 2: The account rules on the phone

**Files:** Create `lib/accountWords.ts`, `lib/accountMonths.ts`, `lib/accountForm.ts`, their tests, `test/accountData.ts`. Modify `types/index.ts`, `api/endpoints.ts`, `api/errorCodes.ts`, the check script, and the same three rule files on the web (imports only).

**Interfaces, produces:** every export of the three web files, unchanged.

- [x] **Step 1: Bring the tests over**, dropping only the `vitest` import. `accountForm.ts` has no test of its own on the web: write one, for both apps, covering `onlyLastFour` (a full pasted number), `maskedNumber`, `digitsProblem`, `ifscProblem`, `mayHaveGoneThrough` (no reply, 503, 409) and `afterFailedSave` (changed, gone, list also fails). Run. Expected on the phone: FAIL, module not found.
- [x] **Step 2: Add the fields**, with the web's comments.
  - `Account`: `aaSyncStale?: boolean`, `balanceSource?`, `balanceAsOf?`, `paymentsAfterBalance?`, `handTypedPayments?`, `version?`.
  - `DashboardSummary` and `NetWorthData`: `accountsWithUnknownBalance?: number`.
  - `AccountRequest`: `balanceTyped?`, `version?`, `idempotencyKey?`, `clearCreditLimit?`, `clearDueDate?`.
  - `errorCodes.ts`: `NOT_FOUND`, `CONFLICT`, `ACCOUNT_CHANGED_SINCE`, `ACCOUNT_KEY_REUSED`.
- [x] **Step 3: Point the web files at `./calendar`, then copy them with `cp`.** Add all three to `SHARED`. Expected: PASS in both apps, type checks clean, 8 files the same. A trial on 2026-12-30 did this: all four rule files compiled on the phone, and the 67 tests for words, months and amounts passed there.
- [x] **Step 4: Commit** `feat(mobile): bring over the web's account rules`.

### Task 3: "Not known" on every phone screen (section 7)

**Files:** Modify `components/moneyFlow/TodayPart.tsx`, `screens/import/ImportScreen.tsx`, `components/investments/NetWorthCard.tsx`, `components/dashboard/AccountsCard.tsx`, `screens/ClassicDashboardScreen.tsx`, `screens/AccountsScreen.tsx`, `screens/AccountFormSheet.tsx`, and their tests. Delete `lib/amountOwedOld.ts`.

- [x] **Step 1: Write the failing tests**, each with a savings account, a wallet and a card that are `NOT_KNOWN`, holding a balance of 4321 that must appear nowhere.
  - Home: `Balance not known` for the first two, and `Amount owed not known` with `Add it` for the card, as today. The note reads `Leaves out 2 accounts and 1 card whose balance isn't known.`
  - Import's account list: `Balance not known`.
  - Investments: the same note. Older Home: the note under "Total balance", also in what a screen reader hears.
  - Today's Accounts screen and its edit form: no figure, and the balance field starts empty.
  - A typed 0 shows ₹0. An older server's card with `amountOwedKnown: false` stays not known.
- [x] **Step 2: Run, FAIL. Step 3: Implement** with `isBalanceUnknown` and `leftOutNote`. **Step 4: PASS.** `grep -rn "isAmountOwedUnknown\|unknownCardsNote" mobile/src` finds nothing.
- [x] **Step 5: Full checks:** both type checks and lints, the full phone suite, the full web suite, every `scripts/check-*` that CI runs. **Commit** `fix(mobile): never show a balance that isn't known`, **and open PR 1.**

---

## PR 2

### Task 4: One sheet for both screens

**Files:** Create `components/sheet/FaceSheet.tsx` and its test. Move `screens/statementHistory/SheetParts.tsx` to `components/sheet/`. Modify `StatementSheet.tsx` and the files that import the parts.

**Interfaces, produces:** `FaceSheet({ open, heading, spokenHeading?, sub?, spokenSub?, faceKey, busy, back, onClose, onClosed, actions?, testID, children })`. `back: (() => void) | null`. `faceKey` changing moves focus to the title. `actions` is what stands left of Close (Statement History's two arrows).

- [x] **Step 1: Write the failing tests:** one modal; Android's back uses `back`, then `onClose`; backdrop and Close do nothing while `busy`; the sheet stays up until it has slid away; `onClosed` comes once, after `SHEET_CLOSE_MS`; at font scale 1.6 the buttons are over the title.
- [x] **Step 2: FAIL. Step 3: Implement** by moving the frame out of `StatementSheet`. **Step 4: PASS**, with every existing Statement History test unchanged except import paths. **Step 5: Commit** `refactor(mobile): share the sheet's frame`.

**Decided while building:** `FaceSheet` draws what it is given while it slides away; the screen keeps the last content, as `StatementSheet` does. A frozen copy would not hear that the sheet is closing, and would go on loading a statement that was just deleted. The Accounts sheet (tasks 6 to 9) has to keep its own.

### Task 5: The data and what is open

**Files:** Create `screens/accounts/useAccountsScreen.ts` and its test.

**Interfaces, produces:** `useAccountsScreen()` returning `status: 'loading' | 'ready' | 'failed'`, `stale`, `retry()`, `refreshing`, `refresh()`, `accounts` (money first, then cards; no investments), `holdings: number`, `summary`, `summaryFailed`, `statementsFor(id): StatementSummary[] | null`, `statementsFailed`, `plan: 'loading' | 'free' | 'plus'`, `full: boolean`, `readPlanAgain()`, `open: Account | null`, `choose(id)`, `close()`, `gone`, `added(account)`, `removed(id)`, `refreshAll()`.

Query keys are the ones in use: `accounts`, `dashboard-summary`, `statement-imports`, `entitlements`. `refreshAll` is `invalidateFinancialData`.

- [x] **Step 1: Write the failing tests.**
  - Order and `holdings`. No connection and nothing saved gives `failed`, not loading for ever. A refresh that fails keeps the list and sets `stale`.
  - The open account disappears from a refreshed list: `open` is null and `gone` is true. After `removed`, `gone` stays false and nothing else opens.
  - `choose` for an id not yet in the list opens once the list has it; if the loaded list lacks it, `gone` is true.
  - `full` only when the plan is known to be Free and there are two or more. A failed plan is `loading`.
- [x] **Step 2: FAIL. Step 3: Implement**, storing the id and not the account. **Step 4: PASS. Step 5: Commit** `feat(mobile): load accounts with their net worth`.

**Decided while building:** `added` and `removed` also refresh everything, so callers do not call `refreshAll` after them. They drop a read of the accounts that is already on its way, which would bring a deleted account back or close a new one as gone. An account that was asked for but never seen is called gone only by a list that is up to date, not by a saved or failed one.

### Task 6: Net worth and the rows

**Files:** Create `NetWorthCard.tsx`, `AccountRows.tsx`, `FirstAccount.tsx`, tests. Modify `components/skeletons/ScreenSkeletons.tsx` (`AccountsSkeleton`: dark card, two groups of three rows).

**Interfaces:** `NetWorthCard({ accounts, summary, holdings, failed, today, onChoose, onRetry })`. `AccountRows({ accounts, today, asks(a), onOpen(id, from: View | null), onChooseBank(a), onDontAsk(a) })`.

- [x] **Step 1: Write the failing tests.**
  - Net worth, against the web's `NetWorthPanel` cases: the total, three lanes, no lane for a kind the person does not have, `Incomplete: 1 account and 1 card not known` opening the first unknown, the dates line and its link, `Not known` with nothing known, an overdrawn total, and a failed total saying `We couldn't load your net worth.` with no sum in its place. Bars are hidden from a screen reader.
  - Rows, against the web's `AccountList` cases: two groups with counts, the line and amber date from `rowLine`, `in credit`, no figure when not known. Each row is one button that says `ending 4821` and no `••`. At font scale 1.6 the balance is under the name.
  - "Which bank is this?" under its row; `Don't ask again` stays answered after reopening, through `useWhichBankPrompt`.
  - `FirstAccount`: the web's words, `Import a statement`, `Add an account by hand`.
- [x] **Step 2: FAIL. Step 3: Implement** with `HeroPanel`, `Card`, `BankLogo`. **Step 4: PASS. Step 5: Commit** `feat(mobile): list accounts with where each balance comes from`.

**Decided while building:**
- The oldest account's name is a button on a line of its own ("Joint is the oldest."). A link inside a sentence is too small to press and a screen reader cannot reach it.
- "Which bank is this?" has the approved mock-up's words. Its buttons are spoken with the account's name, as on the web.
- Below font scale 1.6 a balance with no room beside the name also goes under it. This wrapping was not seen on a device; task 11 checks it.
- The loading shape uses `NetWorthWaiting` from `NetWorthCard.tsx`, so the card and its placeholder have one shape.

### Task 7: The details and the chart

**Files:** Create `AccountSheet.tsx`, `DetailsFace.tsx`, `BalanceChart.tsx`, tests.

**Interfaces:** `type Face = 'details' | 'bank' | 'edit' | 'balance' | 'add' | 'hand' | 'plus'`. `AccountSheet({ screen, face, onFace, onClosed })`, where faces from `add` on need no open account.

- [x] **Step 1: Write the failing tests** against the web's `AccountDetails` and `BalanceChart` cases.
  - The order of section 5; not known puts what to do first; old balance note; limit bar; facts only when known, IFSC with Copy; a Bank Sync account has no import button unless `aaSyncStale`; "386 transactions" passes `accountId`, `label` and a new `nonce`; "Statements" passes `accountId`; both use `trackNavigation`.
  - Chart: none under three known months; the newest known month is chosen; pressing a dashed month says no statement ends in it; an overdrawn month. For a screen reader it is one adjustable item, stepping month by month and stopping at the ends.
  - Statements failing: `We couldn't load your statements, so there's no chart.` with `Try again`. One with no printed dates asks for coverage; the chart waits for it.
- [x] **Step 2: FAIL. Step 3: Implement.** Each column's whole height is pressable. **Step 4: PASS. Step 5: Commit** `feat(mobile): open an account in one sheet`.

**Decided while building:**
- `AccountSheet` also takes `asks`, `today` and `onDelete`. Task 10 fills in what `onDelete` does.
- The faces of tasks 8 and 9 have a way back to the details but nothing in them yet.
- `Statements` in `navigation/types.ts` and `accountId` in `observe.ts` came here from task 10, because the "Statements" button needs them. Statement History does not read `accountId` until task 10.
- "Copy" beside the IFSC changes to "Copied" in place. An empty line kept for that word would leave a gap.
- With no connection, a chart that needs coverage says it could not load. It would otherwise wait for ever.
- `FaceSheet` gained `leading` for the bank's logo, and Statement History's plain rows moved to `QuietButton`, which both screens use.
- The layout was not seen on a device; task 11 checks it.

### Task 8: Edit, which bank, and correct the balance

**Files:** Create `useAccountForm.ts`, `EditFace.tsx`, `BalanceFace.tsx`, tests.

**Interfaces, produces:** `useAccountForm({ dirty, onUnsure })` returning `busy`, `problem`, `setProblem`, `run(send): Promise<void>`, `leave(then)`. `run` allows one request at a time, gives the haptics and calls `reportTransportFailure`. `leave` asks `Leave without saving?` with `Keep editing` and `Leave` when `dirty`. After a try with no answer, leaving calls `onUnsure`, which refreshes.

- [x] **Step 1: Write the failing tests** against the web's `EditAccountDialog` and `CorrectBalanceDialog` cases.
  - Edit: only changed fields and the version are sent; `Clear` on limit and due date sends `clearCreditLimit` and `clearDueDate`; the warning appears once a matching detail changes; Bank Sync locks bank, digits and IFSC; the type is not offered; the first field with a problem gets the focus.
  - Which bank: only the bank; "Other bank" chosen again is an answer and sends nothing; closing without choosing keeps asking.
  - Correct: starts with the present figure, or empty when not known; `1,00,396.53`, `0`, a comma as a decimal mark refused; the overdrawn switch sends a minus and starts on for an overdrawn account; a card's switch reads `The bank owes me`; 0 with the switch on sends 0, never -0; the line about older and newer statements.
  - Changed elsewhere (`ACC_004`): nothing saved, the web's message, typed text kept, next save sends the new version. The same change already made counts as saved. Account gone: says so.
  - A refresh finds the account gone while a form is open: the sheet closes and `This account is no longer here.` shows.
  - Back, Close, backdrop and Android's back all go through `leave`; all are off while busy; two quick presses send one request.
- [x] **Step 2: FAIL. Step 3: Implement** with `TextField`, `DateField`, `BankField` and `afterFailedSave`. **Step 4: PASS. Step 5: Commit** `feat(mobile): edit accounts and correct balances safely`.

**Decided while building:**
- The form's state is held by the sheet, not by the form in it: `useAccountForm(key, onUnsure)`, with `setDirty` and `useDraft`. A locked app empties an open sheet, and people leave this one to read the figure in their bank app.
- `run(context, send, failed)`: `failed` turns a refusal into words, or into null when it was saved after all. Task 9 gives it its own.
- `EditFace` with `bankOnly` is the "Which bank is this?" form, as on the web. No bank is chosen beforehand, so `Save` is off until one is.
- `useAccountsScreen` gained `saved(account)`. The details show the new figures at once, and a second edit has the new version. The answer to a save does not hold the import counts, so those stay as they were.
- `AccountSheet` also takes `onAnswered(accountId)`. The screen (task 11) gives it `markDone`.
- An unreadable balance says `turn on the switch below` where the web says to put a minus in front. A typed minus is refused.
- A wallet has no overdrawn switch, unless Fynora has it below zero. It would lose its minus otherwise.
- Titles are the approved look's, with the account's name under them. A wallet's fields are the web's (`Bank`, last 4 digits, holder), not the mock-up's `Company`.
- What Bank Sync set is shown as text, not as a field that is off.
- Nothing can be typed while it saves: it would be lost.
- An account that is gone closes the sheet without a question. `This account is no longer here.` is the screen's own line, so it comes in task 11.
- `TextField` gained `onClear` and `ref`, and its error is no longer cut at two lines. `BankField`'s links are 44 pt to press.

### Task 9: Add an account, and Plus

**Files:** Create `AddFace.tsx`, `PlusFace.tsx`, `PlusOffer.tsx`, `lib/plusPrice.ts`, tests. Modify `SubscriptionScreen.tsx` and `components/billing/PlusOffer.tsx` to use `plusPrice.ts`.

**Interfaces, produces:** `SELLS_PLUS: boolean` (Android, or iPhone with purchases on). `usePlusPrice(): { amount: string; text: string; label: string | null }`, the Plan screen's own list price or first-month offer.

- [x] **Step 1: Write the failing tests** against the web's `AddAccountDialog` and `PlusOffer` cases.
  - The choice; by hand; changing type keeps what was typed and sends only what the type has; an empty balance sends none; a typed 0 sends `balance: 0, balanceTyped: true`; bank needed except for a wallet; a hidden problem opens "More details"; the "already have" question and `Add a second one`; no Investment type.
  - One `idempotencyKey` per opening, the same on a retry, a new one next time. `ACC_005` gives the web's message and reads the list again.
  - After adding, the new account opens.
  - `ENTITLEMENT_002` opens the Plus face. Free with two used opens it from "Add account" straight away, and the plan is read again; if Plus was bought meanwhile, the choice shows instead.
  - Android: price and `See Plus`. iPhone with purchases off: `Free holds two accounts`, that statements can still go into those two, no `₹` and no `See Plus` anywhere on the screen. No yearly price on either.
  - `PlusOffer` shows only when `full` and `SELLS_PLUS`. Five accounts: `5 accounts. Free adds up to 2.`
- [x] **Step 2: FAIL. Step 3: Implement. Step 4: PASS**, with the Plan screen's tests unchanged. **Step 5: Commit** `feat(mobile): add accounts by hand with their bank, and offer Plus`.

**Decided while building:**
- Files: the choice is `AddFace.tsx`, the form `HandFace.tsx`, and the card and the face for Plus share `PlusOffer.tsx`, as on the web. All tests are in `AddAccount.test.tsx`, on the real `useAccountsScreen`.
- `sellsPlus()` is a function, not a constant, so the Plan screen's tests stay as they are. `usePlusPrice()` also gives `then`, the price after a first-month offer.
- `AccountSheet` is open while an account is, or while `face` is `add`, `hand` or `plus`. Those end with `onFace('details')`. To start adding, the screen (task 11) only sets `face`: the sheet decides about Plus itself.
- Whether Free is full is decided once, when the sheet opens. A second place taken somewhere else must not remove a half-filled form.
- The last 4 digits are on the form itself (design, section 6), not under "More details" as on the web, with the web's sentence about matching below them.
- `Back` from the form goes to the choice, unless the form was opened by itself.
- The bank list starts closed (`BankField` gained `startClosed` and `label`). A missing bank is also said beside the button, as a list takes no focus.
- The key is made inside the guarded request. Made before it, a fast second press replaced the key that had been sent, and a retry could have added the account twice.
- On an iPhone that sells nothing there is no list of what Plus adds and no "Not now": only how many Free holds, and that statements can still go in.
- After `ACC_005` nothing is lost by closing, so it does not ask.

### Task 10: Delete, and the ways in and out

**Files:** Modify `AccountSheet.tsx`, `navigation/types.ts`, `components/moneyFlow/useDashboardLinks.ts`, `TodayPart.tsx`, `StatementHistoryScreen.tsx`, `lib/observe.ts`, tests.

**Interfaces:** `Accounts: { accountId?: string; nonce?: number } | undefined`. `Statements: { openUploads?: number; accountId?: string; nonce?: number } | undefined`. The nonce is `Date.now()`, so a second tap counts.

- [x] **Step 1: Write the failing tests.**
  - Delete: `Delete Salary account from Fynora?`, `Nothing changes at your bank.`, the true lines from `deleteLines`, `This can't be undone.`, `Keep it`, `Delete account`. One request for two presses. Success closes the sheet, removes the row at once, says `Salary account was deleted from Fynora.` and opens nothing. Already gone counts as deleted. A failure shows in the sheet and keeps the account.
  - Home: `Add it` on any unknown account or card opens Accounts on it, twice in a row too.
  - Statement History with an `accountId` shows that account and its newest year; one it does not have shows everything. `openUploads` works as before.
  - `accountId` is in `observe.ts`'s list of parameter names that are never recorded (`nonce` already is).
- [x] **Step 2: FAIL. Step 3: Implement. Step 4: PASS. Step 5: Commit** `feat(mobile): say what deleting an account does, and link to one account`.

**Decided while building:**
- `AccountSheet` asks and deletes by itself, so its `onDelete` is gone and `screen` also needs `removed`. The question is `AppAlert`, drawn over the sheet, with each true line as a paragraph.
- `useAccountForm` gained `ask`, which "Leave without saving?" uses too. While an account is being deleted the button says "Deleting…", and no other button, Close or Android's back does anything.
- `removed` takes the account, not only its id. `useAccountsScreen` has `deleted`, the name to say, until another account is opened.
- `ScreenNote` shows `deleted` and `gone`. Task 11 puts it on the screen. VoiceOver is told once the sheet has slid away.
- After a delete that got no answer the list is read at once. If the account went after all, the sheet closes and the screen says it is no longer here.
- The reason for a failure stands above the last buttons, as under them it would be out of sight.
- Home no longer has a sheet of its own there, so `onSheet` is gone from `TodayPart` and `MoneyFlowScreen`.
- Statement History works the year out from the account until a year is picked, because the list, or the dates of a statement that printed none, may come later.
- **For task 11:** `AccountsScreen` must read `accountId` and `nonce`. Until then "Add it" on Home opens Accounts without opening the account.

### Task 11: The screen, checked on devices

**Files:** Rewrite `screens/AccountsScreen.tsx` and its test. Modify `navigation/AppTabs.tsx` (`Accounts` gets `{ title: '' }`, with "Add account" on the right). Delete `AccountFormSheet.tsx`, `AddAmountOwedSheet.tsx` and their tests. Update the comments that name them (`BankField.tsx`, `AddTransactionSheet.tsx`).

- [x] **Step 1: Write the failing tests** for the whole screen: order of parts; loading; `We couldn't load your accounts.` with `Try again` and never the first-time screen; total failed with the list working; `stale`; pull to refresh; no accounts; only investments shows net worth over the first-time screen; `This account is no longer here.`; focus returns to the row; screenshots stay blocked; one modal at most.
- [x] **Step 2: FAIL. Step 3: Implement. Step 4: PASS.**
- [x] **Step 5: Go through the old tests one by one:** `AccountsScreen.test.tsx`, `AccountFormSheet.test.tsx`, `AddAmountOwedSheet.test.tsx`. List each as kept, moved (where) or removed (why) in the pull request.
- [x] **Step 6: Full checks:** type check, lint, the full phone suite, every `scripts/check-*` that CI runs. Expected: all clean.
- [x] **Step 7: Compare with the web.** The same made-up accounts in both apps, on a local server: net worth, dates, row lines, delete lines read the same.
- [x] **Step 8: Look at it** on an iPhone simulator and an Android emulator: smallest and largest phone, both themes, largest text, keyboard open in every form, less motion, less transparency, screen reader order, 1 and 12 accounts, no connection. Fix what is found, each with a test. One device at a time on this Mac.
- [x] **Step 9: Commit and open PR 2** with pictures of both themes, the list from step 5, and what was not checked: a real phone with a store build.

**Decided while building:**
- A long amount shrinks to stay on one line (`WHOLE_AMOUNT` in `useLargeFontScale.ts`), because at the largest text it broke in the middle.
- What scrolls in the sheet runs under the home bar, so a row cut there shows that more follows. "Delete account" could look like the end was missing.
- `BankField` has `amongTextFields`, so that the bank box has the label, height and room of the boxes around it. Other screens keep the old look.
- `FaceSheet` draws a floor under the sheet while a keyboard is up. On Android a hardware keyboard shows only a toolbar, and the page showed through below the sheet.
- Android was checked with the development variant (`com.fynora.android.dev`), next to the store app, against a local server.

## After merging

Nothing reaches customers until the next store build. A real-phone check is asked for then.
