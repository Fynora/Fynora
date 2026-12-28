# Statement History redesign, phone app

Date: 2026-12-28. Status: look and design approved 2026-12-28. Nothing here is built.

Mock-up (version 1, light and dark, large text, made-up data): https://claude.ai/artifact/Gtq8FySfozsF2ChgSUtova

Checked against `main` at `5012e4a15` by reading the code. No tests were run for this document. The web page this
follows is `2026-12-27-statement-history-redesign-design.md` ("the web design"), which is live.

## 1. Why

- Accounts start closed when there are two or more, so the screen opens with no statement in sight.
- Each statement has six small buttons (32 pt tall), and its details are split over two windows.
- It cannot say which dates are covered. The Import tab already asks the server for this; this screen does not.
- A replaced statement, a file imported twice and a statement cut to its latest month look like any other.
- The delete question says the balance moves back, which is not always true, and leaves out that an earlier copy
  comes back. The web page had the same two faults and they are fixed there.

`StatementHistoryScreen.tsx` is 893 lines and its test file 915.

## 2. Goals and limits

Goals: see which dates each account covers and which it does not; reach any statement's original in two taps; know
what deleting or importing again will do before doing it; see what Plus adds only where it matters; match the web
page's answers exactly.

Limits:

- Nothing the screen can do today is lost.
- **No server change.** Everything needed is already sent. The phone's types leave some of it out (section 9).
- The phone never says a statement is missing, only that none covers those days.
- Money out stays red and money in stays green. The original file stays free on every plan.
- Screenshots stay blocked here, as on every money screen.

Not in this work: the Import tab, choosing statements in bulk, keeping this screen for offline use, and any change to
how statements are read, replaced or counted.

What would make this a failure even if it works: a customer deletes or imports again because of something the phone
told them that was not true, or the phone and the web disagree about the same account.

## 3. Approaches considered

| Approach | For | Against |
|---|---|---|
| **A. A year strip in each account's card, gaps as rows (chosen)** | Statements are in sight at once. Nothing to open. Every tap target is full size. | No view of all accounts on one chart. |
| B. The web timeline, scrolling sideways | Same picture as the web. | Fills the screen before any statement, so it has to be hidden behind a button. |
| C. A calendar of months | Familiar. | Cannot draw a card's 16th to 15th without being wrong, and is tall. |

## 4. The screen

From top to bottom: back to More with an "Import" button; the title; "Statements we can read better now"
(`StatementRefreshBanner`, unchanged) when there is one; the dark band; unfinished uploads; search and accounts; one
card per account.

### 4.1 The dark band

- "26 statements in 2026", with arrows for the year. It starts at the newest year with a statement and the arrows stop
  at the first and last. Replaced statements are not counted.
- One gap that year: "SBI Savings has no statement for 1 to 30 September." and "See what's not covered", which opens
  it. More than one: "3 stretches have no statement." The rows in the cards open each one.
- No gap: "No days missed between your statements.", or "No clear gaps between your statements." when a file with no
  printed dates leaves a few days beside it unknown. With deleted or Bank Sync accounts: "No days missed, leaving out
  deleted and Bank Sync accounts." When no account is checked at all, no line.
- An account whose dates could not be checked is named: "We couldn't check SBI Savings for gaps." It never counts as
  "no days missed". While the answer is on its way, there is no line.
- One account with fewer than four statements gets the web's sentence in place of the count, and no strip.

### 4.2 An account's card

- Logo, name, the masked number from the server's title, then the year strip, then statements.
- **The strip is a picture.** Filled is covered, an amber outline is a gap, the thin line is today. A month is about
  27 pt wide, too narrow to tap, so nothing in it is a button. A screen reader gets one sentence: "2026: 5 statements,
  none for 1 to 30 September".
- Statements sharing two or more days are drawn on two levels, by the web's rule.
- The chosen year limits the rows. The newest four rows show, then "Show 7 more". A gap is a row of its own, placed
  between the statements around it. **A gap is always shown**, even when it falls below the first four.
