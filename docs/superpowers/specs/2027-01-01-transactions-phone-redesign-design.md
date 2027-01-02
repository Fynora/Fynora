# Transactions redesign, phone app

Date: 2027-01-01. Status: approved by the owner on 2027-01-01, after choosing the look (mock-up version 3). Nothing here
is built yet.

Mock-up (version 3, light and dark, large text, made-up data): https://claude.ai/artifact/1Usz7mnPppe4jUR7XYrqdQ

Checked against `main` at `ca19ea1ca` by reading the code. No tests were run for this document. The web page this follows
is `2026-12-27-transactions-web-redesign-design.md` ("the web design"), which is live. Where this document is silent, the
web design's rule holds.

## 1. Why

- **Spending here can differ from the web page.** With a filter on, the phone adds up the rows itself, at most 5,000 of
  them (`ledgerFilterTotals.ts`). It counts transfers and takes no refund off its purchase. The web page asks the server.
- There is no way to filter by category, account or amount, and no way to step through months.
- Changing a category takes a tap on the payment, a tap on "Change Category", a pick, and sometimes a question.
- The details screen is one long list of equal rows, and its actions open separate windows that look unlike each other.
- "Only this one" cannot be undone on the phone. The server allows it for ten minutes.
- An edit on the phone can overwrite a newer one made on the web, because the phone does not send the payment's version.

## 2. Goals and limits

Goals: the same figures and words as the web page; the first payment in the top half of a normal phone's screen; a
category changed from the row; every screen behind a payment in one look.

Limits:

- **No server change.** Everything needed is already sent and accepted.
- Every figure for money is the server's. The phone adds up nothing.
- Nothing the screens can do today is lost, except what section 12 lists.
- Money out stays red and money in green. Lists show whole rupees, details show paise.
- One glass, the app's own. No new colour, blur or shadow for these screens.
- Screenshots stay blocked here. Search words, names and amounts never go to logs or analytics.

Not in this work: the Home screen, the Quick sort questions themselves, People screens, selecting several payments at
once, and undoing a delete.

What would make this a failure even if it works: the phone and the web showing different spending for the same month, or a
category change that quietly alters other payments.

## 3. Approaches considered

| Approach | For | Against |
|---|---|---|
| **A. New screen parts, totals from the server, one sheet per payment whose content is replaced (chosen)** | Same figures as the web. No window over a window, which has frozen iPhones before. `LedgerScreen.tsx`, 990 lines, is split into parts that can be tested alone. | The sheet has many faces to build. |
| B. Restyle today's screen and windows | Fastest. | Keeps the figures that disagree, and the windows that open after one another. |
| C. A full page for each payment, as a new screen | The phone's own Back. | Loses the place in the list behind it, and moving to the next payment is slower. |

The owner also saw version 4, where two coloured lines ran down the page, and chose version 3.

## 4. The screen

From top to bottom. The title and card scroll away.

1. **Title**, with search, Ask Fyn when it is on, and Add.
2. **The dark card** (section 5).
3. **Filters**, in one row that scrolls sideways: "3 to sort", Money out, Money in, Category, Account, More.
4. **How far the statements go**, one line, with the web's words: "December is not complete. Statements go up to 28 Dec for
   HDFC Savings."
5. **The list**, by day (section 6).

Once the title has gone, a small bar stays at the top with what is shown and its total: "October 2026, Dining" and
"₹6,240 spent". Tapping it goes back to the top.

The screen opens on **All dates**, newest first. Today its card shows the Dashboard's month while the list shows
everything; now both cover the same payments. A link from another screen always wins (section 9).

### 4.1 Search

One box: "Name, amount or reference". It filters 300 ms after typing stops, as today, and keeps the old rows on screen while
the new ones load. Starting a search looks through all dates, and clearing it brings the dates back. A link that carries
both keeps both.

### 4.2 Filters

