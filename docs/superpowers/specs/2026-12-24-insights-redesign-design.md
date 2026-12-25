# Insights redesign: one headline, what moved it, and findings with proof

Date: 2026-12-24. Status: waiting for approval. Nothing here is built.

Mock-up (web and phone, several months and first month, made-up data):
https://claude.ai/artifact/D4ARvKfKrp6bTkUmqG31Ge

This replaces the page layout in `2026-10-24-web-insights-redesign-design.md` and
`2026-10-16-mobile-insights-redesign-design.md`. The rules in
`2026-10-22-ai-insights-foundation-design.md` about what AI may see and say stay as they are.

## 1. Why

- The page is a stack of lists with no main point.
- Its sentences are fixed templates ("In 2026-11, total spend was ₹X across N categories.").
- It can say a category rose, but not which shop, or whether the person paid more often or paid more each time.
- It has no check for repeated payments, bank charges or a changed regular price.
- When this was written, AI text was limited to internal accounts (`FYN_INSIGHTS_AUDIENCE`; open to all since 2026-12-26; the live value was
  not checked), so what most people read has to come from rules.
- Comparisons need history. Someone with one month of data gets the weakest page, and they are the newest customer.

## 2. Goals and limits

Goals:

1. One headline a month that a person can repeat to someone else.
2. Every claim opens to the payments behind it.
3. A complete page from a single statement.
4. The same content, rules and words on web and phone.
5. Everything works with AI switched off.

Limits:

- Describes the person's own past only. No advice, no targets, no product names, no comparison with other people.
- No budget suggestion on this page. The existing "Consider setting a budget" sentence is not carried over.
- "Still to go out" stays, because it exists today. It is worded as based on past payments.
- No shop, person or account name is sent to AI.
- The phone's bottom bar does not change. Expense amounts stay red, money in stays green.

Not in this work: the spending calendar (Reports has one), merging a shop's different names, new notifications.

## 3. Approaches considered

| Approach | For | Against |
|---|---|---|
| **A. Server works out the whole page; both apps draw it (chosen)** | One set of rules, so web and phone cannot disagree. Easy to test. | A new endpoint, and older phone apps keep the old page. |
| B. Each app works it out from existing endpoints | Less server work. | Rules written twice. The apps do not receive payment-level history, so shop reasons are not possible. |
| C. AI writes the page | Most natural wording. | Leaves out everyone outside the AI audience, costs money per view, and still needs approach A to supply the facts. |

## 4. The page

Order on phone. On web, 1 to 3 are full width, then two columns: 4, 5, 6 on the left and 7 to 12 on the right.

| # | Section | Several months | First month |
|---|---|---|---|
| 1 | Title and month picker (web gains the picker the phone has) | yes | yes |
| 2 | Dates covered, and any missing statement period | yes | yes |
| 3 | Headline card | Headline and "what moved it" | Headline and payment dots |
| 4 | What stood out | no | yes |
| 5 | Worth a look | yes | yes |
| 6 | Small payments | when it qualifies | in the headline card instead |
| 7 | New since your last upload (existing card) | when present | when present |
| 8 | Money came back | when present | when present |
| 9 | Ask about the month | yes | yes |
| 10 | Still to go out, with "See all" for Paid regularly | yes | when present |
| 11 | With people (existing card) | when present | when present |
| 12 | Add another month | no | yes |

The Confidence card moves behind the "dates covered" line: tapping the line opens it. A section with nothing to say is
not drawn. There is no empty card.

## 5. Which month, and which comparison

- **Month:** the picked month, else the newest month with a purchase (`InsightsService.pipeline`, unchanged).
- **Comparison months:** the newest whole months before it, up to 3. Today's movers leave out only months touched by a
  missing statement period (`moverBasis`); this page also leaves out months that are only partly covered.
- **Whole month:** no missing statement period, no active account whose statements stop early, and data that reaches both
  ends of the month.

**The last test needs a correction first.** The shared rule (`MonthComparisonGate.isPartialBoundaryMonth`, used by the
Dashboard and Reports) looks at the dates of the first and last payment. A statement for 1 to 30 November with no payment
on the 30th is therefore treated as a part month. The correction: an end of the month also counts as reached when a
statement's printed period covers it. It is made in the shared rule, so the Dashboard, Reports and Insights always agree,
and it is its own pull request because it changes when those two screens compare months.

