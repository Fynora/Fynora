# Accounts page redesign, web

Date: 2026-12-29. Status: approved by Sid on 2026-12-29. Nothing here is built.

Mock-up (version 3, light and dark, desktop and phone width, made-up data):
https://claude.ai/artifact/LACLAMBkh5rdjQCMAXomV2

Checked against `main` at `d2c1d6c51` by reading the code. No tests were run for this document.

## 1. Why

- Every account is a tall card that repeats the same facts and its own Import button. Two or three fill a screen.
- A balance is shown with no word on where it came from or how old it is. There is no live bank feed, so it is
  only true on some past day.
- A bank account or wallet added without a balance shows ₹0, which reads as an empty account.
- Only the name and bank can be edited. A wrong balance, card limit or due date cannot be corrected on the web.
- Free customers find out about the two-account limit from an error.
- Adding or deleting an account does not refresh the Dashboard's saved figures. They can be old for 30 seconds
  (`Setup.tsx` calls only `load()`; `AccountQueryProvider` keeps answers for 30 seconds).

## 2. Goals and limits

Goals:

1. See all accounts and the net worth at once, and open one for the rest.
2. Every balance says where it comes from and its date. A figure Fynora does not know says "not known".
3. Correct a balance, a card's limit and a due date.
4. Say what deleting does before it is done.
5. Offer Plus to Free customers where it helps them.
6. Use the Dashboard's own glass.

Limits:

- Net worth here always equals the Dashboard's.
- How statements are read and how they move a balance does not change.
- No figure is called today's unless it was entered today.
- Nothing suggests a bank feed.

Not in this work: the phone app (next, with its own design), leaving a joint account out of net worth, a history
of corrections with undo, account search, and Bank Sync itself.

What would make this a failure even if it works: a customer takes an old or incomplete figure for the money they
have today.

## 3. Approaches considered

| Approach | For | Against |
|---|---|---|
| **A. New page on today's requests, with added fields (chosen)** | Small server change. Old apps ignore new fields. One rule decides "not known" everywhere. | The page joins two answers: accounts and statements. |
| B. One new request for the whole page | One request. | A second net worth sum to keep equal to the Dashboard's. |
| C. No server change | Fastest. | The page would have to guess where a balance comes from. |

## 4. The page

Route `/app/accounts`, added to the glass pages in `App.tsx`. From top to bottom: title and "Add account"; the net
worth card; the accounts; the Plus offer (section 8). Details of the chosen account sit on the right.

### 4.1 Net worth card

- The figure is the Dashboard summary's `netWorth`, never a sum made on this page. The three lanes are the same
  summary's parts: accounts (`currentBalance`), investments (`totalAssets` less that), owed on cards. All share one scale.
- When something is left out, the label "Incomplete: 1 account and 1 card not known" sits beside the figure and
  opens the first of them. Each lane says how many it leaves out.
- One line gives the oldest and newest balance dates, and names the oldest account when it is old (4.2).
- Investments show the total and number of holdings, and link to Investments. The mock-up's
  "valued 20 December" is dropped: no such date is sent today, so the line under the figure covers accounts only.
- A card in credit and an overdrawn account have no bar. Their figure keeps its sign.
- Bars are a second way to choose an account. Below 768 px they are only a picture.

### 4.2 The list

- Two groups: "Bank accounts and wallets" and "Credit cards". The server's order is kept.
- A row has the bank's logo, name, bank and last four digits, small month bars, the balance, and one short line:
  "On 30 Nov", "30 Nov + 2 after", "You entered, 12 Dec", or "Balance not known". A card shows "Pay by 4 Jan"
  while that date is today or later.
- The date turns amber when it is more than 45 days old. A monthly statement usually arrives within that time.
- "Which bank is this?" stays, with "Choose bank" and "Don't ask again", as today.

### 4.3 Details

A panel beside the list; a drawer below 1240 px; a sheet from the bottom below 768 px. The drawer and sheet hold
focus, close with Escape and give focus back to the row. The chosen account is kept in the address
(`?account=<id>`), so refresh and Back work. An id that is not in the list is ignored.

In order: name and bank; the balance and where it comes from; a note when it is old; the chart; "Import a
statement", "Transactions" and "Statements" with counts; the details; "Edit details", "Correct the balance" and
"Delete account".