- **Category** lists every category with payments, with its amount and count, biggest first.
- **Account** lists the accounts. It is hidden with only one.
- **More** holds the kind (the web's seven and "Any"), International, least and most amount, and "Check category" only.
- Each applies at once. The button at the bottom says "Show 42 payments".
- Filters that are on show as pressed. Those with no button in the row, such as an arriving payee, show as a chip with a
  cross. Nothing narrows the list without being named on screen.

### 4.3 Dates

Tapping the date on the card opens All dates, a grid of the months that have payments by year, and From and To. A last date
before the first is refused with a message.

## 5. The dark card

- The period, with a back arrow when not on All dates: day to month, month or range to All dates. Android's back button does
  the same before it leaves the tab, after first closing a search opened by hand.
- **Spent**, large, with **Received** beside it. With Money in on, Received is the large one.
- **Bars:** one per month on All dates (newest 12), one per day inside a month. Each is built from the top four categories'
  colours, with the rest in grey. Tapping a month opens it. Tapping a day shows that day, with arrows to the next day that
  has payments.
- **A very tall bar is cut**, by the web's rule (`summaryBars.ts`). Version 3 does not do this; without it one rent day
  flattens the rest of the month.
- **Top four categories** with amount and **share**, then "N more". Tapping one filters by it. The share is also new since
  version 3, to match the web.
- **"What is counted?"** opens the web's explanation, with only the lines true for the payments shown, including your part of
  bills friends paid. This replaces `FriendBillsNote` here.

The figures come from `GET /transactions/summary` with the list's own filters. If it fails, the list still works and the
card says "Couldn't load the totals. Try again." It never shows ₹0 or a sum made on the phone in its place.

A day's bar is about 9 points wide, too narrow to hit. The whole height of the chart is pressable and picks the nearest bar
that has something in it. A screen reader gets the chart as one item that moves with swipes up and down.

## 6. The list

- A heading for each day: "Fri, 25 December" with "₹379 spent, ₹92,000 received". These come from the same endpoint by day, so
  they follow the same rules as the card. Until they arrive the heading shows the date alone.
- A row: logo or initials, or a person icon; the title (`rowTitle`); one line under it; the amount; and the category's pale
  tile as its own button.
- The line under the title says the category and account. Anything unusual takes the category's place, with the web's
  words: "Check category", "Bank correction", "Transfer", "Refund", "Your share ₹1,000", "International".
- The row opens details. The tile opens the category screen.
- Holding a row still asks about deleting it.
- More rows load as the list is scrolled, continuing after the last row held, as today. Each payment shows once.
- At large text sizes the amount moves under the title and the row grows.

"Your share" comes from `GET /people/spending-adjustments`, as on the web. If that fails, the row shows the full amount and
says nothing about a share.

## 7. A payment

One sheet, nearly full height. Edit, category, split, transfer and "why" replace its content, with a back arrow. No second
window opens over it. It closes with the cross, a tap outside, or Android's back, which goes to the details first.
Arrows step to the payment before and after, in the list's order.

In order:

1. **The card:** logo, title, day, account, exact amount, the foreign amount if any, and "Your share" if it is split.
2. **Buttons:** Edit, Split, Transfer, Ask Fyn. Each shows only when it applies today: Split when the server says the payment
   can be split, Transfer on an ordinary payment ("Not a transfer" on a matched one), Ask Fyn on counted spending while Fyn
   is on.
3. **Something to answer**, when there is: a refund (`RefundDetails`), a bank correction, or the category: "Is Shopping right
   for this payment?" with Yes and Choose another, as on the web. With no category yet it asks "Which category is this
   payment?". The mock-up showed three guesses; the server gives one.
4. **Category**, with Change, and "Why this category?".
5. **What a credit counts as**, for money in.
6. **With this payee:** how many payments and how much was spent or received, with a small bar per month, and "See all". The
   figures are the server's for that payee (`payeeOf`), so they leave out what it does not count. Hidden when there is only
   one payment.
7. **Who it was with:** today's `CounterpartyChangeRow`, `PayeeJoinPicker` and `PeopleTransactionSection` (loans, trips,
   shares, whose payment it is). Their content and rules stay. Only the look changes.