States are checked from the top; the first that holds is used.

| State | When | What the page does |
|---|---|---|
| `EMPTY` | No spending in the month | "No spending in November." Findings and regular payments stay |
| `FIRST` | No comparison month | First month page, whole month or not. No comparison anywhere |
| `UNFINISHED` | The month is not whole | No comparison. Other sections stay. Wording below |
| `COMPARE_ONE` | 1 comparison month | "than in October" |
| `COMPARE` | 2 or 3 comparison months | "than your 3-month average" (or "2-month average") |

`UNFINISHED` wording:

- The current calendar month: "You've spent ₹X in December so far."
- An earlier month: "You spent ₹X in the part of October your statements cover."
- When an earlier whole month exists, a link: "October is your latest full month. See October." People with a card whose
  statement ends mid-month will meet this state often, so the link matters. How often is measured in part 1.

### 5.1 Totals must agree

The month's total uses the same rows as today: refunds taken off, own transfers and investments left out, shares and
loans handled by `ReportRows`. A test must show it equals Reports' spending total for the same month.

An unlinked card bill is a whole month of card spending paid at once, so today it is never compared. That stays. When
the month or any comparison month has one, both sides leave it out, and the card says: "Card bills of ₹X are not
compared." The month's full total is still shown.

## 6. Headline

The first line that qualifies is used.

**Comparing**

1. Difference of at least 10% and ₹1,000: "You spent ₹8,420 more in November than your 3-month average." or "less".
   A second sentence gives the reason, using the largest step in the same direction:
   - 50% to 100% of the difference: "Over half of the rise was Food & Dining."
   - otherwise: "The biggest rise was Food & Dining, up ₹4,860."
2. Anything smaller: "November was close to your 3-month average."

**First month**

1. Small payments qualify (section 9): "27 small payments added up to ₹3,180 in November."
2. One payment is at least half of a category of 3 or more payments, and at least ₹1,000: "One payment of ₹4,499 was
   most of your Shopping in November."
3. Otherwise: "You spent ₹61,340 in November across 74 payments."

When the first month is only partly covered, "in November" becomes the dates covered: "between 4 and 30 November".

Below the headline is the month's total and, when comparing, the average it was compared with.

## 7. What moved it

A staircase from the average to this month.

- Every category uses the **same** comparison months, and counts as zero in a month without it. So the steps add up to
  the headline difference exactly. Today's movers use a different start month per category and would not add up; they
  stay as they are for the old endpoint.
- Shows up to 5 categories that moved by ₹500 or more, largest first. The rest is one "Everything else" step, which
  also takes the rounding.
- A category with nothing in any comparison month is marked "New this month".
- Not drawn in `FIRST`, `UNFINISHED`, `EMPTY`, or when no category moved by ₹500.

Tapping a category opens:

**A reason**, only when one of these holds. Counts are purchases, not refunds.

| Reason | Rule |
|---|---|
| One large payment made the difference. | Largest payment is at least 60% of the rise |
| More often, not more expensive. | Count up 30% or more, and average payment up by less than 10% |
| More expensive, not more often. | Average payment up 10% or more, and count up by less than 10% |
| More payments, and each was larger. | Count up 30% or more, and average payment up 10% or more |

They are tried in that order. A fall uses the mirrored wording ("Less often, about the same price."). The line then
prints the figures: "31 payments, average 19. Each was about ₹460, down from ₹495." With one comparison month it names
that month instead of "average".

**The shops behind it:** the 2 payees with the largest change in the same direction, then "Everything else", adding up
to the step. Payees are grouped and named exactly as Reports' top merchants are, including names the person gave.

**See payments:** the rows, on the same page.

## 8. Worth a look

Extends the existing `/insights/look-at` list, so the dot in the menu counts the same rows the page shows.

Order, with 5 shown and "Show all" for the rest:

1. Card statement missing (existing). First, because the figures above are incomplete without it.
2. Two equal payments (new)
3. Bank charges (new)
4. Price change (new)
5. Questions about people (existing)
6. New repeating payment (existing)
7. Regular payment outside its saved range (existing)

`running-high` rows are not shown on the new page, because section 7 now covers them. The old page still gets them.

### 8.1 Two equal payments

"Two payments of ₹1,299 to FitHub Gym. Both went out on 9 November, with different reference numbers."

