# Subscription exit survey: why did you stop your paid plan?

Approved by Sid on 2026-12-12, with changes. This is the revised design.

## Why

People who pay for Plus and then stop leave no reason behind. We want to know why before deciding how to win anyone
back. Cancelling stays exactly as it is.

**Not in this version:** discounts, retention offers, win-back emails, AI analysis of the answers.

## What the customer sees

A card on the web dashboard and the phone home screen. It is part of the page, not a pop-up, and it never covers the
customer's figures. On the web it uses the dashboard's one notice slot and comes first there; if another notice is in
front of it, the server is not told it was seen until it is really on screen.

- Title: "Help us make Fynora better"
- Text: "Your paid Plus plan has ended. We'd love to understand why." It says "paid" because the customer may have free
  Plus (a gift or a referral reward) at that moment.
- Question: "What was the main reason you didn't continue?"

| Stored value | Shown as |
|---|---|
| `TOO_EXPENSIVE` | It was too expensive |
| `NOT_USED_ENOUGH` | I didn't use it enough |
| `MISSING_FEATURE` | A feature I needed was missing |
| `TECHNICAL_ISSUES` | I experienced technical issues |
| `PAYMENT_FAILED` | My payment didn't go through |
| `SHORT_TERM_NEED` | I only needed it for a short time |
| `SWITCHED_APP` | I switched to another app |
| `OTHER` | Other |

Then an optional comment (up to 1,000 characters, with a counter), the line "Please don't include sensitive financial
information.", and the buttons "Send feedback" and "Not now". After sending, a short thank-you.

## Who is asked

A customer is asked once for each **paid** plan that ended. All of these must be true:

1. The account is an ordinary customer account that can sign in: not suspended, closed or deleted, and not marked
   internal. A closed account that is opened again in time is asked then.
2. No paid subscription is running. The subscription row is ACTIVE, and it is either on Free or has no payment provider.
   A plan that is paused, or whose payment is being retried (billing grace), has not ended.
3. The paid-until date has passed, by 90 days at most.
4. The charge records show that the plan which set that date was really paid for.

### Why the paid-until date is not enough

`subscriptions.renewal_date` was checked in code against each case Sid listed:

| Case | Does it set the paid-until date? | Does that mean the customer paid? |
|---|---|---|
| Razorpay charge | Yes | Yes |
| Razorpay activation with no money taken | Yes | **No** |
| Google Play or App Store purchase or renewal | Yes | Yes |
| Store free trial | Yes | **No** |
| Store test ("sandbox") purchase | Yes | **No** |
| Gift from an admin, or a referral reward | No (kept in `referral_grants`) | Not applicable |
| Plan changed by an admin | No | Not applicable |
| Payment retries and billing grace | No change; the status says it is still running | Not applicable |
| Refund | Razorpay: no change. Store: moved to the refund time | Yes, the customer paid |

Every way a paid plan can end leaves the date on the row. So the date says **when** paid access ended, and existing
charge records say **whether** it was paid. No new subscription mechanism is added.

### The charge records

- **Razorpay:** `payments` rows with status SUCCESS or REFUNDED and an amount above zero.
- **Google Play and App Store:** these never write a `payments` row. Their events are kept in `webhook_events`. A paid
  one is `INITIAL_PURCHASE` or `RENEWAL`, not a trial, not sandbox, and not priced at zero. The referral reward already
  uses this rule (`RevenueCatWebhookDispatcher.countIfPaid`).

The **latest** record decides, because each new purchase overwrites the paid-until date. If the latest thing that could
have set the date was a trial, a sandbox purchase or an activation with no charge, the customer is not asked.

A Google Play pause also arrives as an expiry, with reason `SUBSCRIPTION_PAUSED`. The customer has not left, so they are
not asked.

### Free Plus after a paid plan

The card does not wait for free Plus to end. The date used is always the original paid one, so a gift or a referral
reward ending is never a new ending.

## Life of one survey

One row per customer per paid plan that ended, unique on `(user_id, paid_until)`.

| Rule | Value |
|---|---|
| First showing | Up to 90 days after the paid plan ended |
| Showings | 2 at most |
| Wait after the first "Not now" | 7 days |
| Survey lasts | 30 days from the first showing |
| After an answer | Never asked again for that ending |
| After paying again | Not shown. The new paid-until date no longer matches the row |
| After a later paid plan ends | A new row, so asked again |

A showing lasts from when the card first appears until "Not now". Opening the app on web and phone during one showing
counts once. "Not now" names the showing it closes (1 or 2), so a second press on another device changes nothing.

The server owns all of this. Each change is one conditional `UPDATE`, so two devices cannot both use up a showing, and a
repeated answer changes nothing and sends no second email. An answer already being typed is still accepted if the switch
is turned off or the 30 days pass while it is on screen, because the customer's words should not be lost.

An hourly job finds endings and creates the rows from existing records. It reads billing data and never changes it, so
the billing code is not touched. It treats plans that ended before this shipped exactly like new ones.

## System reason and customer reason

Two separate columns. `ended_reason` is what our records say: `RENEWAL_TURNED_OFF`, `PAYMENT_FAILED`, `REFUNDED` or
`UNKNOWN`. `reason` is what the customer picked. The admin page shows both and never merges them.

## Admin

A "Subscription exit feedback" tab on the Feedback page, under the same permission (`SUPPORT_MANAGE`).

- Figures: eligible customers, how many have seen the card, responses, response rate, and the reasons with counts and
  percentages.
- Filters: date range, plan, billing interval, purchase provider and recorded ending reason, for the figures and the
  list. Reported reason filters the list only: people who did not answer have no reason, so filtering the response rate
  by it would mean nothing.
- The date range is the day the paid plan ended, so responses are always a part of the eligible customers counted.
- The list has no names, and neither does an opened answer. "Show who sent this" on one answer asks for the name and
  email in its own request, which is written to the audit log like other admin reads of one customer's data.

Admins get the existing feedback email when an answer arrives. It has no name, email, reason or comment.

## Privacy

- The comment is stored as typed and shown as plain text. It is never written to logs, Sentry or analytics.
- The rows are in the customer's data export and deleted with the account.
- **Comments** are deleted 180 days after they were sent. The reason picked stays.
- **Whole records** are deleted 12 months after they were made, or with the account if that is sooner. These periods are
  Sid's product decision of 2026-12-13, not a legal minimum.
- **Yearly totals** are what is kept after that: for each year plans ended, how many customers were eligible, saw the
  question and answered, and how many picked each reason. No customer, plan, store or date is stored with them, so a
  small count cannot be matched to a billing record. The admin page shows them in their own box, outside the filters.
- The nightly cleanup runs even while the switch is off: off stops us asking, never deleting.
- Deleting a record does not bring the question back. Only plans that ended in the last 90 days are looked for, and a
  record old enough to be deleted is about a plan that ended at least 12 months ago.

## Switch

Feature flag `SUBSCRIPTION_EXIT_SURVEY`, off when it ships. Off means no new rows, no cards and no reminders. Web works
once it is on. The phone card reaches customers only with the next store build.

## Approaches considered

1. **Own table plus an hourly job that reads existing records (chosen).** Billing code untouched, past and new endings
   handled the same way, and there is a real count of eligible customers.
2. **Write a row inside each billing handler when a plan ends.** Exact at that moment, but it touches five places in
   live payment code and does nothing for plans that already ended.
3. **Reuse `feedback_entries`.** It requires a message and has no place for showings, so it would need most of these
   columns anyway.