| Where it comes from | Words |
|---|---|
| A statement | "From your statement of 30 Nov 2026" |
| A statement, with later transactions | "Your statement of 30 Nov 2026, plus 2 transactions after it" |
| Typed | "You entered this on 12 Dec 2026", and later transactions in the same way |
| An opening balance, then transactions | "Worked out from your statements" |
| Not known | "Balance not known", what to do, and "Enter the balance" |

"After it" and not "you added after it", because a later statement with no proven closing balance adds
transactions too.

- **Chart:** one bar for each month that has a statement ending in it, up to 12 months, from the closing balances
  the statements printed. A dashed bar means no statement. A statement that printed no balance gets a dashed bar
  and says so. With two in one month, the later one is used. Replaced statements are left out. It needs three
  known months; with fewer it is not drawn. A card shows its total due.
- **Transactions** opens `?account=<id>` on the new Transactions page. That filter is already written on
  `feature/transactions-page` and not on `main`, so this link waits for that work.
- **Statements** opens Statement History for that account. That page reads no account from the address today; a
  small change adds it.
- **Import** opens the import page plainly. It does not choose the account beforehand, because the file decides
  which account it belongs to. The mock-up's message says otherwise and is wrong.

### 4.4 No accounts

The approved first-time screen: "Import a statement", "Add an account by hand", and three short steps. No Plus
offer there.

## 5. When a balance is not known

`AmountOwedRule` already decides this for cards, and the net worth, Dashboard, date-range and data export services
all use it. The rule grows to cover bank accounts and wallets:

> A balance is not known when nothing ever stated it: no statement's closing or opening balance, and nothing typed.

- It is still worked out each time and never stored.
- Investments are never in it. The app's own "Gmail receipts" account is left out of it too, or a customer would
  see "Incomplete" for an account they never made.
- A card added by hand without an amount is included. Today it counts as ₹0.
- The low-balance warning skips these accounts. Today a blank account at ₹0 can set it off.
- Ask Fyn's balance answer uses the same rule, so it does not give a different total. When no balance is known it
  says so and gives no amount.
- The health score leaves out its Emergency Fund part while a bank account or wallet is not known, and its card part
  while a card is not known, and shares their weight among the other parts, as it already does for a part it cannot
  measure. Otherwise unknown savings would be scored as no savings, and an unknown card as no debt. With no part
  left to measure there is no score. The score history can store an empty card part (V400).
- Staff see the stored figure with a "balance not known" tag, as they already do for cards.
- **Typing 0 counts as a real balance.** Today the server treats a 0 at creation as "nothing yet", because the app
  itself makes accounts with 0. The form will say plainly that the person entered it.

**This changes figures for some customers.** An account whose statements never stated a balance now shows a sum
that started from zero. It would show "not known" and leave net worth until a balance is entered. That sum can be
far from the truth, and cards already work this way. How many customers this touches is not established. **A
read-only count on production comes before this is merged, and the result goes to Sid.**

Saved net worth history is not rewritten. The first record after this change can therefore step up or down.

Older phone apps will still show such an account's old figure, while the net worth they get leaves it out. The
phone redesign closes that.

## 6. Actions

### 6.1 Add account

First a choice: import a statement, or by hand. By hand asks for type, name, bank (nothing chosen beforehand;
optional for a wallet), balance, and last four digits, with the rest under "More details". Changing the type keeps
what was typed. An amount that cannot be read keeps the window open. An empty balance is sent as none.

If an account of the same bank, type and last four digits exists, the window says so and asks before adding a
second. It does not refuse.

Each opening of the form carries a key, as adding a transaction does (`lib/idempotencyKey.ts`). A second press
after a lost reply returns the first account instead of making another. This needs one column on `accounts`.

### 6.2 Edit details

- Name on its own. Then "How we recognise its statements": bank, last four digits, IFSC, account holder. Changing
  any of these shows the approved warning.
- Cards also have credit limit and due date. Both can be emptied; the server ignores an empty value today, so it
  needs a way to be told.
- The type cannot change, as today. A Bank Sync account's bank stays locked, as today, and so do its number and
  IFSC.

### 6.3 Correct the balance

