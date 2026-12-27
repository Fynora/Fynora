# Statement History page redesign, web

Date: 2026-12-27. Status: approved. Nothing here is built.

Mock-up (version 2, light and dark, desktop and phone width, made-up data):
https://claude.ai/artifact/QuFjcCoYd2zCGTqkxiR6mb

Checked against `main` at `746f5d247` by reading the code. No tests were run for this document.

## 1. Why

- The page opens with a picture, a slogan, four number cards, a Quick Actions card and a filler card. The
  statements start below them, inside accounts that are all closed.
- Each statement has six small icon buttons with no words.
- It cannot answer "which dates do I have, and what is not covered?". The server works this out
  (`GET /accounts/{id}/coverage`), but the web never asks.
- A statement that was replaced looks almost like a live one. Only the word "Replaced" in its name differs.
- The delete message leaves out that a replaced statement comes back (`StatementImportService.delete` restores
  it), and promises that the balance moves back, which is not always true (section 6.2).

`StatementHistory.tsx` is 1,088 lines and its test file 886.

## 2. Goals and limits

Goals:

1. Show which dates each account covers, and which it does not.
2. Find any statement and download its original in two presses.
3. Say what a statement added, and what deleting or importing it again will do, before it is done.
4. On Free, say clearly what Plus adds, where it matters, without banners.
5. Use the same glass as the Dashboard.

Limits:

- Nothing the page can do today is lost, except what section 9 lists.
- How statements are read, replaced, deleted or counted does not change.
- The page never says a statement is missing. It says no statement covers those days.
- It never shows a figure the server did not give, or that is not a sum of the rows on screen.
- Money out stays red, money in stays green.
- The original file stays free to download on every plan.

Not in this work: the phone app (next, with its own design), the Import page, choosing statements in bulk, and
the Free limit in "Import again" (section 8).

What would make this a failure even if it works: a customer deletes or imports again because of something the
page told them that was not true.

## 3. Approaches considered

| Approach | For | Against |
|---|---|---|
| **A. New page on today's API, with a few added fields (chosen)** | Small server change. Old apps ignore the new fields. The month and gap rules stay in one place on the server. | One coverage request per account. |
| B. One new request that returns the whole page | One request. | A second way to list statements that must be kept equal to the first. One failure blanks the page. |
| C. No server change, everything worked out in the browser | Fastest. | The page would guess gaps and copies itself, could disagree with the phone, and could not tell which statement replaced which. |

## 4. The page

From top to bottom: title and "Import statement"; the timeline; unfinished uploads; search and account; the
accounts with their statements. The details of the chosen statement sit beside the list.

### 4.1 Timeline

- One row per account, one year at a time, starting with the newest year that has a statement. Arrows change
  the year and stop at the first and last year with one.
- Each bar runs from the statement's first day to its last. A thin line marks today.
- "Gap" is drawn where the server reports days no statement covers, between two statements. Days before the
  first or after the last statement are never a gap.
- The heading counts the statements touching that year, without replaced ones. The line below names the gaps, or
  says there are none.
- Two statements for the same dates share one bar marked "×2". Two that share only some days, two or more, are
  drawn on two levels so both can be seen and pressed.
- **A file with no printed dates** (most CSVs) is drawn from its first to its last transaction, and its details
  say so. Beside such a statement, a gap counts only when it holds a whole calendar month. Otherwise a quiet last
  week would look like a gap for ever.
- Accounts that use Bank Sync, and deleted accounts, show their bars and never a gap.
- A statement with no dates and no transactions has no bar. It is still in the list.
- One account with fewer than four statements gets a sentence, not a chart: "HDFC Savings is covered from 1 Oct
  to 30 Nov 2026", then whether there is a gap.
- Below 768 px the heading and gap line show first, and "Show timeline" opens the chart at its newest end.

If an account's coverage cannot be loaded, its bars come from the dates in the list, no gap is drawn for it, and
the line says "We couldn't check for gaps", never "no gaps".

### 4.2 Unfinished uploads