All must hold:

- same account, same payee, same day, same amount, both money out;
- the bank printed two rows: different reference numbers, or both rows in the same statement. The reference sentence is
  shown only when both rows have one;
- neither row is marked as an import duplicate, a transfer or a refunded purchase;
- the payee is not a person and is identified, not an unnamed row;
- amount of ₹500 or more, so repeated fares and tea are not listed.

Exactly two rows make this finding. Three or more equal payments are a habit, not a slip. It never says "charged
twice" or "duplicate". Button: "Both are right".

### 8.2 Bank charges

"Your bank took ₹590 in charges. A low balance fee of ₹500, plus ₹90 GST, on 18 November."

- One row per account per month, adding the bank's own charges and their GST.
- Uses its own narrow word list. `BankActivityCategory.namesBanksOwnCharge` cannot be used as it is: it also matches
  card instalments, and has no words for low balance, cheque return or card annual fees.
- A fee is named only when its words are on the list. Otherwise: "a bank charge".
- Leaves out instalments, interest on a loan, and any row whose payee is a person or a shop.
- A charge the bank gave back is taken off. If nothing is left, there is no row.

### 8.3 Price change

"StreamBox went from ₹499 to ₹649. It was ₹499 in September and October, and ₹649 in November."

- A payee that repeats monthly, by the existing detection.
- The two payments before the latest one are equal, and the latest is higher by at least ₹10 and 5%.
- The latest payment is in the page's month. The payee is not a person.
- Rises only. No yearly figure, because that assumes the future.
- If the same payee has a "regular payment outside its saved range" row, only that row shows, since it asks a question.

### 8.4 Done, undo and check later

- **Done** stores the row as "Got it" does today, in `insight_acknowledgements`. Three new kinds:
  `EQUAL_PAYMENTS`, `BANK_CHARGE`, `PRICE_CHANGE`.
- **Undo** is new: it removes the stored row. It stays available until the page is left.
- **Check later** is a new table, not a new value in the same one: installed apps hide every row in the "Got it" list,
  so a saved row would vanish for them.
- Saved rows move to the end of the list with "Open". They do not count in the menu dot.
- Item keys use payee, date and amount, never a transaction id. "Update statements" can replace ids, and an answered
  finding must not come back.

## 9. Small payments

"27 small payments added up to ₹3,180. UPI payments under ₹200 each."

- Bank-account rows that `PaymentMethodClassifier` names as UPI, below ₹200 each, that count as spending.
- Needs at least 10 payments and ₹500 in total.
- Up to 3 payees with 2 or more payments, then "Other shops". Payments to people are one "People" row, unnamed.
- One dot is one payment, up to 20 dots, then the count only. Rows add up to the headline.

## 10. Money came back

"₹1,150 came back from BookNook. Paid 4 Nov, refunded 9 Nov."

- Only refunds already linked to a purchase (`refund_of_transaction_id`). No new matching.
- Refunds that arrived in the page's month, ₹100 or more, largest first, up to 2.
- The last line follows how spending already treats it. Full refund, same month: "It is left out of your November
  spending." Purchase in an earlier month: "It is taken off your October spending." Part refund: "₹300 of ₹500 came
  back."

## 11. What stood out (first month)

Up to 3 of these, in this order, skipping whichever the headline used:

1. One payment that was most of a category (rule in section 6).
2. The payee paid most often: 5 or more payments, not a person.
3. Cash withdrawn: total and count, with "Your statement cannot show what it paid for."
4. The largest payment.

## 12. Ask about the month

Three ready questions. A question appears only when the server has its answer.

| Several months | First month |
|---|---|
| Why was {category} higher? | Where did the most go? |
| What went down? | Who did I pay most often? |
| What was new? | What came back? |

- **Rules answer first, for everyone.** No AI label on these.
- **AI may reword the answer** for people already allowed AI insights, with the same consent, limits, budget, checker
  and server-filled names as today. Only then does it show "Written by AI from your own figures."
- If AI fails, is slow or is not allowed, the rules answer stays. No error is shown.
- The two October checks still come before AI opens to customers: reading every evaluation output, then two weeks with
  internal accounts.

The AI month story and the phone's "Why?" sheet are not on the new page: the headline and section 7 do their job.
Their endpoints stay for older apps.