Its own window, with the figure Fynora has now. It says the new one will show as entered today, that older
statements will not change it, and that a newer one will. This is how `TypedBalance` works already.

### 6.4 Changed somewhere else

Accounts are sent with their version, and saving sends it back. If the account changed since the window opened,
nothing is saved, and the window shows the present figures and asks to try again. This follows `TXN_037` on
transactions. A request without a version is accepted, so older apps keep working.

### 6.5 Delete

The approved words: nothing changes at your bank; how many transactions leave the totals; the balance leaves this
net worth; statements stay in Statement History for 7 days; hand-typed transactions are in no statement; refunds
and card payments matched with other accounts lose that match; it can't be undone. Each line appears only when it
is true for that account. The number of hand-typed transactions comes from the server.

Transfers are not mentioned. Deleting removes the link but does not itself clear the transfer mark on the other
account's row. Whether every total then still treats that row as a transfer was not traced. The build traces it
with a test and adds a line if the totals change.

Traced on 2026-12-29 (`AccountsAndDashboardBreaksIT`, the two `deletingOneSideOfATransfer` cases): whichever side's
account is deleted, the month's income and spending stay the same, also after the next payment runs the matching
again. No line is needed.

After adding, editing, correcting or deleting, the page refreshes accounts, statements and every money figure
(`invalidateMoneyFigures`), so the Dashboard is right at once.

## 7. What the server sends

Added to each account, all optional for older apps:

| Field | Meaning |
|---|---|
| Where the balance comes from | statement, typed, worked out, or not known |
| Its date | the statement's last day, or the day it was typed |
| Transactions after it | how many have moved the balance since, without duplicates or replaced ones |
| Hand-typed transactions | how many |
| Version | for 6.4 |

`BalanceCoverage.knownThrough` gives the date for statements. For a typed balance it gives the day before, on
purpose, so the shown date comes from when it was typed. The list must not ask the database once per account.

The Dashboard summary also sends how many accounts, and how many cards, it leaves out.

One migration, for the key in 6.1. Its number is taken when the build starts, not now; `V399` is the newest today.

## 8. Plus

- Shown to Free customers who have used both places: a card under the accounts, and the "Add account" window.
- Never to Plus customers, never while the plan is still loading, and never on the first-time screen.
- It claims only what `plans.ts` lists: unlimited accounts, statements longer than a month, advanced reports.
- Prices come from `plans.ts` and a running offer from `useBillingOffers`, never typed into the page.
- The button opens Billing. The server's limit stays the real check, and its error opens the same window.
- Someone who left Plus with more than two accounts keeps and sees them all: "5 accounts. Free adds up to 2." The
  words "Both of your Free places are in use" are not used for them.

## 9. When something fails

- Accounts do not load: a message and "Try again", never the first-time screen.
- The summary does not load: the list still works, and the card says the total could not be loaded. No sum is made
  in its place.
- Statements do not load: no chart, and a short line saying so.
- Loading uses the page's own shape, after the usual short delay.

## 10. Build order

1. **Server:** the rule, the new fields, version check, key, emptying a date or limit. Production count before
   merge.
2. **Web:** the new page, in place of `Setup.tsx`, with the Dashboard's note and links ("Open card" opens that
   card), and the account filter on Statement History.
3. **Phone:** its own mock-up and design.

The server goes first. Between 1 and 2, today's page and the Dashboard must already show "not known" for these
accounts, or a balance would be on screen that the total leaves out. That small change is part of 1.

## 11. How it will be checked

- Rule: each account type with nothing stated, typed 0, an opening balance, a closing balance, a deleted
  statement, and the Gmail account.
- Net worth is equal on Accounts, Dashboard, date range, export and Ask Fyn for the same data.
- Two tabs saving; a repeated add; two adds at once on Free.
- Old request shapes from today's phone app still work.
- Page tests for sections 4 to 9, light and dark, at 1440, 1024, 768 and 390 px. Keyboard and screen reader names.
- Safari and a real phone by hand. Neither was checked for the mock-up.

## 12. Decided

Sid, 2026-12-29: accounts that have transactions but no stated balance show "not known" and leave net worth, as
cards do (section 5). Not chosen: keeping the sum with the label "Added up from transactions, not your bank's
balance".