- Opening a statement of another year from the sheet's arrows moves the screen to that year, so its row is there when the
  sheet closes.
- A statement that runs over New Year shows in both years, and is counted in both, as on the web.
- An account with nothing in the chosen year is left out. Deleted accounts come last with the days left. Bank Sync
  accounts say "Bank Sync active". Neither ever shows a gap.
- A statement with no dates and no transactions shows in the year it was imported, says "No dates printed", and is not
  on the strip.

### 4.3 A row

- The server's own name without the account ("Nov 2026 statement"), the number of transactions, and the closing
  balance or a card's total due. No amount is shown when the statement printed none.
- The dates are added when the name does not already say them, which is when the statement is not made of whole
  calendar months: "16 Mar to 15 Apr, 21 transactions". Dates taken from transactions start with "About".
- One label at most, in the web's order and words: "Replaced, not counted", "Imported again", "Latest month only",
  "2 possible duplicates".
- The whole row is one button. There is no separate download button; the original is the first button in the sheet.

### 4.4 Search and accounts

- Search uses the web's rule (month, bank, account, file name) and looks in **every** year. While it is in use the
  strips, gap rows and "Show more" go, and every match shows.
- Account buttons show with two or more accounts. "All" is first. An account that goes away falls back to "All".
- Nothing found: `Nothing matches "zzz"` and "Clear search".

### 4.5 Unfinished uploads

Today's card, closed: "3 uploads aren't finished", and "One needs its password" when one does. Inside, everything stays
as it is: the words, the password box, dismiss, "Upload it again" and "Upload a different statement".

**It opens by itself when the person came for it**: from a notification that a statement is held, rejected, needs its
password, is being read again, or was closed without one, and from an emailed `/app/imports` link. A tap on such a
notification while the screen is already open opens it too. The other notifications that lead here (finished, better
reading ready, corrected by support) leave it closed.

## 5. The sheet

One sheet from the bottom, up to about nine tenths of the screen, for a statement or a gap. Arrows go to the one before
and after in that account, gaps included. It closes with the button, a tap outside, and Android's back button. The mock-up's small
handle bar goes: no sheet in the app can be dragged, so it would promise something that does not work.

For a statement, in order: name, account and dates; notes; balances, or total due and due date; "Save or share
original"; "Fynora summary"; transactions; import date and uploaded name; "Import this file again"; "Delete statement".

- The notes, their words and when they show are the web's (web design, section 5 and 8).
- Transactions: five, then "Show all 37". Out and in are summed without those marked as duplicates. A failed load says
  so and offers "Try again", never "no transactions".
- "Save or share original" opens the phone's share sheet. "Fynora summary" does the same with the PDF. One download at
  a time, as today, because both use the same folder. An error shows under the buttons.
- For a gap: the web's text, balances before and after when both are known (never for a card), and "Import a statement
  for these days", which opens the Import tab.

**No window opens on another window.** "Import this file again" and "Fynora summary is part of Plus" replace what is in
the sheet, with a back arrow. Two sheets at once has failed on iPhones before. Only Delete uses the app's own question
box, which is made to sit on top.

## 6. Actions

- **Import again.** The web's words. It tries without a password first, as today, and asks in the same sheet only when
  the server says so. A wrong password can be corrected, and is never saved or sent to the phone's password manager.
  Closing is off while it is being read. On success the sheet closes and the Import tab opens on the review, as today.
  It is off, with the reason beside it, for deleted accounts, Bank Sync accounts and replaced statements.
- **Delete.** The web's three messages, with how many transactions the statement holds now. That number comes from the
  statement's own transactions; if it is not known, the message leaves it out. Then the sheet closes, the row goes and
  everything refreshes that refreshes today. If it fails, the statement stays and the sheet says so.
  (The web opens the next statement. On a phone that would look as if the wrong one were still there.)
