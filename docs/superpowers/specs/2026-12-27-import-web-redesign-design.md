# Import statement page redesign, web

Date: 2026-12-27. Status: waiting for approval. Nothing here is built.

Mock-up (version 2, light and dark, desktop to phone width, made-up data):
https://claude.ai/artifact/7ULqWAAU1BWE8FJgYMtquE

Checked against `main` at `b46c439af` by reading the code. No tests were run for this document.

## 1. Why

- The page opens with a slogan, a picture, tips and four information cards. Choosing a file is one box among
  them.
- Every PDF stops at a password box, locked or not.
- On the check step, possible duplicates come after the account form and the whole list, although they are what
  blocks the import. The reason a button is disabled can be far from it.
- Leaving the check step loses every answer. "Continue import" starts the checking again.
- The "Import" button beside each account only opens the file picker. The account is not used.
- A statement can be put into an account it does not belong to without any warning.
- A fault found while writing this: after "Import only November", the page still asks about duplicates in the
  other months. Answer one "import", then Undo, and that payment is left out without a word
  (`chooseLatestMonthOnly` and `undoLatestMonthOnly` in `Import.tsx`). The phone app had the same fault and
  fixed it in #2945.

The page file is 3,377 lines and its test file 5,364.

## 2. Goals and limits

Goals:

1. One clear next step on every screen.
2. A password is asked for only when the file is locked.
3. What needs an answer comes first, and the button says what is still missing.
4. Leaving and coming back keeps the answers.
5. A person can see which months are added and which are missing.
6. The page uses the same glass as the Dashboard. There is one glass in the app, not one per page.

Limits:

- Nothing is added until the person presses Add. No question is answered for them.
- Nothing the page can do today is lost, except what section 10 lists.
- How statements are read, when one is held, and what counts as a duplicate do not change.
- The page never says amounts add up unless the server's own check said so.
- Money out stays red and money in stays green. Amounts here show paise, because people compare them with the
  statement.
- Phone apps already installed keep working as they do today.

Not in this work: the phone app, Statement History, choosing several files at once, photos and scans, and
Gmail.

What would make this a failure even if it works: a prettier page on which a payment is left out, or put in the
wrong account, without the person knowing.

## 3. Approaches considered

| Approach | For | Against |
|---|---|---|
| **A. New page parts, answers saved on the server (chosen)** | Answers survive a closed tab and another computer. The page is split into parts that can be tested alone. | Needs server work first. |
| B. New look, answers kept in the browser | No server work. | Payment choices and account names would sit unencrypted on a shared computer, and would not follow the person to another device. |
| C. New look, answers still lost, with a warning on leaving | Smallest. | A warning does not help when a tab closes or a laptop dies. "Finish checking" would not be true. |

The owner approved the look on 2026-12-27. Approach A is the builder's recommendation, because the mock-up
promises "Your answers are saved as you go". It is approved together with this document.

## 4. The page

Title on the left, the steps **Upload, Check, Done** on the right. The top bar is the app's own, with glass.

### 4.1 The main card

The dark card from the Dashboard (`.flow-hero`). It shows one thing, the first of these that applies:

| Situation | The card says | Main button |
|---|---|---|
| A file is uploading or being read | What is happening, with the real progress | None. Cancel, where it exists today |
| The file is locked | Section 5.2 | Open statement |
| The upload was refused | Why, in the existing words for that reason | Choose another file |
| The statement just uploaded, or opened again, is held | Section 5.4 | Add another statement |
| An unfinished import is waiting | "Your November statement is ready to check", bank, number of payments, questions left, and when it will be removed | Finish checking |
| No statement was ever added | "See where your money went last month" | Choose a file |
| Otherwise | "Add a statement" | Choose a file |

- With an unfinished import, a smaller "Add another statement" box sits under the card. More unfinished ones are
  listed under it, newest first, each with Finish checking and Discard.