Today's Recent Imports section, closed by default, with the same rules for what is listed, when it refreshes,
what its words say and what can be dismissed. Only its look and its one-line summary change. Hidden when empty.

"Statements we can read better now" (`StatementRefreshBanner`) stays above the timeline, as today.

### 4.3 The list

- Accounts are open. Each shows its four newest statements and "Show 6 more".
- A row has the name, dates, number of transactions, closing balance (or total due for a card) and a download
  button. Pressing the row opens its details.
- One short label when it applies, in this order: "Replaced, not counted", "Imported again", "Latest month only",
  "2 possible duplicates".
- Deleted accounts come last, with how many days are left. Bank Sync accounts say so.
- Search looks at the name, bank, account, file name and month ("aug 2026"). The account choice appears with two
  or more accounts. Nothing found offers "Clear search".

## 5. Details

A panel beside the list on wide screens, a drawer from the right below 1240 px, and a sheet from the bottom
below 768 px. The drawer and sheet hold focus, close with Escape, and give focus back to the row.

On a wide screen the newest statement of the first account is open to begin with. On smaller ones nothing is.
The chosen statement is kept in the address (`?statement=<id>`), so refresh and the Back button work. An id that
is not in the list is ignored.

In order: name, account and dates, previous and next; a note when one applies (below); balances; "Download
original" and "Fynora summary"; the transactions; how it was imported; "Import this file again" and "Delete
statement".

- **Balances:** only those the statement printed. For a card: total due and due date.
- **Transactions:** the five newest, then "Show all 37". Money out and in are summed from the rows, leaving out
  those marked as duplicates. If any were left out at import, it says how many.
- **How it was imported:** the date and "Uploaded as" with the file name.

Notes:

| Case | Text |
|---|---|
| Replaced | "Replaced. A newer statement took its place, so these transactions aren't counted." with a link to it |
| Replaced another | "This replaced an earlier copy." with a link |
| Same file twice | "You imported this file twice." with how many transactions each holds now, and a link |
| Latest month only | section 8 |
| No printed dates | "This file prints no dates. They come from its first and last transaction." |

A gap opens here too: which days, that transactions from those days may not be in the totals, the balance before
and after when both are known, and "Import a statement for these days", which opens Import. The difference is
shown without a plus or minus. For a card, no balances are shown, because an amount due is not a balance.

## 6. Actions

### 6.1 Import this file again

A window first: Fynora reads the stored file again and shows what it found, nothing changes until they confirm,
and the statement they have stays while the new one is added beside it. Then "Read it again".

The page tries without a password, as today, because a saved one may open it. If the server asks for one, the
same window asks, and a wrong password can be corrected. The password is never kept in the page's address or
storage.

It is off, with the reason written beside it, for deleted accounts, Bank Sync accounts and replaced statements.
Replaced ones are new here: adding them again would sit beside the statement that replaced them.

### 6.2 Delete

- Always: "This deletes the statement and the 39 transactions it added. Your account balance may change. Your
  other transactions stay." The number is how many it holds now, not how many were imported.
- When it replaced another that is still there: "The earlier copy comes back. Its 37 transactions will count
  again."
- When it was itself replaced: "They aren't counted now, so your balance stays the same." In this case any
  older copy it had replaced stays out, so the first note is not shown.

"May change" is deliberate. The balance does not move when a later closing balance already took over, or for old
imports that kept no record of the balance before them (`reverseAbsoluteContribution`).

After deleting, the next statement in that account opens, and everything refreshes that refreshes today.

### 6.3 Downloads

As today, with the same file names and errors. An error shows beside the button that caused it.

## 7. Plus

- **Fynora summary** has a crown and "Plus" on Free. Pressing it says what it is and that the original is always
  free, with "Not now" and "See Plus". Only a known "not included" does this. While the plan is loading or could
  not be loaded, the button asks the server, as today.
- **A statement cut to its latest month** has the line in section 8.
- Nothing else on the page mentions Plus.

## 8. Latest month only