8. **From your bank:** the text in full with Copy, bank reference with Copy, balance after, payment method, card instalment
   note, repeats, and the statement it came from, or that it was deleted.
9. **Notes and tags.**
10. **Delete**, asking first with the web's words, including that the account's balance in Fynora may change.

If the payment is deleted elsewhere while it is open, the sheet closes and the screen says so.

### 7.1 Category

New category first, then all of them, with search. At large text or under 360 points wide
the tiles become a list. Editing and deleting your own categories stay.

Then the question, when other payments from the same payee could change: **Only this one**, or **All 8, and future ones**,
saying how many you sorted yourself and will keep. Nothing is saved before an answer. "Is this person still your Cook?"
stays as it is. `askCategoryScope` keeps its rules; only where the question is drawn changes, and only for these screens.

"Only this one" offers **Undo** in the message that follows (`POST /transactions/{id}/category/undo`). "All" does not,
because Fynora has also learned from it. If saving fails the old category stays and the message says so.

### 7.2 Edit

Amount and direction at the top, then name, date, category, note and tags, then "What the bank wrote".

- **The mock-up is wrong here.** It says the bank's text never changes. Today it can be edited, on the phone and the web, and
  that also changes who Fynora thinks the payment was with. The field stays, last, with the line "Changing this can change
  who the payment is matched to."
- For a person you have named, the name is theirs from People. The form says so and links there.
- Save is off until something changed and everything is valid. Leaving with changes asks "Leave without saving?".
- The version is sent. If the payment changed elsewhere, nothing is saved, the latest values load, what was typed stays, and
  the message is the web's.

### 7.3 Split

Equally, by parts, or by amount, as `SplitBillSheet` has today, with every rule it has: people you choose, yourself left
out, reimbursement, splitting later bills the same way, due dates, paid in cash, letting go, and undo. It moves into the
payment's sheet and takes the new look. Two totals stand out: "Your share" and "They owe you".

### 7.4 Transfer

Today this is an empty search box. Now it first looks for the other side itself: the same amount, the opposite direction,
another account, within five days either way, using the normal payment search. Search stays below for anything else.

Choosing one shows both payments side by side and asks "Yes, join them". Nothing is joined before that. Afterwards the
details name the matched payment, from the explanation the server already sends, with "Not a transfer" to undo it.

### 7.5 Why this category?

The reason, the evidence and the confidence from today's explanation, in the new look, with Change at the bottom.

## 8. Quick sort and adding

- "3 to sort" opens the questions in a sheet on this screen, using today's `QuickSortPanel` with every question and rule it
  has. The button is hidden when nothing waits. The Review screen under More stays.
- Counting uses the server's preview, so showing the number is not recorded as questions shown.
- **Add** keeps its fields and rules and takes the new look.

## 9. Links into this screen

Home, Insights, Budgets, Reports, Money flow, Investments, Import, Accounts, People and Quick sort all lead here with filters
(`LedgerDrillThroughFilters`). All keep working:

- A new link replaces every filter left from before, not only some of them as today, so the list is what the link promised.
- A whole month in a link opens the month view, with its bars.
- A link naming a category waits for the category list, as today, instead of first showing the wrong payments.
- The arriving filter is named on screen and can be removed.

## 10. Loading, failing and offline

| State | What is shown |
|---|---|
| Loading | The shape of the card and rows. Filters can be used. |
| New filter loading | Old totals are never shown under a new name. |
| Totals fail, list works | "Couldn't load the totals. Try again." |
| List fails | "We couldn't load your transactions", that saved data isn't affected, and Try again. |
| More rows fail | The rows stay, with Try again under them. |
| No payments at all | What the screen is for, and Import a statement. No card. |
| Nothing matches | What was searched and over which dates, and Clear. |
| Offline | The first page of the opening list is kept on the phone today. Its totals are now kept with it. Filtered ones are not: they say they couldn't load, and load once there is a connection. |

