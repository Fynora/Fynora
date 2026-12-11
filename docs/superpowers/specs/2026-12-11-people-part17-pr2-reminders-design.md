# People Part 17, PR 2: daily reminders about money with people

Parent: `2026-12-10-people-part17-notifications-design.md` (PR 1 merged 2026-12-11 as d0579d783), which
follows `2026-11-27-people-feature-fixes-design.md` §Part 17.

## Why

People forget the money they are owed or owe, and Insights only helps when they open it. A push on the
right day brings them back to settle it. Everything goes only to the user, never to the friend.

## Sid's decisions (2026-12-11)

1. **Calendar for dates people set; proof for shares.** Reminders about dates fire on the calendar date,
   because the person knows whether they were paid. Shares need proof from a statement (option C).
2. **No share reminder.** Proof that a share is missing exists only when a statement is uploaded, and
   Part 15's card plus PR 1's after-upload push already tell exactly that. A daily share reminder would
   repeat it or bring back one the user dismissed with Got it. Dropped.
3. **Tapping opens the person's page, with only a private reference in the push** (option C). The push
   carries the notification's own id; after the tap the phone asks Fynora where to go, and Fynora
   answers only for the signed-in owner. The friend's UPI id or name never passes through Google's push
   service.
4. **Build: SQL narrows, Insights' own code decides** (approach C below).
5. **The calls listed under "Rules" stand** (order on a busy day, once each, no reminder after an answer,
   10:00-20:00, the shared daily limit, lock-screen wording).

## What gets sent

Three reminders, all PUSH, category PEOPLE (the "Money with people" switch from PR 1), NORMAL priority.

| Type | When | Once per |
|------|------|----------|
| `PEOPLE_DUE_PASSED` | A due date set on a loan, borrowing or split part (Part 13) has passed: the settle question Insights asks with a passed due date (`SETTLE` or `SETTLE_OWED` with `passedDue`) | Insights' ack key for that question (it already includes the passed date) |
| `PEOPLE_OWED_A_WHILE` | Someone has owed the user for `SETTLE_AFTER_DAYS` (60) with no due date: Insights' `SETTLE` question without `passedDue` | Insights' ack key for that question |
| `PEOPLE_REIMBURSEMENT_WAITING` | An office reimbursement (Part 12) still waiting 30 days after its bill | Reimbursement part id |

`PEOPLE_DUE_PASSED` covers both directions: money owed to the user, and money the user borrowed with a
date to pay back (its own wording). (My call: a date the user set to repay is as much theirs to be
reminded of; Insights already asks about it as `SETTLE_OWED`.)

"Owed a while" is only money owed **to** the user, as the parent spec's wording says.

## Rules

- **One daily job, hourly between 10:00 and 20:00 Indian time.** Outside that window it does nothing.
- **At most one People push per user per Indian day**, shared with PR 1 through `people_push_days` and
  `PeoplePushNotifier`: whichever push comes first that day takes it. The rest are not marked as sent and
  are picked up on a later day.
- **Order on a busy day:** 1. a passed due date, 2. a reimbursement waiting 30 days, 3. someone owing a
  while. Oldest first within a kind (due date, bill date, the date the balance opened).
- **Once each, ever**, by outbox key (below). A new due date or a new loan entry makes a new Insights key,
  so a new reminder.
- **No reminder once answered.** The job reads the same acknowledgements Insights does: "Keep waiting" or
  any other answer that hides the question in Insights stops the push. A reimbursement marked received
  or "Not reimbursed" is no longer waiting.
- **Family never** (Insights already leaves family out of the settle question).
- **Only new from launch** (PR 1 decision): a reminder fires only when its own day (due date + 1, the day
  the 60 days ran out, bill date + 30) is on or after the launch day recorded in `people_push_start`
  (Indian date).
