# Transactions page redesign, web

Date: 2026-12-27. Status: waiting for approval. Nothing here is built.

Mock-up (version 7, light and dark, desktop to phone width, made-up data):
https://claude.ai/artifact/8nMUMhAM2W8kVknUexD9Jd

Checked against `main` at `f3723e889`. The phone app gets its own design after this one is live.

## 1. Why

- The first thing on the page is a slogan and a picture. The payments start below four cards, a card of
  questions and two rows of filters.
- There are two search boxes on one screen, the top bar's and the page's own.
- Changing a category, the most common task, takes a small pencil button and a form with eight fields.
- The totals are added up in the browser from at most 5,000 rows, and they do not follow the rule the
  Dashboard and Reports use. A refunded purchase still counts in full here, so the same month can show
  two different spending figures.
- The server can already filter by account and by amount, but the page offers neither.

## 2. Goals and limits

Goals:

1. Payments are visible without scrolling on a laptop.
2. A category is changed from the row, in two clicks.
3. The page's figures match the Dashboard and Reports for the same dates.
4. A person can go from all dates to a month to a day, and back, with the page's button or the browser's.
5. The page uses the same glass as the Dashboard. There is one glass in the app, not one per page.

Limits:

- Nothing the page can do today is lost, except what section 9 lists.
- Money out stays red and money in stays green. Lists show whole rupees. Details show paise.
- No new facts about people. Names, tags and shares come from the People feature as they do today.
- Nothing about a payment is sent to AI or to Logo.dev beyond what is sent today.

Not in this work: the phone app, the other web pages' move to glass, selecting several payments at once,
exporting, and undoing a delete.

What would make this a failure even if it works: a prettier page whose totals disagree with the
Dashboard, or a category change that quietly alters other payments.

## 3. Approaches considered

| Approach | For | Against |
|---|---|---|
| **A. New page parts, totals worked out on the server (chosen)** | Figures match the rest of the app at any number of payments. The page file, 1,883 lines today, is split into parts that can be tested alone. | Needs server work first. |
| B. Restyle the current page and keep adding up in the browser | Fastest. No server work. | Keeps the 5,000-row limit and the figures that disagree. Bars by category for years of payments would mean downloading all of them. |
| C. A new page beside the old one, with a switch to go back | Easy to go back. | Two pages to keep correct while both exist, and every link into the page has to work in both. Reverting one change gives the same safety. |

The owner approved the look in the mock-up on 2026-12-27. Approach A is the builder's recommendation and
is approved together with this document.

## 4. The page, top to bottom

1. **Top bar.** The app's own, with glass. On this page its search box filters the list as you type
   (section 5.5). There is no second box.
2. **Title and dates.** "Transactions" on the left. On the right a date button that names what is shown:
   "All dates", "October 2026", or "5 Oct 2026 to 20 Oct 2026". Its menu lists All dates, every month
   that has payments, and From and To boxes. In a month, arrows beside it move one month back or forward.
3. **How far the statements go.** One line from each account's `lastStatementPeriodEnd`: "Statements go up
   to 26 Dec for HDFC Savings, 15 Dec for ICICI Credit Card." In a month that is not fully covered it says
   so instead: "December is not complete." An account with no statement is left out. With no statements at
   all the line is not shown.
4. **Summary card** (section 5).
5. **Filters.** All, Money out, Money in; then Category, Account and Filters; then the Quick sort button.
6. **Chips** for every filter that is on, each with a cross.
7. **The list,** grouped by day (section 6).
8. **Payment details** beside the list, opened by clicking a payment (section 7).

The page opens on All dates, newest first. A link that carries dates, a category, a payee, a person or a
search always wins over that.

## 5. Summary card, dates and going back

### 5.1 What it shows

The dark card from the Dashboard (`.flow-hero`), with:

- a line saying what the figures cover, such as "October 2026, HDFC Savings, Shopping";
- **Spending**, **Money received** and **Payments**;
- one bar per month on All dates, one bar per day inside a month;
- the top four categories with amount and share, then "N others", which expands. Clicking one filters by it;
- "What is counted?", which opens a short explanation.

