# Dashboard redesign: money flow (web and phone)

Date: 2026-12-12. Version 3: version 2 after Sid's review, then the Plus badge, glass on both apps and
every logo. Direction B is approved, and built in #2823, #2826, #2828 and #2830.

> The visual direction was approved on 12 December 2026. The
> [approval addendum](2026-12-12-dashboard-money-flow-addendum.md) corrects the money, coverage, rollback and
> delivery rules below, and wins where the two differ.

## Why

Sid found both dashboards childish rather than premium, the greeting above all, and asked for a new design.

Today both pages open with a greeting. Web adds an emoji, a quote and a line chart drawn from fixed
points. About twelve web cards then carry nearly equal weight. Nothing on the page says what happened to the money.

## What changes from today

| | Today | New |
|---|---|---|
| Top of the page | a greeting; on web also an emoji, a quote and a drawn chart | the month, and one sentence: "You kept ₹66,446 of the ₹1,45,000 that came in." |
| Income, expenses, savings | separate cards on web, one summary card on the phone | one bar showing where the income went and what was kept |
| Spending by category | its own ring chart | parts of that same bar; choosing one shows its share |
| Cash flow | a line chart | six small bars, one per month; pick one to open that month |
| This month and today's balances | mixed together | two named parts: the chosen month, and "Where you stand today" |
| Warnings and tasks | Next Actions, Detected Issues and banners in several places | one "Needs you" list, with a shortcut at the top |
| Unclear months | a note beside the figures | the sentence itself says "at least", "so far" or "isn't settled yet" |
| Banners | can stack up | one at a time |
| Web look | about twelve similar solid cards | fewer glass panels on a soft backdrop, with one dark main panel |
| Phone look | glass cards, many sections | the same glass, fewer sections, the same order as web |
| Movement | mainly numbers and the health score animating in | the bar fills once and reshapes when the month changes |

Moved to other pages: savings rate and the change from last month (already in Reports), totals for custom
dates (Reports on web), upcoming payments and confidence (Insights).

Not changed: the logo, Plus badge, sidebar, phone bottom bar, how income and expenses are calculated, and the
health score.

## Goals

1. The first thing on the page is the answer: what came in, where it went, what was kept.
2. Every figure says how sure it is. Trust comes before looks.
3. The chosen month and today's position are never mixed.
4. Nothing the user can only do on the dashboard is lost.
5. Web and phone show the same facts, worked out once on the server.

## Non-goals

- No change to what counts as income or expense, or to the health score.
- No sidebar or More menu regrouping.
- No hide-amounts setting. Neither app has one today, so there is nothing to respect yet. The phone's
  existing screenshot block on this screen stays.

## Anti-goals (failure even if it works)

- A confident "You kept" sentence when the data cannot support it.
- A bar whose parts do not add up to the figure in the headline.
- A partly imported month that reads like a finished one.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| A | Net worth first, with key numbers | Calm and familiar, close to other finance apps |
| **B (chosen by Sid)** | **Money flow: a sentence and one bar showing where the income went** | More distinctive; needs its own wording for every uncertain month |

## What the code says about the review points

| Point raised | What the code does today | Result |
|---|---|---|
| Categories may not add up | Version 1 was wrong. `monthlyExpense` leaves out investment payments, but `spendByCategory` keeps them (`RefundNetting.excludingInvestmentTransfers`, pinned by `DashboardServiceTest`). With one SIP the bar would be longer than the income. | Investments get their own part of the bar |
| "Income is less than uncounted" is a weak test | Correct. But no new threshold is needed, because the range is exact (next section). | "At least ₹X" replaces the threshold |
| "You kept" may not mean savings | It means income minus expenses. Reports already uses "Kept" for the same figure. | Keep the word, show the invested part, add "How this is worked out" |
| Ongoing month and missing statements differ | The server knows both, but version 1 gave them the same words. | Two separate wordings |
| Hide-balance setting | None exists in either app. | Non-goal |
| Why expenses changed | `expenseCategoryMovers` is built from the list that includes investments, so a larger SIP can be given as the reason expenses rose when expenses never included it. | Fixed in the server step |

