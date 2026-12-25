# Sealed pass: the new Refer and earn

Status: approved by Sid on 2026-12-24. The server, web and phone parts are
built, all behind one switch that is off. The admin numbers and the legal pages are written. "Before switch-on"
says which checks are still open. Sid chose the full design over a
hand-run test first. Mock-up: https://claude.ai/artifact/3rCUFSkiNwEKFWTQfnuxAh

## Why

Today a customer needs seven friends who each pay before earning one month of Plus, and the friend gets
nothing. The picture on the phone screen promises the friend Premium, which is false. The loss we have
measured is at the first statement, not at sign-up, so a referral that only brings sign-ups does not help.

The new idea: send a friend a question that their own bank statement can answer. They must add a statement
to open the answer, which is also the moment Fynora becomes useful to them.

## Goals

- The friend saves a first statement. This is the only number that decides success.
- Both people get something real, with no cash, chance or ranking.
- The sender never sees the friend's statement, spending or answer.
- Every promise on screen is one the server keeps.

Not in this version: contact lists, reminders to friends, leaderboards, levels, cash, group passes, moving a
paid plan's renewal date, and any fraud scoring.

This has failed, even if it works technically, if a friend does the work and gets no answer, if an answer is
stated as fact when it is wrong, or if someone learns about a friend's money from it.

## The flow

1. **Asha sends.** On Refer and earn she picks one of three questions and taps Send on WhatsApp, or Copy
   link. A friend's name is optional. It goes only into the message made on her device and is never sent to
   Fynora.
2. **Rohan opens the link.** `/pass?c=CODE` shows a closed envelope, Asha's first name and one line saying what
   Fynora is. He taps it and sees the question, what he gets, what Asha gets and what she can learn.
3. **He joins on the web.** No install is needed. The pass is tied to his account as soon as his phone is
   verified, so from then on he needs neither the link nor the code. See "If he has not installed Fynora".
4. **He adds one statement**, reviews it and saves it. It may cover any length.
5. **He sees the answer** straight after saving, and his Plus starts.
6. **Asha's 30 days** are added, and she is told that a pass was used.

## Rules

| | Rule |
|---|---|
| Passes | 3 per sender per calendar month, India time. Making a link uses one; an unused link does not come back |
| Link | One person can claim it, within 30 days. After it is claimed it does not expire, so a held statement cannot lose it |
| Who can send | Any signed-in, active customer with a verified phone and at least one saved statement |
| Who can claim | An account with a verified phone, no statement ever saved, never on a paid plan, no other pass and no referral code already used. Not the sender's own account |
| Friend gets | 30 days of Plus, starting when the first statement is saved |
| Sender gets | 30 days of Plus for each pass used, at most 3 in any 12 months |
| Sender already pays for Plus | The friend gets 60 days and the sender gets none. Fixed when the link is made, and shown before sending |
| Same file | A file that already earned Plus through another pass earns nothing again. The statement still saves and the answer still shows |

A friend who joined earlier but never saved a statement can claim. They are exactly who we want.

At the yearly limit the sender can still send. The screen says "You've earned your 3 free months this year.
Your friend still gets 30 days."

If the sender starts paying after making a link, their earned month waits until the paid plan ends, as referral
months do today, and the screen says so.

## The message

The preview picture is the closed envelope with the Fynora name, the same for every pass.

- Title: "A question only your statement can answer"
- Description: "Fynora reads your bank statement and shows where your money went. No bank login."
- Text, which the sender can edit: "Hey Rohan, I use Fynora to see where my money goes. I've sent you a question
  about yours. You'll need a bank statement to see the answer. Only you see it. No bank login." Then the link.

It says a bank statement is needed, so nobody finds that out after joining. "I use Fynora" is true, because only
people who have saved a statement can send.

## If he has not installed Fynora

The web is the main path. The app is offered as a small second choice, and again after the answer.

1. **Closed envelope.** One tap opens it. What Fynora is, and "No bank login", are readable before the tap.
2. **The question**, what he gets, what Asha gets and what she may guess. Two buttons: "I have my statement" and
   "I don't have it yet".
3. **"I don't have it yet"** opens "No problem, your pass will wait". It shows the last day to use the link, the
   steps to get a statement from his bank, and says a password-protected PDF is fine. The bank pages already have
   steps for seven banks' accounts and five banks' credit cards; any other bank gets general steps. He can come back from the same WhatsApp message, or join now so the pass waits in his account.
4. **Joined but not finished.** Import opens with "Your question is still sealed" and the chosen question. The
   first-statement email that already goes out once, a day after sign-up, names the sealed question instead of
   its usual opening. No other reminder is added, and the sender cannot send one.
5. **He prefers the app.** The page has App Store and Play Store buttons and "After installing, tap your
   friend's link again". That needs the next store build, so the code is shown too. If an account has no pass
   and no saved statement, the first upload has a small "Have a pass from a friend?" link. It is not a question
   that everyone must answer.