Bars are built from the same four category colours, with everything else in grey. A green dot marks a month
or day when money came in. All dates shows the newest 12 months of bars. The figures still cover all dates,
and when there are more months the card says "Bars show the newest 12 months." A chosen range of up to 31
days gets day bars and a longer one gets month bars. One day taller than the rest is cut short with a gap
near its top so the others stay readable; its label and tooltip give the real figure.

With Money out on, Money received is hidden. With Money in on, Spending, the bars' colours and the
categories are hidden, since they would be zero.

### 5.2 What counts

The figures use the rules the Dashboard and Reports use: `ReportRows`, `RefundNetting` and `FlowTotals`,
through the same calculation as `ReportService.totalsOf`. `ReportRowsGuardTest` and
`IncomeSingleEntryPointTest` already fail the build for code that goes around them.

In plain words, and in "What is counted?" when it applies to the payments shown:

- Transfers between your own accounts, investments, duplicates and replaced payments are listed but not
  counted.
- A refund comes off the purchase it was for, in the purchase's month. It is not money received.
- A shared bill counts only your share. Money lent or paid back is not spending.
- Money in that Fynora has not been able to place is listed but not in Money received, with the amount:
  "₹4,000 received is not counted yet."
- Payments dated in the future are not counted.
- Your part of bills friends paid is added when only dates or a category are chosen, with the amount named,
  because no payment in the list shows it. This replaces `FriendBillsNote` on this page.

This differs from the mock-up, which said refunds are part of money received. The mock-up was wrong: that
would disagree with the Dashboard.

**Payments** is the number of rows in the list, so it can be larger than the number counted.

### 5.3 Going back

- Clicking a month's bar opens that month. Clicking a day's bar shows that day, with the month's bars still
  there and the day marked.
- The card's first item is a back button that goes up one level: from a day to its month ("‹ October
  2026"), from a month or a chosen range to all dates ("‹ All dates"). Filters stay on.
- After opening a month, keyboard focus moves to the back button. After going back it returns to the bar
  that was opened.

### 5.4 The address holds what is shown

The page reads its state from the address and nowhere else. This replaces today's copies of the address
kept in page state, and the effects that keep them in step.

| In the address | Meaning |
|---|---|
| `from`, `to` | A whole month is the month view. The same date twice is that day, inside its month. Anything else is a range. |
| `q`, `category` or `categoryId`, `payee`, `person` | As today. `category` (a name) is resolved to an id once the categories load. The list waits for that, as today. |
| `account`, `type`, `status`, `intl`, `review`, `min`, `max` | New, one per filter. |
| `sort=1` | Quick sort is open. |

- Changing the dates adds a step to the browser's history, so Back undoes it. Changing a filter or typing a
  search replaces the current step, so Back does not walk through every letter.
- An open payment is not in the address, so no link names a payment.
- A malformed value is ignored, by the existing rules in `ledgerUrlFilters.ts`.
- Links with `payee` or `person` still show that payee's payments alone, and offer "Show everyone's
  payments". The heading rules in the current page (`payeeHeading`) stay.

### 5.5 Search

- The top bar's box is the page's search. On this page it filters after a 300 ms pause, needs no Enter, and
  shows the current `q`. On every other page it works as today: Enter goes to Transactions.
- "Ask Fyn: …" under the box stays as it is.
- With a search on, the heading is "Search results for “…”". Starting a search takes the dates out of the
  address, so all dates are searched, and clearing it puts them back. Dates chosen while a search is on
  narrow it. A link that carries both a search and dates keeps both.
- The box's hint becomes "Name, amount or bank reference" on this page. The server must learn two of those
  (section 8.2).

## 6. The list

- Grouped by day: "Friday, 25 December" and what was spent that day. With money in as well: "₹379 spent,
  ₹92,000 received".
- Each row: the shop's logo or initials (`MerchantLogo` with the server's `logoDomain`; a person icon for a
  person), the title from `rowTitle`, the account's name, the category with its pale icon tile, and the
  amount. A shared bill also shows "Your share ₹1,000".