## Money rules

### What "kept" means

Kept = income − expenses, both as the server already works them out:

| Movement | Effect |
|---|---|
| Transfers between own accounts, duplicates, replaced statements | left out |
| Credit card purchases | an expense on the day of purchase |
| Paying the card bill | left out when the payment is matched to the card |
| Investments such as a SIP | not an expense; shown as the invested part of Kept |
| Money from selling investments, or a loan received | not income |
| Loan EMI | an expense, including the part that repays the loan |
| Refund matched to a purchase | reduces that purchase, in the purchase's month |
| Refund with no matching purchase | reduces its own category in its own month, never below zero |
| Money from people, cash deposits, unexplained credits | uncounted until the user says what it is |

Kept is therefore not the change in the bank balance. "How this is worked out" opens these rules in
plain words inside the hero.

### How uncounted money changes the answer

Once the user names uncounted money, it becomes income, a refund, a share of a bill, or money that does
not count. When the answer changes only that payment, none of these lowers Kept. So for income I, expenses E
and uncounted U, Kept lies between **I − E** and **I − E + U**. An answer for a whole sender can also move
money already counted; those months read `UNSETTLED` (addendum, section 5). The rule:

| Result code | Test | Headline |
|---|---|---|
| `NOTHING` | I, E and U all 0 | No money came in or went out. |
| `NO_INCOME` | I = 0, U = 0 | You spent ₹E. No income in these statements. |
| `KEPT` | U = 0, I > E | You kept ₹(I − E) of the ₹I that came in. |
| `EVEN` | U = 0, I = E | You spent everything that came in. |
| `OVERSPENT` | U = 0, I < E | You spent ₹(E − I) more than came in. |
| `KEPT_AT_LEAST` | U > 0, I > E | You kept at least ₹(I − E) of the ₹I counted as income. |
| `OVERSPENT_AT_LEAST` | U > 0, E > I + U | You spent at least ₹(E − I − U) more than came in. |
| `UNSETTLED` | any other U > 0 | You spent ₹E. What you kept isn't settled yet. With E = 0: ₹U came in. Tell us what it is. |

Rows are tested in this order. Example: income ₹1,00,000, expenses ₹90,000 and uncounted ₹80,000 reads
"You kept at least ₹10,000", followed by "₹80,000 more came in and isn't counted yet".

The range covers uncounted money only. A missing statement can move Kept either way, which is why
coverage has its own wording. `SavingsRate` keeps its current rule for the percentage in Reports. The
hero shows no savings percentage when U > 0.

### How complete the month is

| Coverage code | When | Wording added |
|---|---|---|
| `REACHES_END` | a past month where every account's printed statements reach the end | none |
| `UNKNOWN` | a past month where an account has no printed period, such as a CSV | "1 can't be checked" |
| `ONGOING` | the current calendar month | "So far in December, you've kept…" and the dates covered |
| `STATEMENTS_MISSING` | a past month with a gap, a partial first or last month, or an account whose statements stop short | "On the statements you've added, you kept…", the accounts when known, and an Import link |

An ongoing month with an account behind also names that account. A known limit: an account whose
statements simply stop is judged only in the newest two months (`MonthComparisonGate.RECENT_MONTHS`), so
a closed card does not block months forever. Older months rely on gaps between statements. Accounts with
no printed period, such as a CSV, cannot be judged and are not flagged.

### One answer from the server

`DashboardSummaryDto` and `ReportDto` both gain `moneyFlow`, built by one class:

- `result`, `coverage`, `coveredFrom`, `coveredThrough`, `behindAccounts` (there can be more than one; the
  apps name the first and say "and 1 more")
- `income`, `expense`, `kept`, `uncounted` (amount, count, main reason), `invested`
- `categories`: name, id and amount, investments left out, so they always sum to `expense`

