# People Part 17: push notifications and emails — design

Parent spec: `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md`, Part 17 (table of events and
rules). This document records what Sid decided on 2026-12-10, what was found in the code, and how the work
is split. Where it differs from the parent spec, this document wins.

## Why

Most people news appears only after an upload or on a date, and today the user has to open Insights to see
it. Part 17 tells the user, and only the user, when something about money with people needs them: a share
came in or is still missing, a date passed, someone has owed them a while. The friend is never contacted.

## Decided by Sid (2026-12-10)

1. **The "Money with people" push switch starts on for everyone**, existing and new users. They can turn it
   off in Settings on web and phone.
2. **Only new from launch.** Reminders cover only things that become late or due after Part 17 goes live.
   Older items stay in Insights as they are. Nobody gets a run of daily pushes about old balances.
3. **Three PRs**: (1) the switch + after-upload push + phone tap routing; (2) the daily reminders; (3) the
   monthly email.
4. **After-upload push goes out about 3 hours after Confirm, only if the card is still showing.** Payments
   land only when the user taps Confirm in the app, so a push straight away would arrive while they are
   looking at the Part 15 card. If they tap Got it within 3 hours, no push.

Earlier decisions still stand (parent spec §9): D10 the lock screen shows no friend's name or amount, details
only in the email; D11 the monthly email is off until the user turns it on; D12 push and email for money
with people at all.

## Found in the code

- The notification platform (`com.finora.notification`) sends PUSH and EMAIL through an outbox; the outbox
  key stops repeats. Copy lives in `notification_templates`, one row per type and channel.
- Preferences are one row per category and channel (`notification_preferences`). A category is listed to a
  client only when the client asks for it (`NotificationPreferenceService.list(userId, categories)`), so the
  1.0.0 app never sees a switch it would toggle wrongly. The phone app skips any preference it has no copy
  for (`NotificationPreferencesSection`), so shipped apps simply don't show the new switch.
- The REMINDERS push switch is labelled "Statement reminders" on the phone, so people reminders cannot
  share it.
- An unset REMINDERS choice follows the user's FINANCIAL choice on the same channel (Sid, 2026-10-25). A
  stepped-away account (suspended, deactivated, pending deletion) gets nothing but SECURITY.
- The push payload carries only `type` (`FirebaseFcmMessageSender`). The phone opens a screen by type alone
  (`usePushNotificationNavigation`, `TYPE_ROUTE`); an unknown type opens the app and goes nowhere. Opening a
  particular person or bill needs a new field in the payload and a new store build.
- `IstClock` is the shared Indian-time clock used by campaigns and the month-start nudge.
- `DailyCapStore` is tied to push campaigns (a campaign id per claim), so People keeps its own daily limit.

## Approaches considered

- **One PR for all six messages.** Rejected: too large to check.
- **One PR per message (six).** Rejected: the switch, the daily limit and the daily job would be built or
  touched six times.
- **Three PRs (chosen by Sid).** The switch must exist before anything sends; the four reminders share one
  daily job and one daily limit; the email is separate and least urgent.

For the switch: a new `NotificationCategory.PEOPLE` with the existing preference table, rather than a new
column or table. It reuses the settings API, the stepped-away rule and the outbox's preference check. (My
call.)

## PR 1: the switch, the after-upload push, phone tap routing

**Switch.**
- New category `PEOPLE`. PR 1 lists only `PEOPLE:PUSH`; PR 3 adds `PEOPLE:EMAIL`.
- Listed only when the client asks for it (same as REMINDERS and MARKETING).
- Unset value: follows the user's FINANCIAL push choice, else on. Someone who turned all pushes off does not
  suddenly get People pushes; everyone else starts with it on (decision 1). This mirrors REMINDERS. (My
  call.)
- Stepped-away accounts: off, like FINANCIAL.
- Copy on web and phone: label "Money with people"; description "Shares that came in, payments still to
  come, and reminders. Names and amounts never show on your lock screen."

**After-upload push** (`NotificationType.PEOPLE_UPLOAD_NEWS`, category PEOPLE, PUSH, NORMAL priority).
- A scheduled sweep (every 15 minutes) finds users whose newest upload, as Part 15 groups it, was confirmed
  between 3 and 48 hours ago, whose card for that upload is still showing (no UPLOAD_NEWS ack for that
  upload key, and `PeopleService.uploadNews` would still show the card), and who have not already had a push
  for it.
- Outbox key `PEOPLE_UPLOAD_NEWS_<uploadKey>`: once per upload, ever.
- Daytime only: sent between 09:00 and 21:00 Indian time. A sweep that finds one at night leaves it for the
  morning run; past 48 hours it is dropped. (My call on the hours.)
- At most one People push per user per Indian day (parent spec rule); PR 1 adds the daily limit
  (`people_push_days`, one row per user per day, claimed in the same transaction that queues the push) so
  PR 2 reuses it.
- Only uploads confirmed after Part 17 goes live (decision 2): a migration records the start instant, and the
  sweep ignores anything before it. PR 2 uses the same instant.
- Family-only news never pushes (Part 15 already leaves family out of the card).
- Lock-screen copy, no names or amounts (D10). Title "Money with people"; body "Your latest statement has
  news about money with people. Tap to see it."
- Turning the switch off stops it at once: the outbox checks the preference when it sends, and the sweep
  checks it before queuing.

**Phone.** `PEOPLE_UPLOAD_NEWS` opens the Insights tab. Shipped apps open the app without moving (unknown
type); the new route reaches phones with the next store build.

**Web.** No push on web; Settings > Notifications shows the switch.

## PR 2: the daily reminders (outline; details planned when PR 1 is merged)

One daily job, daytime Indian time, sends at most one People push per user per day, family never, only items
that became due after the start instant:
- an every-month share is late (the day after its usual day, once per rule per month);
- a loan or split part passed its due date (once per entry or part);
- someone has owed you a while (once per balance, same key Insights uses to stop asking);
- a reimbursement still waiting after 30 days (once per reimbursement).

When several are due the same day, one push goes out and the rest wait for the next day. The push payload
gains a target (person or bill) so the next store build can open it; the open questions (which one wins a
day, the payload field) are settled when PR 2 is planned.

## PR 3: the monthly "With people" email (outline)

`PEOPLE:EMAIL`, off until the user turns it on (D11). First days of the month, once a month, to the user's
own verified address. Shows details (names, amounts), per D10. Wording settled when PR 3 is planned.

## Not included

SMS, and anything sent to the friend (parent spec).

## Left to the builder

Class and table names, the sweep's exact query, and test layout. Value checks at the level the parent spec
§10 asks for: a test user with an upload whose card is showing gets exactly one push after 3 hours, none if
Got it was tapped, none at night, none for an upload before the start instant.