- When the server does not know the bank or the dates, the card uses the file's name instead.
- A file can be dropped anywhere on the page while a file can be chosen. The picker works from the keyboard.
- "Get it from your bank" opens the steps for the person's bank under the card. They come from the public bank
  pages (`bankPages.ts`), moved to a small shared file so the app does not load those pages. A bank without
  steps gets the general ones. Fynora never claims to know a menu it has no source for.
- Free accounts see "On the Free plan, use a statement of one month."

A statement still being checked by the team does not take the card when the person comes back later. It shows as
one line under it, linking to its place in Statement History.

### 4.2 Your statements

Beside the card, each account with its months. Hidden until there is a statement. Four accounts, then "Show
all". The months come from `GET /accounts/{id}/coverage`, which the web does not call today.

| Month | When |
|---|---|
| Added (tick) | Every day of it is covered |
| Partly added (half filled) | Some days are covered, some are not |
| Not added (amber) | It lies between two statements and no day is covered |
| Next (outline) | It comes after the newest statement and that statement would be ready by now |

- Under the months, one line: what is missing first, then what is next, then "Added up to 15 December".
- A card statement from 15 November to 14 December makes December partly added, not added. Once the next one
  arrives, December is complete.
- A CSV often prints no period, so the server uses the first and last payment dates and says so
  (`approximate`). For those, a month counts as added when the file ends in it, as on the phone. Otherwise a
  quiet last week would look like a gap for ever.
- The newest six months are shown. The year is named when they are not all from this year.
- Accounts entered by hand or linked through a bank connection have no statement months and are not listed.
- If the months cannot be loaded, the account is shown without them. Never as "missing".

The phone ticks a month as soon as a statement ends in it. Until the phone takes this rule, the two apps can
show the same month differently. The rule goes in one tested file so the phone can copy it.

### 4.3 Below