- Words appear under or beside the title only when they say something: "Check category" with an amber dot,
  "Transfer", "Duplicate", "Refund", "Reversed", "Investment", "Replaced", "International", the card
  instalment label, and "Bank correction". Ordinary payments show none. "Categorized", "Reviewed", "Auto"
  and "Manual" are no longer on rows; the details say who chose the category.
- Forty rows, then "Show more", continuing after the last row with the server's existing `after`. This
  replaces page numbers and rows per page.
- After an edit or a delete the list keeps its length and scroll position.
- The totals are cached under the same `transactions` key as the list, so every screen that already refreshes
  the list after a change (People, Quick sort, imports) refreshes them too.
- Staying on the page for a moment still completes "Review transactions" in the getting-started checklist.

### 6.1 Changing a category from the row

1. Click the category. A menu opens with a search box, the categories, and "New category". It is
   `CategoryCombobox`'s list and rules, including "did you mean" and editing or deleting your own
   categories, opened from the row.
2. Pick one. When other payments from the same payee would be affected, the menu asks "Shopping for which
   payments?": **Only this one**, or **All 8, and future ones**. It says how many you sorted yourself and
   will stay as they are. Nothing is saved until you answer. Closing the menu saves nothing.
3. A short message confirms it. "Only this one" offers **Undo** (section 8.4). "All" does not, because
   Fynora has also learned from it. Its message says how many changed.

`useCategoryScopePrompt` keeps its rules, including the "Is this person still your Cook?" question and what
happens when the lookup fails. Only where the question is drawn changes.

If saving fails, the row keeps its old category and the message says so.

### 6.2 New category

Name, colour and icon, with a live preview. While the person types, an icon and colour are suggested from
whole words in the name; "Cat food" suggests a cat, and an unknown word suggests the plain tag. The
suggestion stops once they pick either one themselves. A name is at most 80 characters. A name that already
exists says so and offers that category. This replaces the inside of `CategoryCreateEditPanel`, so every
place that opens it gets the new one.

## 7. Payment details

Beside the list from 1180 px, over it from the right on narrower screens, and from the bottom at 600 px and
below. Escape closes it and returns focus to the row. With it open, Up and Down move through the payments,
except while a menu, a dialog or a text box has focus.

In order:

1. Name, logo, exact amount, date, and the amount in the other currency when there was one.
2. **Something to answer**, when there is: "Is Shopping right for this payment?", a refund question
   (`RefundDetails`), or a bank correction with its old and new values.
3. **Category**, with Change, and one line saying why, from the existing explanation, including the evidence
   and confidence behind "More about this".
4. **What a credit counts as** (`CountsAsSection`), for money in.
5. **Facts:** account, your share, statement balance after, bank reference with Copy, repeats every month,
   card instalment note, tags and notes.
6. **What the bank wrote**, in full, and the statement it came from, through `GET /{id}/source`. "Open"
   goes to that statement in Statement History, which
   learns to open one statement by its id (`/app/statements?statement=…`); today it cannot. When the statement was deleted, or there never was one, it
   says which of the two.
7. **Actions:** Edit, Mark as transfer or Not a transfer, Money with people, See all payments with this
   payee, Ask Fyn about this category (when Fyn is on), and Delete.

Actions appear under the conditions they have today. Mark as transfer only on an ordinary payment, Money
with people only when `qualifiesForPeople` allows it. Edit, the transfer picker, the people window, the
bill picker and the bank correction window keep their current content and rules. They get the shared glass
look and nothing else.

Delete asks first: "Delete this payment from Fynora? Your HDFC Savings balance in Fynora may change. Nothing
changes at your bank. This can't be undone."

If someone changes the payment elsewhere while Edit is open, saving is refused with "This payment changed
since you opened it." The latest values load and what they typed is kept (section 8.3).

## 8. Server changes

All of these add to what exists. A phone app already installed sends and receives what it does today.