Google sign-in can be refused inside another app's built-in browser. Which phones open a WhatsApp link that way
is not established. If the page detects it, it offers "Open in your browser" before sign-in, and email sign-up
always works.

## The answer

The answer is worked out from the saved statement only. Every version shows the dates covered and says
"In this statement". Transfers between a person's own accounts and investments are left out, and refunds are
netted, with the same rules the dashboard uses.

| Question | Answer shown | Needed to show it |
|---|---|---|
| How much do small payments add up to? | Total and number of payments under Rs 200 | At least 5 such payments |
| Where did most of the money go? | The largest category, its total and share | Uncategorised spending under 40% of the total |
| What did eating out really cost? | Total and number of payments in Dining | At least 3 Dining payments |

If the need is not met, the screen says plainly that this statement could not answer the question well, and
shows total spent, number of payments and the largest single payment. None of these depend on a guessed
category. A statement with no spending says so.

Deleting the statement later removes the answer but not the Plus already given.

The two category answers carry "Fynora sorts payments by name and can get some wrong" and a link to the
payments behind the number. Changing a category updates the answer.

The thresholds are proposals. Before switch-on, run the three answers over the real statement collection and
compare them with hand-checked totals. How often Dining is wrong today is not established.

## When a statement cannot be read at once

Before upload, the page says some statements need a person to check them, for up to 48 hours. If it is held, the screen says "Your question is still sealed. We'll tell you when your
statement is ready." The pass stays claimed. If the statement cannot be supported, the person can add a
different one with the same pass.

## What each person is told

Asha's screen: "You never see their answer, their statement or their spending. You will know that a pass was
used."

Rohan's page, before sign-up: "Asha gets 30 days of Plus too when you save your statement, so she may guess it
was you. She never sees your statement or your answer." If Asha pays for Plus: "Asha is told that a pass was
used, so she may guess it was you", with no mention of a reward.

The notice says "A pass you sent was used" and gives no name. We do not call it anonymous, because one pass
sent to one person makes it obvious.

The page shows only the sender's first name and the question. The shared link shows the same picture for every
pass, with the Fynora name, so chat previews reveal neither.

## Look

As in the mock-up: an ivory card in a graphite sleeve, Manrope for the question, no confetti or badges. The
envelope opens once, in under a second, and is open at once with Reduce Motion on. On a wide screen the pass
sits on the left and the choices on the right. The phone picture that promises Premium is removed.

## Approaches

1. **A new pass record beside the old referral records (chosen).** The seven-friend counters, refunds and old
   links are left alone, so their behaviour cannot change by accident. Costs one table.
2. Reuse `referrals` and its statuses. Less to add, but its row exists from sign-up, holds no question or
   expiry, and drives the paid-friend counter and refunds. Every rule there would need an exception.
3. Simple ticket (give a month, get a month). Cheapest, but gives the friend no reason to add a statement.

## How it fits the code

**Data, one migration.** V387 is next as of today; check again before adding it.

- `sealed_passes`: id, sender_user_id, code (unique), question, friend_days, sender_days, created_at,
  expires_at, opened_at, not_ready_at, claimed_by (unique, nullable), claimed_at, used_at, statement_import_id,
  content_hash, friend_rewarded_at and sender_rewarded_at. The friend's name is not stored.
- `referral_grants` gains `days` (default 30) and allows `SEALED_PASS` as a source.
  `ReferralGrantSweepService` uses `days` in place of its fixed 30.
- The sender's yearly limit is counted from sender_rewarded_at on the passes they sent. Those rows stay when a
  friend deletes their account, so deleting and rejoining cannot reset it.
- Pass grants leave `earned_from_referral_id` empty. That column deletes the grant when its referral row goes,
  and a friend deleting their account removes that row.

**Server.** A `SealedPassService`:

- `POST /api/v1/passes` makes a pass. The monthly count is checked under a lock on the sender.
- `GET /api/v1/passes/mine` gives passes left, sent, used and earned.
- `GET /api/v1/passes/{code}` is public. It gives first name, question, days and whether it can still be
  opened. Unknown, expired and claimed codes get the same answer. Limited per IP address.
- `POST /api/v1/passes/claim` is one conditional update, so two people cannot both claim. Limited per account.
- `GET /api/v1/passes/answer` marks the pass used if that has not happened yet, then works out the friend's own answer.
- Codes are 10 random characters without look-alikes. The existing "Enter a friend's code" box accepts a pass
  code or an old referral code.

**Using a pass.** After `confirmSession` or `confirmMultiSection` commits, a separate transaction marks the
pass used and creates both grants. It can never fail the save. It is safe to run twice, and the hourly sweep
picks up any that were missed. The friend's grant is started in that transaction, not left for the hourly
sweep, unless they already have free Plus running, when it queues behind it. Refreshing or re-reading an old statement does not count, nor does an import that saved no transactions.

