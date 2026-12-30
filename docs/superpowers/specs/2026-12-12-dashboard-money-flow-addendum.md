# Dashboard redesign: approval addendum

12 December 2026. Closes the open points in the V3 final review. Where this and the V3 design differ, this
wins. The visual direction is approved and not repeated here.

**Resolved** means the rule is decided, and shown working in the prototype where it is visible. Its
production tests are listed at the end. **Accepted** means a known limit, with the reason. **Open** needs
something only Sid can see or approve.

| # | Point | Status |
|---|---|---|
| 1 | Figures add up exactly | Resolved, one accepted limit |
| 2 | "3 accounts, complete to 30 Nov" | Resolved |
| 3 | Old figures under a new month | Resolved |
| 4 | What the bar adds up to | Resolved |
| 5 | "At least ₹X" | Resolved by a new rule; V3's claim was wrong |
| 6 | Investments and Left over | Resolved |
| 7 | Trend API | Resolved; it needs new fields |
| 8 | Category drill-down | Resolved; it needs new fields |
| 9 | Each account's loaded data kept separate | Resolved: live on web (#2821) |
| 10 | Needs you and notices | Resolved |
| 11 | Undoing a phone release | Resolved by a server switch; V3's plan was not possible |
| 12 | Dashboard and Reports agree | Resolved by changing the order of work, one accepted limit |
| | Logo.dev | Terms checked. The free plan is in use, so the website carries the credit (#2829) |

## 1. Figures add up exactly

The server sends whole rupees for display next to the exact amounts, so web and phone cannot differ.

1. Income, expenses, uncounted and invested each round half up.
2. Kept, or the amount over, is shown income less shown expenses. Left over is shown Kept less shown
   Invested.
3. The server rounds the whole category list once: every category rounds down, and the spare rupees go to the
   largest fractions, earlier rows first. The list then adds up to the shown expenses.
4. "The rest" is the sum of the categories not named, so web (five names) and phone (three) always show the
   same figure for the same category. Corrected while writing the plan.
5. The result code is chosen from the shown rupees, so "You kept ₹0" cannot appear.

Checked on 20,000 random months with paise: no total was off, "The rest" was never below zero, and no
category moved by a whole rupee. Rounding never turned kept into overspent or the reverse.

**Accepted:** "at least" is to the nearest rupee, so the shown bound can be up to ₹1 above the exact one.
Rounding it down instead would make the same month's income or expenses differ from Transactions by ₹1.

## 2. Coverage wording

"3 tracked accounts · Statements through 30 Nov". The word "complete" is gone.

`COMPLETE` is replaced by two codes:

- `REACHES_END`: the printed statement periods of every account reach the end of the month.
- `UNKNOWN`: an account has no printed period, such as a CSV or a cash wallet. The header adds "1 can't be
  checked" and the hero says which one.

`ONGOING` and `STATEMENTS_MISSING` stay. When accounts stop on different days, the short one is named:
"Through 12 Dec, HDFC Card through 8 Dec".

Coverage must come from printed periods (`AccountCoverageService.printedSpansOverlapping`).
`MonthComparisonGate.isPartialBoundaryMonth` uses the first and last transaction dates, so a statement to
30 November whose last payment was on the 28th would wrongly read as incomplete. `StatementReachService`
gives the newest date across accounts, so alone it would hide an account that is behind.

## 3. Changing month

A month already loaded changes title and figures in the same frame. A month not loaded shows its title over
grey shapes until its figures arrive. Amounts count up only on first load, because counting from the old
month would show old figures. The prototype is checked on every frame of the change. Offline, a month that
was never saved says so and shows no figures.

## 4. What the bar adds up to

| Result | The bar adds up to | Also shown |
|---|---|---|
| Kept, kept at least | recognised income | Invested and Left over, or Kept |
| Even | income and expenses, which are equal | |
| Overspent | expenses | a line where income ends, red over it |
| Overspent at least | expenses | the red part starts after income plus uncounted money |
| No income, unsettled | expenses | uncounted money in its own line, never in the bar |
| Nothing | no bar | |
| **Invested only** (new) | no bar | "You invested ₹20,000. No income or spending in these statements." |

`INVESTED_ONLY` is added because V3 would have said "No money came in or went out" in a month with a SIP.

## 5. "At least ₹X"

V3 said no answer can lower Kept. That holds when an answer changes only the payment it is given on. It is
**false** for the main button, which applies the answer to every payment from that sender
(`InflowKindService.setChoice`, scope `SENDER`). If Fynora had already counted some of that sender's money
as income, the answer takes it out.

Tested with the real classes (`ReportService.totalsOf`, `FlowTotals`, `RefundNetting`, `InflowChoices`) on
20,000 random months, 13,445 of them with uncounted money:

| Answer applies to | Kept ended below the range | Above the range |
|---|---|---|
| this payment only | 0 | 0 |
| a share of a bill in the same month | 0 | 0 |
| the whole sender, with V3's rule | **1,680** | **883** |
| the whole sender, with the rule below | 0 | 0 |

**New rule:** when a sender with uncounted money also has money this month that Fynora decided by itself,
the result is `UNSETTLED`, never "at least". In the random data 5,490 months moved to `UNSETTLED`. How often
this happens to real customers is not measured. Category rules learned from an answer take a similar path
and get the same test in the first pull request.

**Accepted:** the range covers money recorded so far. A refund or share that arrives in a later month and
belongs to this month's bill can still lower this month's expenses, as it does in Reports today.

## 6. Investments and Left over

- "₹X of it is invested" becomes "Invested ₹X". Nothing suggests this month's income paid for it.
- Choosing Left over says "Not your bank balance."
- "How this is worked out" adds: "We compare totals for the month. We don't trace whether this month's
  income paid for an investment." and "Left over isn't your bank balance. Some may have paid an earlier card
  bill or moved to another account."
- When more was invested than kept: "₹40,000 went into investments, more than you kept, so part of it came
  from other money."

## 7. Trend API

`ReportTrendPoint` has only `month`, `income`, `expense`, `transactionCount` and `complete`, so it cannot
tell "kept at least" from "kept", or name a month as unsettled. `ReportService.totalsOf` already works out
uncounted money and drops it. Each month gains `result`, `coverage`, `uncounted`, `invested` and the shown
rupees, from the same class as the hero. All are additions, so installed phone apps are unaffected. The
limit stays 12 months.

## 8. Category drill-down

Today a category's list can differ from its total. `lib/ledgerUrlFilters.ts` says so, because the total has
refunds taken off and leaves out duplicates and transfers. Categories are also grouped by name in one place
(`DashboardService.categorySpendForMonth`) and by id in another (`RefundNetting.spendTotal`).

- Each category carries its id, its total and the amount given back, and both places group by id.
- A chosen part reads "Groceries ₹14,820, 10% of what came in, after ₹380 back", with "See payments".
- The list shows the refund as its own row and says duplicates and transfers aren't in the total.
- `GET /transactions` cannot filter on "no category", so **Uncategorized** does not open a list. It offers
  "Sort them", which opens the review queue, and only when something is waiting there.
- Back returns to the same scroll position, with the same part still chosen.

## 9. Each account's loaded data kept separate

Web keeps a separate store of loaded data for each signed-in account (#2821, live since before the new
dashboard). The phone empties both its loaded and its saved data on sign-out (`clearLocalState`).

## 10. Needs you, and the one notice

**Needs you.** Today's order is not fixed: rows follow `findByUserId`, which has no `ORDER BY`. The new list
has one row per kind, in this order: card bill, low balance, budget reached, payments to sort, duplicates,
missing statement. Several of one kind share a row ("2 card bills due, first on 18 Dec"), led by the
earliest date, then the largest amount, then the account name. Six rows is the most there can be, so all
are shown. Nothing can push another out, and "Show all" is not needed.

**Notices.** Getting started has no dismiss button today, so in a single slot it would hide the others until
finished. The order stays as in V3, with two rules added: the notice says "1 of 3, next" so every one can be
reached, and one left unanswered on three separate days moves to the back of the line. Both are remembered
per account on the device, as Quick sort is now.

## 11. Undoing a phone release

V3 relied on an over-the-air update. Those are **switched off** (`updates.enabled: false` in
`app.config.ts`, security finding FYN-01, 9 December), and should stay off until updates are signed.

Instead, a switch on the server:

- The existing admin feature flags gain `DASHBOARD_MONEY_FLOW`. Its value travels in the dashboard answer
  the phone already requests.
- The phone keeps today's dashboard for **one release**. Switch off, and the next refresh shows it again,
  with no store release. With no answer, the phone uses the last value it saw.
- The server keeps every field the old dashboard reads, which installed apps need anyway.
- The old screen is deleted in the release after.

The phone's bottom bar is not changed (Sid, 12 December). Web is undone by reverting and redeploying.

## 12. Dashboard and Reports agree

For income ₹1,00,000, expenses ₹90,000 and ₹80,000 uncounted, the new dashboard says "at least ₹10,000"
while Reports says "You kept 10% of what you earned". `SavingsRate` withholds its percentage only when
uncounted money is larger than income. Advanced Reports and the health score have similar lines.

Reports, Advanced Reports and the health score will use the same result code, and that work moves from last
to **before** either dashboard. Delivery becomes four pull requests, each undone alone:

1. Server: money flow, coverage, trend, Needs you, shown rupees, switch, shared test cases.
2. Reports wording on web and phone, and the homes for moved features.
3. Web dashboard.
4. Phone dashboard.

**Accepted:** a phone that has not been updated keeps today's Reports wording until it is.

## Logo.dev

Read on 12 December from Logo.dev's own pages.

| Question | Answer |
|---|---|
| Credit link | [Needed](https://www.logo.dev/docs/platform/attribution) for a commercial product on the free plan, not on paid plans. It goes on a public web page or the store listing. A link inside the app is not needed. |
| Phone use | Allowed. The [publishable key](https://www.logo.dev/docs/platform/api-keys) is meant for web and phone apps. |
| Limiting the key to our domains | This rejects requests that don't name a website. Phone apps often don't, so it could stop logos on the phone. Test before turning it on. |
| Caching | Images may be [kept 24 hours](https://www.logo.dev/docs/platform/caching) by the browser or phone. [Saving our own copies](https://www.logo.dev/docs/platform/self-hosting) from the image address is not allowed. |
| Privacy | Logo.dev [records](https://www.logo.dev/legal/privacy) the IP address, the domain asked for and the time, and deletes these logs within 120 days. A bank logo therefore tells it that someone at that address uses that bank. |

Our Privacy page says the phone app asks for **merchant** logos only. That line changes before bank logos
reach the phone, and the app stores' privacy answers are checked at the same time.

The account is on the free plan (Sid, 13 December), so "Logos provided by Logo.dev" is in both public footers
(#2829) and stays while it is. The page still has to be submitted in their dashboard.

## Visual refinements

| Asked for | Done in the prototype |
|---|---|
| Larger income and expenses | a third larger on web, 40% on the phone |
| Compact categories on the phone | three to a row under the bar. The hero is 515 pixels tall, from 606. "All categories" opens the full list |
| Clear selection | outlined on the phone; on web a click keeps it, Escape clears it |
| Shortcut to today | a "Today" button beside the month |
| Touch targets | every phone button is at least 44 by 44 |
| Small text | labels under and above the bar, and the key, are larger |
| Keyboard | arrow keys move along the bar, Tab reaches "See payments" |

New states: exactly even, only an investment, invested more than kept, no income with money not counted,
overspent with money not counted, several statements missing, and phone offline.

Not yet checked, because they need the real apps: an iPhone and an Android phone, the real iOS glass,
the bottom bar over the dark hero, Safari, Firefox, a screen reader and scrolling speed. These stay as checks in
steps 3 and 4.

## Tests that go with the first pull request

- The rounding rules, as one shared file of cases read by the server, web and phone.
- The "at least" test above on every kind of answer, both scopes, shares of bills and learned rules.
- Every result with every coverage code, including a statement whose last payment is before its last day.
- Each category's payments less what came back equals its total, including deleted categories.
- An installed phone build reads the new answers without change.

## Decided while building

- The exit question for customers whose paid plan ended (#2827) comes first in the one notice slot.
- A notice being read stays until it is dealt with, the reader asks for the next one, or the page is opened again.
- On the phone, tapping a month in the six-month chart scrolls up to its answer (Sid, 13 December).
- On the phone, the clock and battery icons turn light while the dark hero is behind them.
- On the phone, the largest words stop growing at 1.8 times, because they broke in the middle beyond it.
- "Why?" beside Expenses is on the phone too, and for any month on both apps (Sid, 29 December). It is there only
  when that month and the one before are both whole, the rule Reports compares by.
- The three budgets shown are the closest to their limit.
