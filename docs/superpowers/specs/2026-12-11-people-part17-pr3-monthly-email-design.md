# People Part 17 PR 3: the monthly "With people" email — design

Parent: `docs/superpowers/specs/2026-12-10-people-part17-notifications-design.md` (PR 3 outline) and the
People spec's Part 17 table (`2026-11-27-people-feature-fixes-design.md`). Where they differ, this wins.

## Why

The pushes (PR 1, PR 2) say only that something needs the user; by rule (D10) they never name anyone or
show an amount. A user who wants the whole picture, with names and amounts, without opening the app, can
have it once a month by email. It goes only to the user's own verified address and only if they turn it
on (D11). The friend is never contacted.

## Decided by Sid (2026-12-11)

1. **Both sections, then a link to People** ("C"): a short *Last month* section (what happened) and a
   *Still open* section (what needs the user now), then a button to People.
2. **Family is left out** of both sections, like the reminders and the Insights questions.
3. **Old balances are shown.** *Still open* lists every open balance, however old. The before-launch rule
   (V368) was about a run of daily pushes; it does not apply to an opt-in monthly summary.
4. **Contents are worked out when the email is sent** ("A"). The monthly job queues only "send this user
   their email for this month"; the email is built from People data at send time. Names and amounts are
   never copied into the outbox (`notifications`) table.

Standing decisions: D10 (details only in the email), D11 (off until the user turns it on), D12.

## Goals

- One email a month per opted-in user, in the first days of the month, about the calendar month that just
  ended (Indian time) and about what is open on the day it is built.
- Never sent when there is nothing to say (no activity last month and nothing open).
- A switch on web and phone; off for everyone until they turn it on.

## Non-goals

- No per-person or per-bill email, no weekly email, no email to the friend, no SMS.
- No change to the pushes, their switch or their once-a-day rule.
- No new figures: every amount is what People already shows (balances, open items, timeline).

## Anti-goals (a failure even if it works)

- Names or amounts written anywhere except the email itself (not in the outbox, logs, Sentry, admin views).
- An email to an unverified address, or to anyone who did not turn it on.
- Totals that disagree with the People screens for the same people on the same day.
- Two emails in one month.

## What the email looks like (my wording, Sid may change it)

Subject: **Your month with people: May 2026**

```
Your month with people
May 2026

LAST MONTH
  Asha Rao         paid you back            ₹1,200
  Vikram           you lent                 ₹500
  Neha            paid their split part   ₹600
  ... and 2 more

STILL OPEN
  Owed to you   ₹6,450 from 4 people
    Asha Rao    ₹2,000   due 12 May, passed
    Neha        ₹1,950   since 3 Mar
    ...
  You owe       ₹800 to 1 person
    Rohit       ₹800
  Office reimbursements waiting   ₹4,300
    Acme Ltd    ₹4,300   bill of 2 May

[ Open People ]

You get this because you turned on the monthly email about money with people. Turn it off in
Settings > Notifications.
```

- Names are the labels People shows (person's name, else payee label). Amounts use `Rupees.format`.
- Each list shows up to 10 rows, then "and N more" (the button covers the rest). (My call.)
- A section with nothing in it is left out; the email is not sent when both are empty.

## How it works

**Switch.** `PEOPLE:EMAIL` joins `PEOPLE:PUSH` (`NotificationPreferenceService.PEOPLE_CHANNELS`).
- Unset is **off** in the list and in the resolver (the resolver already answers false for PEOPLE on any
  channel but PUSH; the list's fallback to the FINANCIAL choice must not apply to EMAIL).
- Listed only for a user with a verified email address; without one the switch is hidden and the job
  never picks them. (My call.)
- Copy, web and phone: label "Monthly email"; description "A summary of money with people at the start of
  each month, with names and amounts, sent to your email address. Off unless you turn it on." (My
  wording.) Shipped phone apps skip copy they don't have (they key by `category:channel`), so they show
  nothing new; the phone needs a store build to show it.

**Job** (`PeopleMonthlyEmail`, my name). Hourly, 10:00–20:00 Indian time, on days 1–3 of the month.
Candidates: active, user scope, verified email, `PEOPLE:EMAIL` enabled (own row only, since unset is off),
not stepped away, no outbox row for this month's key yet, and any People data at all. Keyset-paged like
PR 2. For each: work out the summary (same code as the email); if empty, skip; else
`NotificationService.request` with type `PEOPLE_MONTHLY`, category PEOPLE, channel EMAIL, key
`PEOPLE_MONTHLY_<userId>_<yyyy-MM>`, params `{month: yyyy-MM}` only. Days 2 and 3 catch users missed on
day 1 (deploys, failures).

**Send.** `EmailNotificationProvider.sendFor` gets a `PEOPLE_MONTHLY` case: it refuses (permanent failure,
no address or names in the detail) when the address is not verified, otherwise asks People to build the
summary for `userId` and the stored month and sends it as branded HTML (`EmailLayout`) with a plain-text
part and the turn-off link. If the summary is empty at send time (everything settled since queueing),
it does not send: a permanent failure with the fixed detail "nothing to send", so it is never retried. (My
call; the send results have no "skipped" outcome, and adding one is out of scope.)

**Summary** (`PeopleService.monthlySummary(userId, YearMonth month, LocalDate today)`, my name), all from
existing People code, family left out:
- *Last month*: each non-family person's timeline items dated inside `month`, per person: what came back
  to the user (paid back, shares, split parts paid, cash settled to the user), what the user lent or
  split, borrowed, and paid back. One row per person and kind, largest first.
- *Still open*: the balances list (owed to the user; owed by the user), each with its earliest passed due
  date or its "since" date; and waiting office reimbursements (Part 12) by employer and bill.

**Template row.** The outbox renders a stored template for every request, so V370 (or the next free
number) adds an EMAIL row for `PEOPLE_MONTHLY` with a generic subject and body that hold no names or
amounts. The rich email replaces it at send time.

## Constraints

- java.time only (ProductionCodeHygieneTest); keyset paging from `new UUID(0,0)`.
- The outbox key is globally unique (V125): the user id is in it.
- No names or amounts in logs; per-user failures go to `BackgroundJobReport.itemFailed`.
- Migration number checked free against main and open PRs before adding.
- Tests use invented names and amounts.

## Approaches considered

- **A, contents at send time (chosen).** Nothing personal copied into the outbox; freshest numbers. Costs:
  the email code calls People, and a retry can show slightly newer numbers.
- **B, contents saved at queue time.** Simpler, exact record of what was sent, but every month copies
  friends' names and amounts into a table kept until account deletion.
- **C, plain template with the list pasted in.** Cheapest, but templates can't lay out a list; a bare
  one-line email was already rejected.

## Left to the builder

Class names, the exact candidate query, HTML markup, test layout. Tests at value level: a user with
activity and balances gets one email whose rows and amounts match `person()`/balances for the same day;
family absent; nothing when off, unverified, stepped away, empty, or already sent this month; nothing
outside 10:00–20:00 or after day 3; nothing about another user.