The Free limit work (#3030) records on a statement that only its latest month was imported. The statement list
sends that as `latestMonthOnly`; the page cannot work it out from dates.

| Plan | Text |
|---|---|
| Free | "Only November was added from this file. Plus can add the rest." and "See Plus" |
| Plus, Premium, or a sealed pass | "Only November was added from this file. Import it again to add the rest." |

Only the first sentence is shown while the plan is not known, and where "Import again" is off (a deleted or Bank
Sync account, or a replaced statement). The note goes once the whole file has been imported beside it. The row
keeps its label, because that statement still holds one month.

A sealed pass needs nothing extra: it lifts the limit only before the first saved statement, and once used it
gives Plus, which the plan answer already includes.

The mock-up also gives the file's full dates. They are not stored on the statement, so the text leaves them out.

## 9. What goes away

The picture and slogan, the four number cards, Quick Actions, "Your statements in one place", the From and To
dates (the year arrows and month search replace them), the bank choice (now by account), and the two separate
windows for summary and transactions (now one panel).

## 10. Server changes

All add to what exists. No migration.

1. `GET /statement-imports`, on each statement:
   - `supersededBy`: the statement that replaced it. Already read for the name, not sent.
   - `sameFileAs`: the first live statement of the same person, account, file and section of the file, when this
     is a later one. Empty for old rows with no file hash and for replaced statements. The hash itself is never
     sent.
2. `GET /accounts/{id}/coverage`, on each gap: `balanceBefore` and `balanceAfter`, from the same two statements
   its `delta` already uses. Empty when either is unknown.

The page treats each as optional, so it works before the server has them.

## 11. Look

- `/app/statements` joins the glass routes in `App.tsx`. Panels, bar, menus, dark card and background are the
  shared classes in `index.css`. The Import and Transactions work change the same line; whichever lands later
  keeps the others.
- Real bank logos (`BankLogo`), not the letters in the mock-up.
- Gaps are told apart by the word, not only the colour. Bars and gaps are buttons with their dates as the name.
- Text reaches 4.5 to 1 in both themes. Buttons are at least 44 px tall on phones.
- With less motion or transparency asked for, nothing slides and panels are solid.
- Loading shows the shape of the page. If the list cannot be loaded, the page says so and offers "Try again".
  Today it wrongly says there are no statements.

## 12. Building it

Each step is its own pull request and leaves the app working.

1. **Server** (section 10), with the API types for web and phone.
2. **The new page** (sections 4 to 7, 9 and 11), split into the timeline, list, details, dialogs and the rules
   for bars, gaps and labels, which hold no screen code and are tested alone.
3. **Latest month only** (section 8), after the other work has landed.

Going back: step 2 can be reverted alone.

## 13. How we will know it is right

- Server: `sameFileAs` and `supersededBy` never point to another person's or a deleted statement. Two accounts in
  one file are not "the same file twice". A replacement chain, then a delete in the middle.
- Rules: a calendar month, a card's middle-of-month period, a gap of one day, one shared day, two shared days, a
  statement inside a longer one, a file with no dates, a year change, 29 February, and a day near midnight in the
  person's time zone.
- Delete: each of the three messages is checked against what the server then does, on a real database, including
  the balance.
- Plus: Free, Plus, plan still loading and plan failed. The summary is still refused by the server on Free.
- Import again: unlocked, locked with a saved password, locked without, wrong then right, a refusal, Bank Sync,
  deleted and replaced.
- One coverage request failing never shows "no gaps". The list failing never shows "no statements".
- Today's 886 lines of tests are gone through one by one: kept, moved, or removed with the reason in the pull
  request.
- Looked at in a real browser with made-up statements: 1440, 1100, 820, 390 and 360 wide, both themes, keyboard
  only, a screen reader, and less motion. Also 12 accounts with five years of statements.

## 14. Choices made here, open to correction

1. "Your account balance may change" instead of "moves the account balance back" (6.2).
2. Import again is turned off for replaced statements (6.1).
3. A gap beside a file with no printed dates counts only from one whole month (4.1).
4. A gap of even one day is shown between two statements that print their dates (4.1).
5. The From and To date boxes go (9).
6. The latest-month note leaves out the file's full dates (8).