### 8.1 Totals: `GET /api/v1/transactions/summary`

Takes every filter the list takes, and `by=month` or `by=day`. Returns:

- `count`, `spending`, `received`;
- `categories`: id, amount and count for each category with payments. The Category menu's counts come from
  the same call without the category filter;
- `buckets`: for each month or day with payments: spending, received, count, and spending by category;
- `notCounted`: how many listed rows are in no figure, and separately how much listed money in is waiting to
  be placed;
- `friendBills`: your part of bills friends paid, when it was added.

Rows come from the same conditions as the list, written once and shared, so the two cannot drift. Refunds
are read across all of the person's payments, as `ReportService` does, because a refund and its purchase can
be in different months or on different sides of a filter. Deleted accounts are left out, as in the list.

Day headings use the same endpoint with `by=day` over the dates on screen.

Two totals can differ from a sum, and both are correct: `RefundNetting` stops each category at zero for the
period asked about, so twelve monthly bars may not add up to the all-dates figure exactly. Each bar matches
that month on the Dashboard, and the total matches Reports for the same range.

### 8.2 Search and filters

- `keyword` also matches `referenceNumber`, in the list and in totals.
- A keyword that is a number, with or without ₹ and commas, also matches amounts. "450" matches ₹450.00 to
  ₹450.99. "450.50" matches exactly that.
- A new `needsReview` filter on the list and totals. It leaves duplicates out, as the review list does.
- Spaces around a search are ignored, and a search of only spaces is no search.

### 8.3 Two people, or two tabs, editing one payment

`TransactionDto` gains `version` and `UpdateRequest` accepts it. A save carrying an old version gets 409. A
request without one saves as today. Background work can also raise the version, so the page treats a 409 as
"load the latest and let them save again", never as a dead end.

### 8.4 Undo for "Only this one"

A new table keeps, for each payment, the category choice before its last "Only this one" change:
`Transaction.CategoryChoice` and the category it changed to. `POST /{id}/category/undo` puts it back
through `restoreCategoryChoice`, which already refuses when the category has changed since. It works for ten
minutes. Old rows are removed by a daily cleanup. The
table is added to `AccountPurgeLooseTables`, so deleting an account removes its rows. The browser never sends the old
values, so it cannot set who decided a category.

The migration takes the next free number when it is written. V396 was the highest on 2026-12-27.

### 8.5 More icons and colours

`CategoryPalette` grows to the 86 icons and 18 colours in the appendix. Every icon and colour in use today
stays valid. The web and phone lists gain the same entries. `CategoryPalette` and both lists get a test that
fails when they differ.

A phone app from before this shows a plain grey tag for an icon it does not know and grey for a colour it
does not know. That is how it was built, and it affects only the look.

**The built-in categories change last.** Today the 29 of them share nine colours, and four are pink, so two of
the top four bars can be the same colour. New colours fix that, but changing them at once would turn those
categories grey on every phone that has not updated. So the change waits until a store build with the new
list is live on both stores. Until then two bars may share a colour, and their icons and names tell them
apart. The proposed set is in the appendix. A person's own categories are never changed.

## 9. What goes away

| Today | Instead |
|---|---|
| Slogan and picture | Nothing. The space goes to payments. |
| Total Spent, Transactions, Top Category cards | The summary card |
| This Month card with its budget bar | Nothing here. Budgets and the Dashboard show it. |
| The page's own search box | The top bar's |
| Category chips row | The categories in the card, and the Category menu with counts |
| Page numbers and rows per page | Show more |
| Status and account columns | Words on the row when they say something; the account under the name |
| Balance on every row | Payment details |

## 10. Quick sort

- A button beside the filters: "3 payees to check, Quick sort". Hidden when there is nothing to sort and on
  one person's payments, as today.
- It opens `QuickSortCard` in a panel under the filters, with its questions, answers, skips, tags and
  percentage unchanged. "See all waiting payments" stays at the bottom of the panel, with the same three
  cards behind it.