The saved totals are wiped with everything else at sign-out.

## 11. Look, touch and access

- The app's own parts: `GlassScreen`, `GlassSurface`, `AppModal`, `AppAlert`, the type sizes and palette, both themes.
- Built-in category colours follow the server. Until pull request 3079 is merged, two bars can share a colour; names and
  icons tell them apart.
- Text reaches 4.5 to 1; icons and bars 3 to 1, on the dark card too. The bars use the web's lightened colours.
- Every button is at least 44 points on iPhone and 48 on Android, or has its touch area widened to that.
- A row is read as one sentence, with "Change category" and "Delete" as its actions. Focus starts at the sheet's title and
  returns to the row.
- With the keyboard open, the field being typed in and Save stay in sight.
- Less motion: the bars do not grow and the tile does not pop. Less transparency: solid panels. Haptics follow the app's map.

## 12. What goes away

| Today | Instead |
|---|---|
| The Dashboard's month card at the top (`LedgerMonthCard`), with its comparison to last month | The dark card. The comparison stays on Home. |
| The card of sums made on the phone (`LedgerFilteredCard`, `ledgerFilterTotals.ts`) | The dark card |
| "Reviewed" and "Categorized" on details | "Why this category?" says who chose it |
| Separate windows for source, why, transfer and bank correction | Parts of the payment's sheet |

`scripts/check-reporting-period-labels.py` names `LedgerMonthCard.tsx`, so it changes with it.

## 13. Building it

Four pull requests, each leaving the app working.

1. **Rules and requests.** The totals, undo, share and version requests. The web's `summaryBars.ts`, `ledgerWords.ts` and
   `ledgerRow.ts` come over with their tests and join `scripts/check-shared-client-files.py`. They import a few page helpers,
   which move to small shared files first. **The version is sent from today's edit form at once**, so overwriting a newer
   edit stops here.
2. **The screen:** card, filters, dates, search, list, links.
3. **The payment's sheet:** details, category, edit, transfer, why, bank correction.
4. **Split, Quick sort and Add** in the new look.

It reaches customers only with the next store build, after all four. If a build is needed sooner, it can go out after any of
them. Pull requests 2 to 4 can be reverted from the last one back.

## 14. How we will know it is right

- For the same data and filters, the phone shows the server's spending and received exactly, and the web's words. Cases: linked
  and unlinked refunds, a shared bill, a friend's bill, a transfer, a duplicate, a future date, and money not yet placed.
- The web's own tests run on the phone's copies of the rules.
- Every link in section 9 opens the same payments as before.
- Category: cancel saves nothing; "Only this one" then Undo puts it back; undo refused after ten minutes says so; a tagged
  person; a failed lookup.
- Edit: changed on the web meanwhile, deleted meanwhile, two quick presses, a lost reply.
- Transfer: no match, two matches of the same amount, one already joined.
- Today's tests for these screens (about 5,000 lines) are gone through one by one: kept, moved, or removed with the reason.
- Scrolling 1,000 payments is measured before and after on the slow Android emulator. It must not be slower.
- Looked at on an iPhone simulator and an Android emulator with made-up data: small and large phones, both themes, largest
  text, keyboard open, screen reader.
- A real phone with a store build is a separate check, and is not claimed until someone has done it.

## 15. Choices made here, open to correction

1. The screen opens on All dates, not this month (4).
2. The comparison to last month leaves this screen and stays on Home (12).
3. Two additions to version 3, to match the web: tall bars are cut, and categories show their share (5).
4. The bank's text stays editable, with a warning, where the mock-up said it never changes (7.2).
5. Joining a transfer needs a second tap to confirm; version 3 joins at once (7.4).
6. The other side of a transfer is looked for within five days either way (7.4).
7. One category guess to confirm, not three to pick from, since the server gives one (7).
8. The opening totals are saved on the phone for offline use, under the same rules as the list (10).