Three closed questions: how to get the statement, which files work, what happens to the statement
(`StatementHandlingPanel`'s content). Then "Recently added", the last three, with a link to Statement History.

## 5. Upload

### 5.1 Choosing a file

- The page refuses at once, before uploading: a file that is not PDF or CSV, an empty file, and one over 10 MB.
  The server still checks all three. It says the file's size and that nothing was uploaded.
- A CSV and a PDF both go up straight away.

### 5.2 A locked PDF

The server already refuses a locked PDF at once with `IMPORT_008`, both in the queue (`QueuedUploadChecks`) and
on the direct path. So the page sends the file first and asks only when it gets that answer. A locked file is
therefore sent twice, up to 10 MB each time. That is accepted: most of the wait today is people reading a
question that does not apply to them.

The card then shows the file's name, the password box with Show and Hide, and the existing hint: what the
password is usually made of, that it is not a UPI PIN, card PIN or netbanking password, and to check the email
the statement came in.

- "Keep this password" stays unticked, and appears only where it does today. It says what it is for and where to
  remove it, and that we may ask again if the team has to check the statement and it was not kept.
- A wrong password keeps the person on this screen with the box selected. The page never stores the password
  itself; the rules for forgetting it (`HELD_PASSWORD_BACKGROUND_MS`) stay.
- When a locked file opens but its layout is not known, the "Keep password and send for review" offer stays.

### 5.3 Reading

The current progress and its stages, in the card. After a refresh the page looks for a statement still being read,
from the list Statement History already uses (`importJobsApi.recent`), and follows it again. Today the page
shows nothing until the reading is finished. A locked file whose password was not kept is read on the direct
path, not in the queue, so a refresh cannot follow it. If it was read, it comes back as an unfinished import.

### 5.4 Held for a check by hand

File name, when it was uploaded, "Nothing has been added yet", when we will finish, and where to find it. The
finish time is the 48 hours already promised, given by the server (section 8.3). After it has passed the
existing apology shows instead of a time. A held locked PDF without its password asks for it first and shows no
finish time, because the 48 hours start when the password arrives.

### 5.5 Refused

Each reason keeps its current words from `importFailureMessages.ts`, its amber or red meaning, and the "What
stopped you?" question where it is asked today.

## 6. Check

Two columns from 1240 px: questions and payments on the left, the summary on the right. Narrower: questions,
summary, payments. At 640 px and below the Add button stays at the bottom of the screen, and the amounts box is
closed until tapped.

### 6.1 Order

1. Notices, when they apply: checked by our team, imported before, the Free plan's one month, several accounts.
2. **Already added?** Possible duplicates.
3. The payments.

### 6.2 Possible duplicates

- Each shows the payment in this statement beside the one already in Fynora, with both dates and the account it
  is in, and why it matched, from the server's own reason. The match is not always the same name: it can be the
  same balance after the payment. So "Same date, amount and name" appears only when that was the reason.
- Two answers of equal weight: **Same payment, leave it out** and **Different payment, add it**. Then one line
  with Undo.
- When several existing payments match, it says how many, as today.
- "Apply to similar" and, from two open questions on, "Leave out all" and "Add all" stay, as smaller links.
- An unanswered duplicate is not ticked and not counted. The button's number is what would be added now.

The rules stay in `importReview.ts`. No answer is ever set by the page.

### 6.3 The payments

- Each row: tick, category icon, name, date, category to change, amount. "Check category" with an amber dot when
  it is a guess. International and the foreign amount show when present.
- Filters: All, Guesses, Left out. When the balance check points at rows, a fourth, "To look at", shows them
  with their row numbers, since the check's details name rows by number.
- Ten rows, then forty more at a time.
- Ticking a possible duplicate changes its answer, so the tick and the answer always say the same thing.
- A guess never blocks the import.
- A category the file named that the person does not have is still shown as "(new category)".
- "3 lines weren't read as payments" stays. Today it is lost for every queued upload, because the reopened
  import does not carry it (section 8.3).

### 6.4 Which account

- The matched account shows with **Change**. The matching rule (`matchExistingAccount`) stays.
- **New rule: a different account needs a yes.** When the chosen account's bank or number is known and differs
  from the one printed on the statement, a warning names both and offers "Use HDFC Savings" or a tick for "Add
  it anyway". Add waits for one of them. Unknown is not different: when either side has no bank or no number,
  or the bank came from the person's profile and not from the file, there is no warning.
- Choosing "New account" when one matches says so. It does not block.
- The account form keeps every field, the bank question, the product notice, the deposit details, and the
  offer to use an account at the same bank. They are inside Change, which opens by itself when something in it
  must be answered.

The warning is on the web page only. If the server refused a mismatch, phone apps already installed would hit a
refusal they cannot answer.

### 6.5 Do the amounts add up

The box shows the opening balance, money in, money out and closing balance of the **whole statement**, or for a
card what was spent, what was paid back, the total due and the date to pay by. It does not change when a payment
is unticked. A separate line says what is being added: "You're adding 40 of 42: ₹53,083.05 out, ₹93,500.00 in."

| The server's checks | What it says |
|---|---|
| The statement's totals or balances were checked and agree | A green line saying which was checked |
| Agree, with a note that is not about the amounts | "Amounts add up, 1 note", and the note |
| Something needs a look | Amber, "Look at this first", with what was expected and what is printed. The details are open |
| Could not be checked | "This statement doesn't print enough to check the amounts." Grey, never green |
| Same-day order only | A quiet note. Amounts are right |

All details in `VerificationPanel` stay, behind "What we checked". Damaged pages open it by themselves, as today.
None of these block the import, as today. A figure the statement does not print is left out, not worked out.

"How much do you owe on this card today?" keeps its rules (`amountOwed.ts`).

### 6.6 The Free plan and more than one month

"This file covers two months. The Free plan adds one month from each statement." with **Add only November**,
See Plus, and "I've already upgraded". After choosing, only November's payments, questions and totals are shown,
and Undo brings the rest back with every answer kept. This fixes the fault in section 1: the choice becomes a
filter over the answers, not a copy of the ticks taken before them.

A file with several accounts can carry the same limit. There is no "only November" for those today, and there is
none here: it says to use a shorter statement or Plus.

### 6.7 Several accounts in one file

A switch at the top, one entry per account with how many questions are left. Each has its own questions,
payments, account and check. They are added together with one button, "Add 62 payments to 2 accounts", which
waits for all of them and names the one that is not ready.

### 6.8 The button

It says how many payments will be added. When it is waiting, it names the first thing left, in this order: the
Free plan's month, duplicates, the account, the bank, the amount owed, nothing ticked. Pressing the reason goes
to it. The name question ("Check the account holder's name") stays as a dialog after Add, with its three answers.

### 6.9 Saving answers

- Every answer, tick, category and account choice is saved about a second after it is made, and before the page
  is left where the browser allows it. A small line says "Saved", or "Not saved yet. We'll keep trying."
  "Your answers are saved as you go" is shown only once a save has worked.
- A failed save never blocks Add. Add sends everything itself, as today.
- Coming back restores the answers and starts at the first open question.
- If the same import is open in two tabs, the older one is told "You changed this in another tab" and loads the
  newer answers. It does not overwrite them.
- Saving does not extend the 48 hours. The page shows the removal time.
- A statement being imported again from Statement History has no saved import behind it. Its answers are not
  saved, and the page says so.
- Answers saved on the web do not appear in a phone app, which starts that import fresh, as today.

### 6.10 Importing again

It keeps its account, its rules and its own confirm call. The summary says which statement it came from.

## 7. Done

The dark card: how many payments were added, to which account, the dates, money out added and money in added, and
why others were left out: "2 left out because they were already there. 1 left out by you." Main button: See
November. Then Add another statement.

Added and left-out numbers come from the server's answer. How many were duplicates comes from the answers given.

Below, "Worth doing now", only what applies, in this order:

1. Warnings, with "Import this one as a replacement?" when the same period was already there.
2. Money in to place (`ImportMoneyInCard`), because it changes income.
3. AI sorting (`AiSortCard`), under its current rules.
4. Quick sort, with the number to check.
5. A missing month, with Add it. It opens the file picker and the steps for that bank. The statement itself still
   decides where it goes.
6. The invite card, not under warnings, as today.

"What was added" opens the rest of today's summary: categories, transfers found, new shops, accounts created,
balances. With several accounts there is one block for each. `AnswerFirst` and `PassForImport` (the sealed pass)
stay where they are.

## 8. Server changes

All of these add to what exists.

### 8.1 Saved answers: `PUT /api/v1/import/sessions/{id}/answers`

- Holds, for each account in the file: ticks, duplicate answers and changed categories by row position; the
  account choice; the new-account form; the amount owed or skipped. For the whole import: only the latest month,
  and a revision number.
- It is stored in one new column on `import_sessions`, encrypted, with no clear copy beside it. It holds no
  payment text. The size is limited, and positions outside the statement are refused.
- It follows the same checks as opening the import: the person's own, not expired, not added yet, not held.
- A save with an old revision gets 409 and the current one.
- `GET /import/sessions/{id}` returns it. Apps that do not know the field ignore it.
- It is removed when the import is added, discarded or expires, because it is part of that row, and cleared at
  once when added. Download My Data includes it with the unfinished import.
- **It decides nothing.** Adding still uses only what the page sends with Add, checked against the staged rows as
  today (`ConfirmedRowIntegrity`).

The migration takes the next free number when it is written. V396 was the highest on 2026-12-27, and the
Transactions work also plans one.

### 8.2 The unfinished list

`GET /import/sessions` also returns, for each: bank, account type, the period's dates and the number of open
questions, taking saved answers into account. Existing fields stay.

### 8.3 Two missing facts

- `holdDueAt` on an import job: when the promised 48 hours end. Worked out where `isHoldOverdue` is, so the two
  cannot disagree. Empty for a locked hold still waiting for its password.
- `GET /import/sessions/{id}` returns how many lines could not be read, from the summary already stored with the
  import. Today it always returns none. Only the number, not the lines.

## 9. States

| State | What is shown |
|---|---|
| Loading | The card and accounts as skeletons, after the usual short delay |
| Accounts cannot be loaded | Uploading still works. Check says accounts could not be loaded, with Try again, and Add waits. It never quietly turns into "New account", as it can today |
| No connection while uploading | The existing message and Try again with the same file |
| Expired while open | "This import was removed after 48 hours. Nothing was added." and Choose a file |
| Already added in another tab | Says so, and links to Statement History |
| Add fails | Nothing is lost. The reason shows beside the button. Pressing again cannot add twice: the server claims an import once |
| Account limit or one-month limit at Add | The server's reason and See Plus |
| Server from before section 8 | Works as today. The line about saved answers and the finish time are not shown |

## 10. What goes away

| Today | Instead |
|---|---|
| Slogan and picture | The main card |
| Password box for every PDF | Only when the file is locked |
| "Or import for an existing account" with buttons that ignored the account | Your statements, with months |
| Protection, less typing, tips and past statements cards | The three closed questions and "Get it from your bank" |
| Recent imports table | Recently added, three rows, and Statement History |
| Columns DR and CR, page numbers | One amount in red or green, Show more |
| Time taken by the import and its source | Nothing. People do not need it |

## 11. Look

- `/app/import` joins the glass routes in `App.tsx`. Panels, bar, menus, dark card and background are the shared
  classes in `index.css`. No colour, blur or shadow is defined for this page alone. The Transactions work changes
  the same line, so whichever lands second keeps both.
- Blur only on the top bar, menus and the phone's bottom button. Panels and the list have none.
- The dark card has no coloured glow.
- With reduced transparency, or a browser that cannot blur, panels are solid. The shared rules already do this.
- Text reaches 4.5 to 1 in both themes, over the lightest and darkest part of the background. The half-filled
  month is also told apart by its label, not only its fill.
- Buttons are at least 44 px tall. Each new screen moves focus to its title, and answering a duplicate moves it
  to the next one. Progress, saving and reasons are announced. With less motion asked for, nothing slides.

## 12. Building it

Each step is its own pull request and leaves the app working.

1. **Server** (section 8).
2. **Split the page file** into upload, locked, reading, check, done and the shared state, with no visible change.
   The existing tests must pass with only their imports changed.
3. **The new page** (sections 4 to 7 and 9 to 11), with the month rule and the bank steps' shared file.

Going back: step 3 can be reverted alone. The server only gains fields.

Later, each on its own: the phone takes the month rule, the account warning and the saved answers.

## 13. How we will know it is right

- For the same file and the same answers, what is sent on Add is the same as today, field by field: single
  account, several accounts, only the latest month, and importing again. This is tested before and after step 3.
- Leaving and coming back gives the same answers, for one account and for two. A stale tab cannot overwrite.
  Another person's import, an expired, held or added one cannot be read or saved to.
- Only the latest month: other months are not asked about, and answers given before and after survive Undo.
- A different bank or number needs a yes. An unknown one does not. A bank that came from the profile does not.
- Green appears only for results the server marked as checked and agreeing. Every result in section 6.5 has a
  test.
- Months: a calendar month, a card's middle-of-month period, a gap of one day, a file with no period, a year
  change, and the last day of a month in the person's time zone.
- A locked file, a wrong password, then the right one, with the queue on and off.
- The current tests are gone through one by one. Each is kept, moved, or removed with its reason in the pull
  request. The counts sent for opened, chosen and review (`trackFunnel`) stay the same.
- Every link into the page still works (found by searching for `/app/import`), including retry, continue and
  import again.
- Looked at in a real browser with made-up statements: 1440, 1100, 820, 390 and 360 wide, both themes, keyboard
  only, and with less motion and less transparency. A list of 1,000 payments is scrolled on a slower laptop.

## 14. Choices made here, open to correction

1. Answers are saved on the server, not in the browser (section 3).
2. Saving does not extend the 48 hours (6.9).
3. The wrong-account warning is on the web only, and does not stop the phone (6.4).
4. A locked file is sent twice, so that others are never asked for a password (5.2).
5. A partly covered month is shown as half. The phone still shows it as added until it changes (4.2).
6. A statement being imported again does not save its answers (6.9).
7. The mock-up's note about two payments on 14 November becomes the existing general sentence, because the server
   does not send the dates (6.5).
8. The time taken by the import is no longer shown (10).