`RefundNetting.spendTotal` and this list use one shared grouping by category id, so they cannot drift.
The apps choose words and layout from the codes. They never compare amounts to decide a state. An app
that gets no `moneyFlow` shows income and expenses as plain figures, with no sentence or bar.

Amounts stay exact on the server, which also sends the whole rupees to show. It rounds the category list as one,
so any categories named plus "The rest" always add up to the headline. The full rule is in the addendum, section 1.

## The page

```
[search transactions]                         [+ Add Transaction] [Ask Fyn] [theme] [bell] [help]
November 2026 v   3 tracked accounts · Statements through 30 Nov                 [4 need you] [Import statement]
+------------------------------------------------------------------------------------------------+
| You kept ₹66,446 of the ₹1,45,000 that came in.                   Income        Expenses Why?  |
|                                                    |------------- Kept ₹66,446 -------------|  |
| [ Rent     |Groceries|Dining|Shopping|Fuel|Rest |  Invested   |  Left over               ]     |
| How this is worked out                                                                         |
+------------------------------------------------------------------------------------------------+
  one notice at most (Quick sort, or getting started)
  November's transactions                      |  Six months, one flow bar each, pick a month

  WHERE YOU STAND TODAY, 12 December
  Net worth ₹3,58,790, and accounts            |  Needs you
  December's budgets, and goals                |  Financial health: 76, Good. See details
```

The phone uses the same order in one column: FYNORA row with the Plus badge, month, hero with its list,
notice, the month's transactions, six months, then today: net worth with accounts, Needs you, budgets and
goals, health.

Two things differ from the prototype. The phone's month picker opens as the app's bottom sheet, not a
small menu. The six-month list also has the 3, 6 and 12 month choice.

### Two parts, clearly named

- **The chosen month:** hero, transactions, six months. The month picker, and tapping a month in the
  six-month list, changes all of this part.
- **Where you stand today:** net worth, accounts, Needs you, budgets, goals, health. It never changes
  with the picker and carries today's date. Budgets name their own month, because they follow the
  calendar while the newest statement month may be older.
- Net worth leaves the hero: it is a position on one day, not a flow.
- "4 need you" at the top jumps to the list, so urgent items are not buried.

### Logos and icons

All existing components, unchanged unless the table says so.

| Where | Web | Phone |
|---|---|---|
| Beside the FYNORA name | `BrandMark`, 32 px, light on the dark sidebar | `BrandMark`, 22 px, follows the theme |
| Transaction rows | `MerchantLogo`, with the category icon when there is no logo, as today | `MerchantLogo`, 40 px, with initials when there is no logo, as the Transactions screen does |
| Account rows | `BankLogo`, 36 px, as today | the bank's initials on its own colour, from today's accounts card, now one per account |
| Menus | sidebar icons, as today | tab bar icons, as today |

- Logos identify a shop or a bank. Headings, figures and "Needs you" rows get no icons.
- Logos are looked up only from the server's own list of web addresses (`logoDomain`, and the bank's own
  site). Names and narrations are never sent out.
- A logo that is slow or missing is replaced by its fallback at the same size, so rows do not move.
- The phone shows real bank logos, with initials when there is none (approved 12 December 2026).

### Plus badge

- **Web:** unchanged, beside the FYNORA name at the top of the sidebar.
- **Phone:** beside the FYNORA name at the top of Home, as today. That row stays and also takes the
  "need you" shortcut and search, so the month title below gets the full width.
- Both keep today's colours and rules (`visiblePlanCode`): Free shows no badge, and a Premium holder sees
  PLUS while Premium is hidden. The badge is a label, not an upgrade button.

### Hero

- Web names up to five categories and the phone three; the remainder is "The rest". On web a part too
  narrow for its label joins "The rest". Below 760 pixels web uses the phone's list. The bar and the list
  always use the same parts.
- Kept is drawn as Invested and Left over, under one bracket. When investments are larger than Kept,
  they are stated in words instead: "₹X went into investments, more than you kept." When either part is
  too narrow for its label, Kept stays one part with "Invested ₹X" above it.