**First statement length.** `freeLimitFinding` returns nothing when the person holds a claimed, unused pass and
has never saved a statement. The early notice and the final check both use that method, so they stay in step.

**Links.** `/pass` is a ready-made page with its own preview picture; the code stays in the query. The phone app
claims `/pass` as an app link from the next store build. Until then, and when the app is not installed, the
page opens in the browser, where the whole flow works. The code is only a way to recover the pass.

**Old program.** With the switch on, the new screen replaces the old one. Codes already shared still work under
the old rules, and progress and earned months are kept, in a small "Earlier referrals" part shown only to
people who have any. The seven-friend rule is not offered to anyone new. One friend can count under one
program only. The after-import invite card asks for a sealed pass instead.

**Switch.** Feature flag `SEALED_PASS`, off by default, read by server, web and phone. With it off, no pass can
be made or claimed, but passes already claimed are still honoured.

**Deleting an account.** A sender's unclaimed passes go. A claimed one keeps working for the friend with the
sender removed. A friend's deletion clears claimed_by, statement_import_id and content_hash. Both sides are in the
data export. `AccountPurgeSweepService` must be told about the new table.

## Loopholes and what we do

| Loophole | Answer |
|---|---|
| Delete, rejoin, repeat | The sender still gets at most 3 free months a year. The friend side can repeat only with a fresh pass and loses all its data each time. Accepted |
| Hand-made statement (CSV or Excel) | Accepted, limited by the same 3. Refusing these files would punish honest people |
| One file on many accounts | Rewarded once |
| Two phones, one person | Accepted, limited by the same 3 |
| Pass posted in public | One claim per pass |
| Guessing codes | Long random codes and a limit on tries |
| Looks like a scam | The Fynora name and a plain explanation come before any request |

We do not keep a phone number, or a coded copy of one, after an account is deleted.

Largest cost: each sender can cause at most 36 friend passes a year. Only passes where a statement is saved
cost anything, and no sender earns more than 90 days.

## What we measure

For passes only, as totals: made, opened, "I don't have it yet", claimed, first statement saved within 7 days, statement saved again
in the next 30 days, and first payment. Shown on the admin referral page, with no friend named beside a
question. Compared with ordinary sign-ups in the same weeks.

Review after 20 claimed passes or 60 days, whichever is first. If fewer than 3 of the first 20 saved a
statement, switch it off and rethink.

## Before switch-on

- Check the three answers over real statements (above). Done on 2026-12-25 over the 7 real statements left in
  the collection, imported the way a customer's are. In all 7 the total equals a plain sum of the spending rows.
  Small payments answered 5, "Where did most of the money go?" 4 and eating out 2; the rest showed plain facts.
  In the two files traced, a small payment missing from the count was one paid back in full. Whether each
  payment has the right category was not checked, so how often Dining is wrong is still not established.
- Apple and Google allowing free Plus given this way: not confirmed, and a real risk on iPhone. Apple's rule
  3.1.1 says apps may not use their own mechanisms to unlock content or functionality, and developers report
  rejections under it for referral codes (https://developer.apple.com/forums/thread/764715). App Review has
  also told a developer that rewarding the sender is acceptable but rewarding the invited person for
  downloading or registering is not (https://developer.apple.com/forums/thread/674832). Google's payments
  policy page says nothing about free rewards. Sid decided on 2026-12-25 to submit and see, without asking first.
- Let the reviewer see it. Apple's rule 2.3.1(a) wants new features described in the review notes and open to
  the reviewer. Mark the review account internal on the admin user page, put its id in
  `SEALED_PASS_TEST_ACCOUNT_IDS` on the server, and explain the pass in the notes. Links that account makes
  work for the new account they are tried with. Everyone else still sees nothing.
- Have the notice wording and privacy points checked under Indian law. Not established.
- Update Terms and the Privacy Policy, checked against the live site. Written; check them on the live site after
  the merge. The version people agree to (`LegalTerms.CURRENT_VERSION`) was not raised: raising it asks every
  customer to agree again, which is Sid's decision with the lawyer.
- Try the whole flow on a real iPhone and Android phone, from a real WhatsApp message: web with email and with
  Google, coming back a day later, and app install with the link and with the code.

## Build order

1. Server, behind the switch: table, rules, answer, first-statement length, deletion, export.
2. Web: Refer and earn, `/pass`, sign-up carry, answer screen.
3. Phone: the same screens and the app link. Needs a store build.
4. Admin totals, Terms and Privacy, then the checks above, then the switch.

## Calls made here for Sid to check

- 3 free months a year for the sender, down from the 12 discussed earlier.
- A paying sender's friend gets 60 days, and the sender gets nothing.
- The sender must have saved a statement before sending.
- An unused link does not give the pass back.
- The answer thresholds.
- Old codes keep the old seven-friend rule.