- The Dashboard's "Sort it", its money flow link, `QuickSortCta` and `AiSortCard` lead here expecting to see
  the questions. They change to `/app/transactions?sort=1`, which opens the panel.

## 11. Look

- `/app/transactions` joins the glass routes in `App.tsx`. Panels, bar, menus, card and background are the
  shared classes in `index.css`. No colour, blur or shadow is defined for this page alone.
- Blur only on the top bar, menus, and details when they lie over the list. The list has none, so scrolling
  stays light.
- Icon tiles are a pale tint of the category's colour with the icon in the full colour. In dark they are a
  deep tint with a lightened icon.
- The selected row has a thin outline, because a filled one made red and green too faint.
- Moving parts: the bars grow once on arrival, and a category's icon pops when changed. Neither happens when
  the device asks for less motion.
- With reduced transparency, or a browser that cannot blur, panels are solid. The shared rules already do
  this.

Text on every surface reaches 4.5 to 1 in both themes, over the lightest and darkest part of the background.
`glassContrast.test.ts` gains the selected row, the tiles (3 to 1 for icons) and the bars on the dark card (3
to 1). The bars use a lightened form of each category's colour: as they are, navy, slate, forest, brown and
rose fall between 1.7 and 2.8 to 1 on that card. Buttons are at least 44 px tall on touch screens. The bars are one stop for the Tab key, moved
through with the arrow keys, and each has a spoken label with its date and amounts.

## 12. States

| State | What is shown |
|---|---|
| Loading | Skeleton of the card and rows, after the usual short delay. Filters stay usable. |
| New filter loading | The old rows stay, dimmed, until the new ones arrive. Old totals are never shown under a new label. |
| Totals fail, list works | "—" for the figures and "Couldn't load the totals. Try again." Never ₹0. |
| List fails | "Couldn't load your payments" and Try again. Filters are kept. |
| No payments at all | "No payments yet", and Import a statement. No card. |
| Nothing for a search | What was searched and over which dates, and Clear search. |
| Nothing for the filters | "No payments match these filters", and Show everything. |
| A month with no statement | Says so, and offers to import one. |
| Offline or an older server | The totals endpoint is missing: the page behaves as "Totals fail". |

## 13. Building it

Each step is its own pull request and leaves the app working.

1. **Server: totals, search and the review filter** (8.1, 8.2).
2. **Server: undo and version** (8.3, 8.4).
3. **Icons and colours** in the server, web and phone lists, and the new category box (8.5, 6.2).
4. **The web page** (sections 4 to 7 and 9 to 12), replacing the current one. The page file is split into the
   address reader, the summary card, the filters, the list, the details and the existing windows.
5. **Built-in category colours**, by migration, after a store build containing step 3 is live on both stores.

Then, each with its own design: the other web pages move to the same glass, and the phone's Transactions
screens.

Going back: step 4 can be reverted alone, since the server steps only add. After step 5, going back needs
another migration with the old colours, listed in `DefaultCategories` history.

## 14. How we will know it is right

- For the same person and month, Spending and Money received equal the Dashboard's and Reports', with
  linked and unlinked refunds, a partial refund, a shared bill, a loan, a friend's bill, a transfer, an
  investment, a duplicate and a future date in the data. Tested on the server at value level.
- The rows behind the list and the totals are the same set for every combination of filters. Tested against a
  real database.
- Totals for 20,000 payments are measured before step 4 starts. If All dates takes over one second on the
  test database, the grouping moves into the query before going on.
- "Only this one" then Undo leaves the payment exactly as it was, including who chose the category. Undo is
  refused after another change, after ten minutes, and for another person's payment.
- Every link into the page in the web app (found by searching the code for `app/transactions`) opens the same payments as before.
- Back works from the page's button and the browser's: day, month, all dates, and after arriving by link.
- The current page's tests (2,398 lines) are gone through one by one. Each is kept, moved, or removed with
  its reason in the pull request.
- Looked at in a real browser: 1440, 1024, 768 and 390 wide, both themes, keyboard only, and with less
  motion and less transparency turned on. Scrolling is also tried on a slower laptop.