- Overspent: the bar is the expenses, a line above marks income, and the part over it is red.
- Uncounted money adds one line with its main reason and "Tell us what it is", as decided on 2026-11-10.
- "Why?" on Expenses keeps today's explanation of what changed, on web.

### Six months

One thin bar per month, all on the same rupee scale, drawn like the hero: spent, then kept, with red for
the part over income. Choices of 3, 6 and 12 months. Incomplete months are marked. Both apps use the
existing `/reports/trend`, one request in place of one per month. Each of its months gains the `result`
code, so a month reads "₹10,000+ kept" or "not settled" where the hero would say the same.

### Needs you

One list in place of Next Actions, Detected Issues and the review nudge:

| Row | Existing rule | Action |
|---|---|---|
| Card bill due | within 7 days | Open card |
| Low balance | below the user's threshold | Open account |
| Budget reached | spend at or above the limit | View budget |
| Payments needing a category | review queue | Sort them |
| Possible duplicates | `detectedDuplicates` | Review, in place, with today's "Not a duplicate" |
| Gap between statements, or an old statement to refresh | existing banners | Import |

No new warning rules. One row per kind, in this order, so there are at most six and all are shown. The
server adds a structured `actions` list beside `notifications`, which stays for the web bell and older phone
apps.

### At most one notice

Between the hero and the month's transactions there is one slot. The first that applies wins: getting
started, Quick sort, the activation question, limited history. The others are one tap away
(addendum, section 10). This keeps Quick sort where people land (2026-11-13 decision) without stacking
banners. Journey and offers stay last.

## Where everything goes

| On the dashboard today | Afterwards |
|---|---|
| Greeting, quote, drawn chart, emoji | removed |
| Plus badge beside the FYNORA name | stays, on both apps |
| Income and expenses cards | the hero |
| Net savings card | "Kept" in the hero |
| Net worth card | the today part |
| Savings rate, and the change from last month | Reports, which shows both on both apps. "Why?" in the web hero still explains a change in expenses. |
| Spending breakdown chart | the hero bar. Choosing a category still opens its payments. |
| Cash flow chart, and the phone's small cash flow card | six months |
| Accounts, recent transactions, budgets, goals | stay |
| Financial note (phone) | the health details, with its Create goal button |
| Getting started, journey, activation question, offers | stay: the one notice slot, or last on the page |
| Quick Actions | web top bar and sidebar; phone "+" and More |
| Health score, reasons and suggestions | stay: one line that opens all five factors in place |
| Next Actions, detected duplicates, statement refresh | stay: Needs you |
| Categorization Confidence, this month's average | Insights on both apps. Advanced Reports has confidence by merchant, but it is a Plus page and a different measure. |
| Totals for 3, 6, 12 or 24 months, or custom dates (web) | Reports on web, free as today, using the same `/dashboard/range-summary`. Advanced Reports is not equivalent: it needs Plus and works in whole months. |
| Subscriptions and upcoming payments | Insights, which already has confirm and dismiss. A "See upcoming payments" link stays under transactions. |
| Insights sentences | Insights |

The Reports and Insights additions go live before the dashboard loses those cards.

## Look

- The flow bar is the signature, and the six-month list repeats it.
- Glass on both apps, decided by Sid on 2026-12-12. One panel per section, never a panel for each row or
  figure. See "Glass on the phone" and "Glass on web" below.
- Manrope for headings and figures, Inter for text. No new gradients, glow, or icons used as
  decoration. A soft, still backdrop sits behind the page, because glass needs something behind it.
- Hero `#1B1A18` in light mode and `#0E0F13` with a thin edge in dark mode, on both apps. The dark panels
  are already `#262A33`, so a hero in that colour would not stand out.
- Categories, largest first: `#F4F1EC` `#D3CEC4` `#B5B0A6` `#99958C` `#837F77`, then `#7A766E`. Left over
  `#3DA870`, Invested `#8ED3AE`. All are at least 3:1 on every hero colour, measured. Every part is also
  named in text.
- Expense amounts in transaction rows stay red and income green.