- **Stepped-away users, the switch off, all pushes off:** nothing, exactly as PR 1 (the candidate query
  and the outbox's own preference check).
- **Lock-screen wording, no names or amounts (D10), never "failed to pay":**
  - `PEOPLE_DUE_PASSED`, owed to the user: "A date you set for money with someone has passed. Tap to
    see it."
  - `PEOPLE_DUE_PASSED`, the user borrowed: "A date you set to pay someone back has passed. Tap to see
    it."
  - `PEOPLE_OWED_A_WHILE`: "Someone has owed you money for a while. Tap to see it."
  - `PEOPLE_REIMBURSEMENT_WAITING`: "A reimbursement has been waiting for a month. Tap to see it."
  - Title for all: "Money with people".
  The two `PEOPLE_DUE_PASSED` wordings mean two template rows; the simplest is two types
  (`PEOPLE_DUE_PASSED` and `PEOPLE_REPAY_DUE_PASSED`). (My call; left to the builder.)

## Approaches considered (build)

- **A. Detect each reminder in SQL alone.** Cheap, but writes the rules a second time; pushes and
  Insights could disagree. Rejected.
- **B. Run the Insights calculation for every user every day.** One truth, but wasteful: most users have
  nothing open. Rejected.
- **C. SQL finds users who could have a reminder, then Insights' own code decides (chosen).** The query
  keeps active, user-scope users with a live device token, the switch on (or unset and FINANCIAL push not
  off), no People push today, and at least one loan entry or split part. For each, the job builds the
  same `PeopleLedger` and settle questions Insights uses, and picks one reminder. Same shape as PR 1's
  `PeopleUploadNewsPush`.

## How it fits

- **Settle questions without the display cap.** Insights shows at most `MAX_ITEMS` suggestions and
  limits some kinds; the job needs every unanswered `SETTLE` / `SETTLE_OWED` item, so it reads them
  before that cap (a method on `PeopleSuggestions` or `PeopleService` that returns them uncapped).
  Answered ones (acknowledged, joins included) are already filtered out the way Insights does it.
- **Waiting reimbursements** come from `PeopleLedger.waitingReimbursements()` (`Waiting.billDate`,
  `employerKey`).
- **Outbox keys.** Insights' ack keys contain the person key (a UPI id or name). The outbox key uses a
  hash of `kind|ackKey` instead, so friend details never sit in `notification_key`:
  `PEOPLE_DUE_PASSED_<hash>`, `PEOPLE_OWED_A_WHILE_<hash>`, `PEOPLE_REIMBURSEMENT_WAITING_<partId>`.
- **The target.** The request's params carry the person key to open (for a reimbursement, the
  employer's key). Templates do not use it, so it is never shown. It stays in Fynora's database.
- **The private reference.** The FCM data gains `ref`: the notification row's own id, next to `type`.
  (My call: added for every push type, since it is an opaque id; the phone ignores it where a type has
  no target.)
- **The lookup.** A new endpoint, `GET /api/people/push-target/{notificationId}`, returns
  `{ "personKey": ... }` when that notification belongs to the signed-in user, is one of the three
  types, and has a person key; otherwise 404 (never says whether the id exists for someone else).
- **Phone.**
  - The three types route to the person page: on tap the phone calls the lookup with `ref`, then
    `navigate('More', { screen: 'Person', params: { personKey }, initial: false })`. If the lookup
    fails (offline, 404), it opens the People list instead, so a tap never goes nowhere.
  - The same goes for the in-app copy PR 1 shows while the app is open: it carries `type` and `ref`.
  - The three types show as news in an open app (system notification, no blocking pop-up), like
    `PEOPLE_UPLOAD_NEWS`.
  - Needs the next store build (over-the-air updates are off). On today's build a tap opens the app
    without moving, and an open app shows a pop-up.
- **Web.** No push on web; nothing to change.
- **Admin.** The job is listed in the background job catalog; a config switch can turn it off
  (`app.people.reminders-push.enabled`, off in tests).

## Not included

The share reminder (decision 2), SMS, anything to the friend, the monthly email (PR 3).

## Left to the builder

Class names; the exact candidate query; whether the borrowed wording is its own type or a param; how
the uncapped settle questions are exposed; test layout.

Value checks the tests must make, with invented names and amounts:
- a loan with a due date gets exactly one `PEOPLE_DUE_PASSED` the day after, between 10:00 and 20:00;
  none before the date; none at 09:59 or 20:00; none after "Keep waiting"; a second one only when a new
  due date passes;
- a balance with no due date gets `PEOPLE_OWED_A_WHILE` on day 60, not day 59, and never for family;
- a reimbursement gets one on day 30 after its bill, none once received or let go;
- a user with two due reminders and an after-upload push due the same day gets one push that day and
  the next one the following day, in the stated order;
- nothing for anything whose day falls before the launch day;
- the lookup returns the person key only to the owner, 404 to anyone else and for other types;
- the push's FCM data carries `type` and `ref` and no person key.