## 15. Choices made here, open to correction

1. Refunds come off spending instead of counting as money received (5.2). The mock-up differs.
2. Going back from a day always leads to its month, even if a longer range was chosen before. The mock-up
   went back to the range.
3. Built-in category colours arrive last, after the phone build (8.5).
4. The This Month budget card is dropped from this page (9).
5. Undo only for "Only this one", for ten minutes (8.4).
6. "Open" beside the statement goes to Statement History, not to the row inside the file.

## Appendix: icons and colours

Colours: red `#dc2626`, orange `#ea580c`, yellow `#d97706`, olive `#4d7c0f`, green `#16a34a`, forest `#166534`, teal `#0d9488`, sky `#0284c7`, blue `#2563eb`, navy `#1e40af`, indigo `#4f46e5`, purple `#7c3aed`, magenta `#c026d3`, pink `#db2777`, rose `#be123c`, brown `#92400e`, slate `#334155`, gray `#6b7280`.

| Group | New set of icons |
|---|---|
| Food and drink | `utensils`, `coffee`, `cookie`, `pizza`, `sandwich`, `soup`, `ice-cream-cone`, `cake-slice`, `wine`, `apple`, `milk`, `shopping-basket` |
| Home and bills | `home`, `zap`, `droplets`, `flame`, `wifi`, `smartphone`, `tv`, `sofa`, `washing-machine`, `wrench`, `spray-can`, `key`, `lightbulb` |
| Travel | `car-front`, `bike`, `bus`, `train-front`, `fuel`, `square-parking`, `plane`, `hotel`, `luggage`, `tree-palm`, `map-pin` |
| Shopping | `shopping-bag`, `shirt`, `footprints`, `watch`, `gem`, `glasses`, `laptop`, `headphones`, `gift`, `scissors`, `sparkles` |
| Health and family | `heart-pulse`, `pill`, `stethoscope`, `dumbbell`, `baby`, `users`, `heart-handshake`, `dog`, `cat`, `paw-print`, `flower-2` |
| Fun and learning | `clapperboard`, `gamepad-2`, `music`, `ticket`, `volleyball`, `trophy`, `camera`, `party-popper`, `book-open`, `graduation-cap`, `pencil` |
| Money and work | `banknote`, `coins`, `piggy-bank`, `sprout`, `landmark`, `credit-card`, `percent`, `receipt`, `shield`, `briefcase`, `building-2`, `hand-heart`, `undo-2`, `arrow-left-right`, `tag`, `star`, `globe` |

The icons in use today that are not in this table (`shopping-cart`, `car`, `film`, `trending-up`, `repeat`,
`refresh-cw`, `arrow-down-circle`) stay valid for categories that already have them.

Built-in categories, step 5:

| Category | Icon | Colour |
|---|---|---|
| Salary | `briefcase` | olive |
| Interest & Cashback | `coins` | indigo |
| Rent | `home` | purple |
| Household help | `spray-can` | sky |
| Groceries | `shopping-basket` | green |
| Dining | `utensils` | orange |
| Transport | `car-front` | blue |
| Utilities | `zap` | teal |
| Shopping | `shopping-bag` | pink |
| Health | `heart-pulse` | red |
| Personal Care | `scissors` | rose |
| Entertainment | `clapperboard` | magenta |
| Investments | `sprout` | forest |
| Fees/Interest | `percent` | slate |
| Transfer | `arrow-left-right` | gray |
| Friend Repayment | `heart-handshake` | teal |
| Personal Transfer | `users` | sky |
| Loan EMI | `landmark` | brown |
| Insurance | `shield` | navy |
| Education | `graduation-cap` | indigo |
| Subscriptions | `tv` | yellow |
| Travel | `plane` | sky |
| Gifts & Donations | `gift` | rose |
| Pets | `paw-print` | brown |
| Home & Furnishing | `sofa` | yellow |
| Taxes | `receipt` | slate |
| Cash Withdrawal | `banknote` | forest |
| Business Expenses | `building-2` | navy |
| Other | `tag` | gray |