- **Plus.** Free sees the lock and "Plus" on the summary, and "Plus can add the rest" on a statement cut to its latest
  month. "See Plus" opens Subscription. While the plan is not known, nothing is locked and the server decides.

## 7. Loading, failing and offline

- Loading shows the shape of the new screen. A strip draws from the statement dates at once; gaps join when checked.
- Pull down refreshes. Today's screen has no pull to refresh.
- The list failing says "We couldn't load your statements" with "Try again", never "no statements".
- This screen's data is not saved on the phone today and still will not be. With no connection on a fresh start it shows
  the same message. If the list was already loaded, it stays.
- No statements: the dark band explains the screen and offers "Import a statement". Unfinished uploads still show under
  it, so a first upload being checked is not lost.

## 8. Look and access

- The app's own parts: `GlassScreen`, `Card`, `HeroPanel`, `Button`, `BankLogo`, `AppModal`, the shared type sizes and
  colours, in both themes. The bottom bar does not change.
- Every button is at least 44 pt, or has its touch area widened to that.
- At the largest text sizes amounts move under the name, and nothing is cut off.
- The screen reader hears each row as one sentence, "ending 4821" and not the dots, and where the sheet starts when it
  opens. After closing, it returns to the row.
- With less motion or less transparency asked for, the app's existing rules apply.
- Haptics stay as today: one for a finished delete, one for a failure, one for a pull.

## 9. Building it

Two pull requests, each leaving the app working.

1. **Rules and types, nothing visible.** `statementRows.ts` and `statementTimeline.ts` come over from the web with
   their tests, as `statementName.ts` did. The two copies stay word for word the same, and a new repository check fails when they
   differ, so the phone and the web cannot drift apart unnoticed. Sentences only the phone uses go in a file of their
   own. The phone's `StatementSummary` gains `totalAmountDue`, `paymentDueDate`, `supersededBy`, `sameFileAs` and
   `latestMonthOnly`; `AccountCoverage` gains `approximate`, `balanceBefore` and `balanceAfter`. All are optional, so
   an older server still works.
2. **The screen**, split into the band, card and strip, sheet, uploads and actions under
   `src/screens/statementHistory/`, plus the notification and link change (4.5).

Coverage uses the same saved answer as the Import tab (`['account-coverage', id]`), so the two agree and it is asked once.

It reaches customers only with the next store build. Going back: pull request 2 can be reverted alone.

## 10. How we will know it is right

- Rules: the web's own cases run on the phone's copy.
- Strip: a year change, a card's 16th to 15th, 29 February, two levels, no dates, today on 1 January and 31 December.
- One coverage request failing never shows "no days missed". The list failing never shows "no statements".
- Delete: all three messages, the count not known, and a failure. Two quick taps delete once.
- Import again: unlocked, locked, wrong then right, a refusal, each case where it is off, and two quick taps.
- Amounts to the paisa with Indian commas (1,70,719.24), and below zero, on both systems.
- Free, Plus, plan loading and plan failed, including the server refusing the summary.
- Every notification type that leads here, from closed, in the background, and with the screen already open.
- Every test of today's screen is gone through one by one: kept, moved, or removed with the reason in the pull request.
- Looked at on an iPhone simulator and an Android emulator with made-up statements: smallest and largest phones, both
  themes, largest text, VoiceOver order, and 12 accounts with five years of statements.
- A real phone with a store build is a separate check, and is not claimed until someone has done it.

## 11. Choices made here, open to correction

1. Tapping the year strip does nothing (4.2).
2. The original is in the sheet, not on the row, so it takes two taps (4.3).
3. After a delete the sheet closes instead of opening the next statement (6).
4. Unfinished uploads open by themselves only when a notification or email led there (4.5).
5. The list shows one year at a time; the web's list shows every year (4.2). Search looks in all of them.
6. Nothing on this screen is kept for offline use (7).
7. Rows say "Nov 2026 statement", the app's own name, where the mock-up says "November 2026" (4.3).