## 13. Server changes

- `GET /api/v1/insights/page?month=` returns sections 2 to 4, 6, 8, 9 and the state. Built from one `Pipeline` read.
- `GET /insights/look-at` gives the three new kinds only when the app names them in `also`. The parameter exists, but the
  controller keeps only people kinds today, so its allowed list grows. `also=PAGE_V2` leaves out `running-high` rows and
  uses the order in section 8, without AI ranking.
- The acknowledgement request's allowed kinds grow by the same three.
- New finding rows do not become AI facts in this work.
- `DELETE /insights/acknowledgements`, and `PUT` and `DELETE /insights/saved`. All repeatable without error.
- One migration: allow the three new kinds, allow the new usage events (V275 limits their names), create `insight_saved_rows (user_id, kind, item_key, saved_at)`, unique on
  the first three. The number is chosen when it is built: V386 is the newest on main today, and V387 is planned by the
  referral work.
- The saved table is added to account deletion and to the data export.
- Two feature flags, off at first: `INSIGHT_EQUAL_PAYMENTS` and `INSIGHT_BANK_CHARGES`. These two can be wrong about
  someone's bank or shop, so each can be switched off without a release.
- `/insights`, `/insights/story`, `/insights/narration` and `/look-at/why` do not change.

## 14. Web and phone

- Both draw the server's answer. Neither works out a figure, except "Still to go out", which stays as it is.
- Unknown finding kinds are left out, as today.
- Sections load on their own: a failed findings call never hides the headline. A failed page call shows a retry.
- Both themes use existing tokens. The headline card is the dark dashboard surface on web and `heroTones` on phone, which
  is cream in dark theme.
- 320-point phones: finding buttons wrap onto a second line, dots go under the name, amounts never shrink or cut off.
- Colour is never the only signal: every step has its signed amount. Dots are hidden from screen readers, which read
  "Tea Point, 11 payments, ₹880".
- Reduced motion: bars appear without growing.
- Web goes live on deploy. Phone needs a store build and review; until then installed apps keep the old page.

## 15. Build order

| Part | What | Done when |
|---|---|---|
| 0 | Shared rule: a printed statement period can complete a month (section 5) | Dashboard and Reports tests pass, and changed months are read by hand |
| 1 | Server: page endpoint, findings, saved rows, flags off | Tests pass, and the measurements below are read by hand |
| 2 | Web page | Works in both themes, desktop and phone width |
| 3 | Phone page | Works on iPhone and Android, then a store build |
| 4 | AI wording for the three questions | The two October checks are finished |

Each part is its own pull request and is planned after the one before it is merged.

### 15.1 Measurements before the flags go on

Run on the private statement collection, with results described and never quoted:

- **Two equal payments:** read every match. If any is an import error, or most are clearly normal, change the rule first.
- **Bank charges:** read every match, and every bank row with a charge-like word that was missed. No shop or person may
  match.
- **Price change, small payments, refunds:** read every match for wrong payees or totals.
- How many files get each section and each state, so none ships that almost nobody would see.

### 15.2 Tests that must exist

- Steps add up to the headline difference, and shops add up to their step, including rounding.
- Month total equals Reports' total.
- Each threshold exactly at its limit and one step below.
- 0, 1, 2 and 3 comparison months, and a missing statement in each position.
- Refund in a later month, part refund, card bill in one month only, shared bill, foreign payment, renamed person.
- A person's name never appears in small payments or in anything sent to AI.
- An answered or saved finding stays so after "Update statements".
- An old app's requests return exactly what they return today.

## 16. How we will know it helped

Counts only, no amounts or names, through the existing once-a-day event call (`trackFunnel`): page opened, category opened, "See payments", done, undo, check later, question
tapped, "Import a statement" tapped on the first month page. The figure that matters most is how many first-month
people import a second statement. There is no measured starting point today; part 1 records one before part 2 ships.

## 17. Choices made here that were not discussed

1. The AI month story and "Why?" leave the page (section 12).
2. Rules answer the questions, with AI only rewording.
3. The Confidence card moves behind the "dates covered" line.
4. The thresholds: ₹200, ₹500, ₹1,000, 10%, 30% and 60% are starting values, to be corrected by the measurements.
5. Price falls are not listed.
6. The "whole month" rule is corrected for the Dashboard and Reports too, not only here.