### Glass on the phone

The dashboard reuses `GlassScreen`, `GlassSurface` and `DashboardCard`. No new glass code or colours
except the hero's fill below.

| Surface | Glass |
|---|---|
| Page | the existing soft backdrop image, which stays still while the content scrolls |
| Transactions, six months, net worth with accounts, Needs you, budgets and goals, health, the notice | one `DashboardCard` each, with the existing 72% fill |
| Hero | `GlassSurface` with the hero colour at `HERO_GLASS_ALPHA` (96%), the value approved on 2026-10-11, so it stays near-black |
| Search and "need you" buttons | `GlassSurface`, as the search button is today |
| Month picker | the existing glass bottom sheet |
| Tab bar | unchanged: the existing floating glass pill at its 72% fill (Sid, 12 December) |

- Liquid Glass on iOS 26, blur on older iOS. Android panels stay solid with the glass edge, and Reduce
  Transparency gives solid panels with no backdrop, both as today.
- Text on the panels measured at least 5.9:1 in light and 6.4:1 in dark, over every pixel of the two
  backdrop images. Text directly on the backdrop measured at least 5.4:1. These count the fill alone,
  without the blur.
- The tab bar is not touched. In a long month the end of the dark hero sits behind it before scrolling. In
  light mode its grey labels then measure 4.1:1 from the fill alone, a little under the usual 4.5:1, without
  counting the blur. If that is hard to read on a real iPhone, the page changes, never the bar.
- `heroTones.test.ts` gains the new hero and bar colours.

### Glass on web

New for signed-in web pages, which have no glass today.

| Surface | Glass |
|---|---|
| Page | three soft colours in CSS (slate, sand, blue, at 60% strength), fixed behind the page; no image |
| Sections, notice, buttons | 72% white, or 72% `#262A33` in dark mode, with a light edge. No blur: the backdrop is already soft, so blur would cost speed and change nothing |
| Hero | the hero colour at 96%, as on the phone |
| Top bar | 88% fill with a 20 px blur. From 1100 pixels up it stays at the top and the page scrolls under it. Below that it scrolls away, as today |
| Month menu | 88% fill with blur |
| Sidebar | stays solid |

- **Dashboard only, for now.** The sidebar, top bar and page background in `AppShell` (`App.tsx`) are shared
  by every page, so the glass is switched on by the dashboard's route. Other pages look and behave
  exactly as today. Moving them over is separate work.
- One shared panel component holds the fill, edge, corner and solid fallback, so other pages can use it.
- Grey text is `#55534D` in light and `#B5B3AC` in dark on this page, darker and lighter than the usual
  muted colours, as the phone's glass already does.
- Where the person asks for reduced transparency, or the browser cannot blur, panels and the top bar are
  solid and the backdrop is hidden.
- Measured against the backdrop colours at full strength, without counting blur: text on panels at least
  4.8:1, text on the backdrop at least 5.3:1, and the top bar's grey text at least 4.8:1 over any part of
  the hero.
- The sticky top bar must not cover a focused control or the section that "need you" jumps to.

## Movement

Movement explains a change or answers a tap. Nothing repeats by itself.

| When | What moves | Time |
|---|---|---|
| First view of a visit | the bar fills, Kept last | 800 ms |
| Headline amounts | count to their value | 600 ms |
| Another month chosen | the same bar reshapes | 550 ms |
| A part pointed at or tapped | it lifts, the rest dim, its amount shows | 180 ms |
| A Needs you item finished, or a notice answered | the row closes | 300 ms |
| Budgets and goals | fill once | 500 ms |

With reduced motion on, everything appears finished. Screen readers get the final sentence once, never
the counting. The phone gives a light tap when a part is chosen, following the Haptics switch. On web,
clicking a category opens its payments; on the phone a second tap does. "The rest", Invested, Left over
and Uncategorized open nothing, because there is no single category to filter by.

## States

