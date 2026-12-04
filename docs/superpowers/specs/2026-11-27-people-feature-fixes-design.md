# Money with people: fixes and new features

Date: 2026-11-27. Status: approved by Sid 2026-11-27, all decisions made. Builds on
`docs/superpowers/specs/2026-10-18-shared-payments-and-loans-design.md` (the original design, "the 10-18
spec" below), which stays in force except where this document changes it.

## 1. Why

Sid pressed **Lent** on a payment to a person on the phone and got "Fynora can't tell this sender apart
from others, so it can't keep this for them." Tracing that one message through the code showed a wider
set of problems across Split this, Share of a bill, Lent, Paid back, Borrowed, settling up, Every month
and recognising a person. Sid asked for one design that fixes every part, then added ten new features
and a Split screen with equal and unequal splits, then push notifications and emails (all
2026-11-27), all to be built one part at a time.

Real customers use the app (since 2026-10-11), so every part has to keep figures exactly right, and
older phone apps already installed have to keep working against the new server.

One limit shapes every feature: Fynora learns about payments only when the user uploads a statement
(Gmail sync is paused). Nothing reacts the moment money moves; things react when a statement comes in,
or on a date the user set.

## 2. How it works today (short)

- **Answers sit beside payments, never on them.** `share_links` (a credit is someone's share of a bill),
  `loan_entries` (lent, paid back, borrowed, repaid, paid in cash, let go) and `split_rules` ("every
  month"). `PeopleLedger.build` reads them with the user's rows on every request and works out spending,
  income and each person's balance. Nothing is copied into a figure.
- **Which payments qualify.** Only plain rows (`reconciliationStatus == OK`: not a transfer, refund,
  reversal or investment transfer). A bill is a plain expense, a credit is plain money in.
- **Who a person is.** `Transaction.counterpartyKey`, from `CounterpartyIdentity.keyOf`. A full UPI id
  keys as `vpa:<part before @>` (the app part after `@` is dropped, so `<phone number>@ybl` and
  `<phone number>@paytm` are one person). A name-only narration keys as `name:<name>`. Partial ids key as
  `masked:` or `cut:`. `identifiesOnePayee` accepts `vpa:` (except gateway and partner-prefix ids) and
  `name:` (except rail and gateway words), and refuses everything else.
- **Where identity is required.** Linking one share (`PeopleService.link`) does not check it. Lent,
  Paid back, Borrowed (`addEntry`), Every month (`addSplitRule`), the person page (`personOf`) and every
  Insights question except "Is it their share?" do.
- **Splitting today** only links money that has already arrived. There is no way to say what someone
  should pay before they pay (the 10-18 spec left that out on purpose; Part 7 changes this at Sid's
  request).

## 3. Problems found

Traced in code on main at 33d74d1d9. Nothing was run against production data.

| # | Problem | Where |
|---|---------|-------|
| P1 | Lent is offered on any payment to a person, but the server refuses it when the id is unclear. This is what Sid hit. | `PeopleTransactionSection.tsx:90`, `PeopleModal.tsx:77` vs `PeopleService.addEntry` |
| P2 | Same for Paid back and Borrowed on the row, and for "They owed you" / "Borrowed" after "No, it's not a share" in Insights (the share question is not limited to clear ids). | `PeopleSuggestions` SHARE_CHECK, `PeopleLookAtRow.tsx`, `PeopleQuestion.tsx` |
| P3 | Lent, Paid back, Borrowed, Paid in cash and Let it go cannot be undone from any screen. `DELETE /people/entries/{id}` exists; nothing calls it, and the person timeline does not carry entry ids. The 10-18 spec's goal 6 says every link can be undone. | `PersonScreen.tsx`, `Person.tsx`, `PeopleDtos.TimelineItem` |
| P4 | Paying back money you borrowed cannot be recorded. `REPAID` exists on the server and in the 10-18 spec's table; no button creates it. "Paid in cash" and "Let it go" work only when the person owes you. | row screens, `PeopleService.settle` |
| P5 | Refusals say "That doesn't fit this payment." for several different reasons. | `ErrorCode.PEOPLE_WRONG_DIRECTION` |
| P6 | The unclear-id message says "sender" even on a payment the user made. | `ErrorCode.PEOPLE_NOT_ONE_PAYEE` |
| P7 | The row does not say what you already answered. | row screens |
| P8 | A share's amount cannot be chosen, although the API accepts one. | `BillPickerModal.tsx`, `BillPickerSheet.tsx` |
| P9 | One person with two different UPI ids becomes two people, with no way to join them, and an unclear-id payment cannot be assigned to a known person. | `CounterpartyIdentity`, no merge anywhere |
| P10 | "Yes, paid back" in Insights saves in two separate calls; if the second fails, the first stays. | `PeopleLookAtRow.tsx`, `PeopleQuestion.tsx` |

## 4. Goals, non-goals, anti-goals

**Goals**
1. No button that is certain to fail. Every action shown can succeed, or the screen says plainly why it
   is not offered.
2. Every answer can be undone, and figures go back exactly (the 10-18 spec's goal 6, finished).
3. Both directions of a loan work end to end.
4. When Fynora splits one person in two, the user can join them, and can say who an unclear payment was.
5. Every refusal names its reason in plain words.
6. Splitting a bill works the way people split in real life: equally, by amount or by parts, before or
   after the money arrives, once or every month.
7. People can see, name and share what is going on with each person.

**Non-goals**
- Bills that are not in the user's statements (still out: every split starts from a statement row).
- Cash that never touches a statement, beyond settling a balance.
- Joining people automatically, or by AI.
- Fynora sending anything on the user's behalf, or contacting the friend. Shared summaries and payment
  links are shared by the user themselves; push and email (Part 17) go only to the user.

**Anti-goals**
- A merge, assignment or split the user did not confirm changing anyone's figures.
- An undo that leaves a figure different from before the answer.
- A bill counted twice: once lowered by what a friend owes, and again by the money they then send.
- An older installed app breaking against the new server.
- A "who owes you" list, shared summary or notification that reads as shaming.
- A notification that shows a friend's name or an amount on a locked phone screen without the user
  choosing that (D10).
- Notifications so frequent the user turns all of Fynora's notifications off.

## 5. Part A: fixes

Each part is one PR (web, phone and server together), built and verified before the next starts.

### Part 1. No dead-end buttons, clear refusals (P1, P2, P5, P6, P7)

**What the user sees.**

```
With people
  Marked as lent · ₹500            (when already answered; Undo comes in Part 2)
  Split this                    >
  Lent                          >  (only when Fynora can tell who this is)
  "Your bank didn't show who this was paid to clearly enough to keep track of a loan."
                                   (instead of Lent / Paid back / Borrowed, when it can't)
```

**Server.**
- New `GET /api/v1/people/transactions/{txnId}`: whether this payment's person can be tracked, the
  person (key and label) when it can, the user's current answer on it (entry id, direction, amount), and
  any split on it (Part 7). Existing `personOf` and `billShares` stay for older apps.
- Each Insights suggestion carries `trackable`. "No, it's not a share" offers "They owed you" and
  "Borrowed" only when it is true; otherwise only "Something else".
- Split `PEOPLE_WRONG_DIRECTION` into specific codes. Proposed wording (Sid can change it):
  - already split: "This bill is already split. Undo its shares first to mark it lent."
  - already lent or repaid: "This payment is marked as lent. Undo that first to split it."
  - not plain: "This is a transfer, refund or reversal, so it isn't money with a person."
  - wrong side: "That doesn't fit a payment in this direction." (kept for API misuse)
- New wording for `PEOPLE_NOT_ONE_PAYEE`: "Your bank didn't show who this was clearly enough, so Fynora
  can't keep track of money with them."
- New error codes take the next free `TXN_0xx` numbers at build time.

**Approaches considered.** (a) Hide the button and show one line why (picked). (b) Show it greyed out
with the reason on tap: more taps, and greyed controls read as broken. (c) Save it as a one-off loan tied
to that payment: fragments balances; Part 5's "Who is this?" solves the same need properly.

### Part 2. Undo everywhere (P3)

- **Row.** "Marked as lent · ₹500 · Undo" (and the same for paid back, borrowed, repaid) calls the
  existing `DELETE /people/entries/{id}`.
- **Person page.** Every timeline line made from an entry gets Undo: lent, paid back, borrowed, repaid,
  paid in cash, let go. `TimelineItem` gains `entryId` (null for shares). Shares keep their existing Undo
  on the bill; a share made by an every-month rule is undone by removing the rule, as today.
- `deleteEntry` already restores the category a let-go changed and removes a lent payment's let-gos with
  it. Undoing "paid in cash" reopens the balance.
- No confirmation dialog: answering again reverses an undo. The screen says "Undone."

### Part 3. Paying back what you borrowed (P4)

- **Row.** On a payment to a person the user owes, offer "Paid them back" (`REPAID`) in place of "Lent".
- **Insights.** Mirror of the payback question: "Paying back what you borrowed? You owe Priya ₹500."
- **Settle when you owe.** "Paid in cash" works from either side and closes the balance to zero.
  `settle` accepts any non-zero balance. The ledger needs to know which side a cash settle closed: the
  builder picks between a new direction value and storing the side. A new value needs a migration:
  `loan_entries.direction` has a check constraint listing the six values (V281).
- **Ledger rule (my call).** `REPAID` mirrors `PAID_BACK`: it moves a balance the user owes toward zero,
  and past zero the excess counts the other way; with nothing owed it does not touch the balance, and the
  payment still leaves spending.
- "They let it go" for a debt the user owes is not included (D2).

### Part 4. Choosing a share's amount (P8)

The picker shows an amount field filled with the most that fits (what is left of the credit and of the
bill). The user can lower it. `POST /people/shares` already caps and accepts it. (Marking part of a
payment as lent is covered by the Split screen, Part 7.)

### Part 5. Same person (P9)

Two user-confirmed tools, both undoable, both applied when the ledger reads (nothing rewritten in
`transactions`):

- **"Same person as…"** on the person page: pick another person. Stored as
  `person_aliases (user_id, key, joined_to_key)`. Every place that reads a person key (rows,
  `loan_entries.person_key`, `split_rules.sender_key`, split parts, family settings, names, suggestions,
  the Ledger person filter) maps it through the alias first, through one helper. The joined person shows
  one balance and one timeline. If either id was marked Family, the joined person is family (my call: it
  only stops questions, never changes a figure). Undo: "Not the same person".
- **"Who is this?"** on an unclear-id payment: pick a person. Stored as
  `txn_person (user_id, txn_id, person_key)`. That payment then counts as theirs, and Lent, Paid back and
  Borrowed become available on it. Undo removes the row.
- **People typed in by name** (needed by the Split screen for friends who have never paid you): a key
  `manual:<id>` with the typed name. When that friend's money later arrives under their real UPI id,
  "Same person as…" joins them.
- A join's target must be a clear id or a typed-in person, never a weak key.
- No suggested pairs at first (D4).

**Approaches considered.** (a) Join at read time through an alias table (picked: undoable, nothing
rewritten). (b) Rewrite `counterparty_key` on rows: not undoable, and re-imports and backfill sweeps
overwrite it. (c) Match by name automatically: a wrong join silently moves one person's money onto
another, an anti-goal.

**Names (Part 8):** A joined person takes the target's name: the join is one change in `PersonNames`, which reads person labels from `PersonNames` (the name the user gave, else the bank's). `PersonLabelGuardTest` fails on any other way.

### Part 6. "Yes, paid back" in one step (P10)

`POST /people/entries` accepts an optional `lentTxnId`. With it, the server marks that earlier payment
Lent and this one Paid back in one transaction, or neither.

## 6. Part B: the Split screen

### Part 7. Split a bill: equally, by amount, by parts

Replaces the earlier "split before a friend pays" idea and "split equally". Sid asked for unequal
splits alongside equal ones.

**Names (Part 8):** The Split screen reads person labels from `PersonNames` (the name the user gave, else the bank's). `PersonLabelGuardTest` fails on any other way.

**What the user sees** (from "Split this" on any plain bill):

```
Split ₹3,000 · Dinner, 12 Nov
[ Equally ]  [ By amount ]  [ By parts ]

  You       ₹1,000
  Rahul     ₹1,200   paid ✓
  Priya     ₹  800   waiting
  + Add someone
  ─────────────────
  Total     ₹3,000 ✓
[ Repeat every month ]           [ Save ]

Money already received from someone?  Link it  >   (today's flow, kept)
```

- **Equally:** pick people; Fynora divides the bill among them and you.
- **By amount:** type each person's amount; what nobody takes is your share.
- **By parts:** for rent by room size (big room 2 parts, others 1); Fynora works out rupees.
- **Add someone:** pick from your people (clear ids, or joined ones), or type a name (Part 5).

**Rules.**
- The parts cannot add up to more than the bill (less what is already linked as shares); Save stays off
  until they fit.
- Paise left over from dividing go to the user's share.
- Only plain bills can be split.

**What it does to figures (the core rule).**
- Saving a split lowers the bill by what others owe, straight away, in the bill's month and category:
  your spending is your share. Each person's balance goes up by their part, dated the bill's date. This
  is how Lent already behaves (money owed to you is not your spending).
- When that person's money arrives, it closes their part: it counts as paid back (leaves income,
  balance goes down). It is **not** also a share of the bill, so the bill is lowered once, never twice.
- Fynora suggests the link when a credit from someone in a split comes in close to what they owe
  (within 14 days, like today's bill window). The user confirms it. The link is explicit (this credit
  pays this part), so it works even when the credit's id differs from the part's person, for example a
  typed-in friend paying from their UPI id; Fynora then offers "Same person as…" (Part 5) once.
- Pays less: the rest stays owed ("Rahul owes you ₹200"). Pays more: the existing "What was the rest?"
  question asks about the extra.
- Let go of an unpaid part: that part goes back into the user's share of the bill, in the bill's own
  category (my call: a dinner let go is still dinner, not a gift; today's whole-payment let-go to Gifts
  & Donations stays for Lent).
- Undo the split: every part goes, balances drop, and credits linked to it go back to unanswered (my
  call: nothing stays hidden after an undo).
- Money that arrived before any split was set still links the old way ("Link it"); a bill can carry both
  as long as everything adds up to no more than the bill.

**Every month.** "Repeat every month" saves the split as a rule: each month's matching bill (same
category and payee, as split rules match today) is split the same way. Rent changes: edit the rule. The
existing "Coming up" list shows whose part is due and marks it late.

**Data (builder's shape, one source of truth).** A split on a bill with its mode and parts (person,
amount, parts count), a link from a credit to the part it paid, and split rules gaining parts. Ledger
reads them in `PeopleLedger.build` beside shares and entries. Migrations take the next free version.

**Approaches considered.** (a) Expected parts that lower the bill now and close when paid (picked:
matches Lent, and the user sees their real share immediately). (b) Lower the bill only when money
arrives (today's shares) and show expected parts as a reminder only: the user's spending looks too high
until everyone pays, and some never do. (c) Record each part as a Lent entry: Lent is tied to the
bill's payee and one entry per payment (`UNIQUE (txn_id, direction)`, V281), so it cannot hold several
friends on one restaurant bill.

## 7. Part C: new features

### Part 8. Rename a person

The bank prints "RAHUL KUMAR S" or a cut name. On the person page, "Rename" stores a name the user
types (a new `display_name` on `person_settings`, migration). Every label (balances, Insights,
timeline, Split screen, shared summary) prefers it. A joined person (Part 5) uses the target's name.
Clearing it goes back to the bank's name.

### Part 9. See all payments with a person

"Show all payments" on the person page opens the Ledger filtered to that person, money sent and
received, not only what was answered. A Ledger filter by one transaction's payee already exists
(`payeeOf`, used by Quick sort); this needs a filter by person that also follows joins and "Who is
this?" assignments (Part 5).

### Part 10. A summary you can share

On the person page, "Share summary" builds text like "Rahul owes you ₹1,500: ₹1,000 dinner on 2 Nov,
₹500 cab on 9 Nov", from the open items since the balance was last zero, plus the user's UPI payment
link when they have saved their own UPI id (as "Ask" does today). It opens the share sheet or copies,
like `AskForMoney`. Plain, friendly wording; no totals of other people.

**Names (Part 8):** The summary reads person labels from `PersonNames` (the name the user gave, else the bank's). `PersonLabelGuardTest` fails on any other way.

### Part 11. Link several shares at once

The "who paid a share?" picker lets the user tick several credits and link them in one go. A new batch
endpoint links them in one transaction, in the order shown, each capped by what is left, or none.

### Part 12. Office reimbursements

"Reimbursable" on a bill is a Split screen preset: one part, the whole amount (or a typed amount), owed
by the employer. The employer is picked from earlier payers (usually a company name key) or typed in.
While waiting, the bill shows "Reimbursable · waiting ₹2,400" and is out of spending, like a split part.
When the payout arrives, the user links it (the picker includes credits that are not from people, for
this preset only). "Not reimbursed" lets the part go, back into spending in its own category. Reports
show reimbursements on their own line (Part 14).

### Part 13. Due dates on loans

Lent, Borrowed and each split part can carry an optional due date ("Rahul said by 5 Dec"). The settle
question then appears the day after the due date instead of after the fixed 60 days
(`SETTLE_AFTER_DAYS`). The person page shows "Due 5 Dec". No reminders outside the app.

### Part 14. "With people" in Reports

A Reports section per month: lent, paid back to you, borrowed, you paid back, shares received, split
parts still owed, reimbursements. All from `PeopleLedger`. Verification: the builder writes down the
identity that ties these lines to Reports' spending and income totals for a month, and checks it at
value level for a test user who has every kind of answer.

### Part 15. What came in, after an upload

After a statement import finishes, Insights shows one card: what was linked automatically ("3 shares
for October rent linked") and what is still missing ("Priya's part hasn't come yet"). It reads the
existing expected-shares list and the rules. The same news can also arrive as a push or email (Part 17).

### Part 16. Trips and events

Tag several bills as one event ("Goa trip"). The event page shows the total spent, the user's own share
across all its bills, and per person what they owe or have paid. Built on the Split screen (each bill's
split feeds the event). Last, because it depends on everything before it.

### Part 17. Push notifications and emails

Sid added this on 2026-11-27. Everything is sent only to the user, never to the friend.

**Built on what exists.** The notification platform (`com.finora.notification`) already sends PUSH and
EMAIL through an outbox and worker, with copy in `notification_templates` (one row per type and
channel), an idempotency key per message, per-category preferences (`NotificationCategory`: SECURITY,
FINANCIAL, MARKETING, REMINDERS), and a per-day cap for campaigns (`DailyCapStore`). This part adds new
`NotificationType` values and template rows; it does not build a new sender.

**What gets sent.** Most people news can only appear after a statement upload, because that is when
Fynora sees new payments. The rest is date-driven and checked by a daily job.

| Event | When | Channel | Category | Sent at most |
|-------|------|---------|----------|--------------|
| Shares came in / still missing (Part 15) | When an import finishes | Push | FINANCIAL | Once per import (keyed on the import job) |
| An every-month share is late | Daily job, the day after it usually comes | Push | REMINDERS | Once per rule per month |
| A loan or split part passed its due date (Part 13) | Daily job | Push | REMINDERS | Once per entry or part |
| Someone has owed you a while (the settle question) | Daily job, at the same point Insights asks | Push | REMINDERS | Once per balance (same key Insights uses to stop asking) |
| A reimbursement still waiting after 30 days (Part 12) | Daily job | Push | REMINDERS | Once per reimbursement |
| Monthly "With people" summary | First days of the month | Email | FINANCIAL | Once a month (D11) |

**Rules (my calls unless marked).**
- Its own switch in notification settings, "Money with people", on top of the category switches, so
  someone tired of loan reminders keeps statement news (the same reasoning Gate 2b used for REMINDERS).
- At most one people push per user per day; anything else that day waits for the next, or folds into
  the after-upload one.
- Daily-job pushes go out in the daytime, Indian time, never at night.
- Family people never trigger a reminder (as Insights never asks about them).
- Tapping a push opens the right screen: the Insights card, the person page or the bill.
- Lock-screen wording does not show a friend's name or an amount by default (D10), for example "A share
  you were waiting for came in." The email can show details, because it goes to the user's own verified
  address (D10 decides this too).
- Wording is friendly and never says someone "failed to pay"; it is about the user's own money.
- Turning the switch off stops new sends at once; nothing queued for that user goes out afterwards.

**Not included.** SMS (the platform has a channel for it; cost and DLT registration make it a separate
decision), and anything sent to the friend.

## 8. Order

| Step | Parts | Why here |
|------|-------|----------|
| 1 | 1, 2 | Stop the harm: failing buttons and permanent mistakes |
| 2 | 3, 6 | Finish what the 10-18 spec promised |
| 3 | 8, 9, 10 | Small, safe, useful every day |
| 4 | 4, 11 | Better linking of money already received |
| 5 | 5 | Same person and typed-in people; the Split screen needs them |
| 6 | 7 | The Split screen |
| 7 | 12, 13 | Built on the Split screen |
| 8 | 14, 15 | Show everything above in Reports and after uploads |
| 9 | 17 | Push and email, once there is news worth sending (Parts 12, 13, 15) |
| 10 | 16 | Trips, on top of all of it |

## 9. Decisions for Sid

| # | Question | Status |
|---|----------|-------------------|
| D1 | Unclear-id payments: hide Lent/Paid back/Borrowed with a reason line, or show them greyed? | Decided by Sid 2026-11-27: hide, with the reason line |
| D2 | Add "They let it go" for money the user owes (it would count as income)? | Decided by Sid 2026-11-27: not now |
| D3 | Marking part of a payment as lent | Covered by the Split screen (Part 7) |
| D4 | Suggest likely same-person pairs, or only manual joining? | Decided by Sid 2026-11-27: by hand at first |
| D5 | Split before a friend pays | Decided by Sid 2026-11-27: yes, as the Split screen |
| D6 | Saving a split lowers the user's spending straight away (Part 7, approach a) | Decided by Sid 2026-11-27: yes |
| D7 | An unpaid split part that is let go returns to the bill's own category, not Gifts | Decided by Sid 2026-11-27: yes |
| D8 | A reimbursable bill is out of spending while waiting (Part 12) | Decided by Sid 2026-11-27: yes |
| D9 | The proposed refusal wording (Part 1), summary wording (Part 10) and notification wording (Part 17) | Decided by Sid 2026-11-27: proposed wording stands; edit freely during review of each PR |
| D10 | Push on a locked screen: show the friend's name and amount, or keep it general? Email: show details? | Decided by Sid 2026-11-27: push general on the lock screen; details in the email |
| D11 | Monthly "With people" email: on by default, or only if the user turns it on? | Decided by Sid 2026-11-27: only if the user turns it on |
| D12 | Push and email for money with people at all | Decided by Sid 2026-11-27: yes |

## 10. Constraints for every part

- Older installed apps: new fields are optional, existing endpoints keep their shape, and new error codes
  only replace a message the old app already shows as-is.
- Figures verified at value level, not only by tests: for each part, a before/after check of a test
  user's Reports totals and person balances over a scenario that exercises it (lend, undo; borrow,
  repay; split by parts, friend pays less, let go, undo; join two ids, undo; reimbursement paid and not
  paid).
- Migrations (Parts 3 if needed, 5, 7, 8, 13, 16, and 17's template rows and switch) each take the next
  free Flyway version after fetching main at build time.
- Each new `NotificationType` lands with its `notification_templates` rows in the same PR: a type with no
  template row cannot render and dead-letters.
- Phone changes are JavaScript only; how they reach phones (store build or update) is Sid's call per
  release.
- Web and phone change together in each part.

## 11. Left to the builder

- Exact endpoint and field names, and response shapes.
- Whether the cash-settle side is a new direction or a stored side (Part 3).
- Where the person-key helper lives, as long as every key read goes through it (Part 5).
- Table shapes for splits, split parts, split payments and events (Parts 7, 16), within the rules above.
- Test layout, following `PeopleLedgerTest`, `PeopleServiceIT`, `PeopleSuggestionsTest` and the screen
  tests.