| State | Behaviour |
|---|---|
| Loading | grey shapes the same size as the content, with no figures; nothing jumps when data arrives |
| New account | "Import a statement to see where your money goes.", an outlined bar, an Import button; the today part is hidden until there is an account |
| Month not loaded yet | the new month name sits over grey shapes until its figures arrive; old figures are never shown under it |
| First load failed | "Couldn't load your money flow." with Try again; other sections load on their own |
| Refresh failed, older data present | data stays, with "Couldn't refresh. Showing figures from 10:42. Try again" |
| Phone offline | existing offline banner, plus the time of the saved figures |
| One section failed | that section shows its own message and Try again |

A failure hides data only when there is none to show.

## Accessibility

- Everything works by keyboard with a visible focus ring. The month menu closes with Escape and returns
  focus. Bar parts are buttons named "Groceries, ₹14,820, 10% of income".
- The headline is the page's status text for screen readers and is announced on a month change.
- At 200% text on web and the largest phone text sizes, rows wrap and no amount is cut off.

## Engineering requirements

- **Month switching:** each month is its own cached query, so a late answer cannot replace the chosen
  month.
- **Requests:** the six-month list is one request. Changing month makes at most two, the report and its
  transactions, and none when cached.
- **Animation:** runs outside React rendering: CSS on web, Reanimated on the phone. No render per frame.
- **Speed:** layout shift under 0.1 on web. The bar holds 60 frames a second on a mid-range phone, and no
  visible stutter on a low-end Android. Only the top bar and month menu blur on web. Scrolling the glass
  panels is measured on an iPhone before iOS 26 and one on iOS 26; a panel that costs frames drops to the
  existing tinted `row` surface.
- **Old phone apps:** `notifications`, `spendByCategory` and every existing field keep their meaning. Only
  the wrong movers are corrected.
- **Shared test cases:** one JSON file of inputs and expected codes and amounts, read by the backend, web
  and phone tests, so the three cannot disagree.

## Delivery

Each step is its own pull request and can be undone alone.

1. Server: `moneyFlow`, `actions`, the trend's `result`, the movers fix, API types, shared test cases.
2. Homes for moved features: date-range totals in Reports on web, confidence in Insights on both apps.
3. Web dashboard, with its glass and the top bar that stays in view. Undo: revert and redeploy.
4. Phone dashboard. The bottom bar stays as it is. Undo: a server switch back to today's
   dashboard, kept for one release. Over-the-air updates are switched off (FYN-01).

Reports wording moved from last into step 2, so the two pages never disagree during the rollout.

## Checks before each step is called done

- Every result code with every coverage code, plus the exact edges: U equal to E − I, I equal to E,
  income of one rupee, and paise that round up.
- Refund larger than its category, refund in a later month, matched and unmatched refunds, a category at
  zero, transfers, matched card bill payments, an EMI, a SIP smaller and larger than Kept, investment
  withdrawals, shared bills, a deleted category.
- Categories sum to expenses, and parts sum to income, in all of these.
- For each kind a user can give uncounted money, Kept never goes down.
- The current app build reads the new server's response without change.
- Web at 375, 768, 1440 and 1800 pixels; phone on iOS and Android; light and dark; large text; reduced
  motion; reduced transparency; keyboard only; a screen reader; fast month switching; slow, failed and
  offline requests. Web glass also in Safari and Firefox.
- Full suites for each module touched. The phone Maestro flow `dashboard.yaml` changes with step 4.

## Choices for Sid to check

1. "At least ₹X" instead of "Your money flow is provisional": it is just as honest and still gives a
   number.
2. Invested money is shown as part of Kept.
3. Net worth and Needs you sit in the today part, with a shortcut at the top.
4. Date-range totals go to Reports on web only. The phone dashboard never had them.
5. Web glass starts on the dashboard only. The other web pages stay as they are until you want them moved.
6. On wide screens the web top bar stays in view while the dashboard scrolls. Today it scrolls away.

### Decided and still open

7. Real bank logos on the phone: approved, with initials as the fallback.
8. The Logo.dev credit link depends on the plan in use. See the addendum.
