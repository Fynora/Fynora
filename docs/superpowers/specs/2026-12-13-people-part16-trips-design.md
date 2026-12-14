# People Part 16: Trips and events

Date: 2026-12-13. Status: approved by Sid 2026-12-13. Builds on
`docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md` (Part 16 paragraph, line 318) and the
2026-10-18 shared payments and loans design, which stay in force except where this document changes them.

## 1. Why

The 11-27 design says: tag several bills as one event ("Goa trip"); the event page shows the total
spent, the user's own share, and per person what they owe or have paid. Sid asked to start it on
2026-12-13. A draft was reviewed by ChatGPT at Sid's request; its two main warnings were checked against
main and held (sections 5 and 6 below).

The aim: back from a trip, the user can answer five questions from the trip page:
how much did the trip cost, how much did I pay, what was my share, who still owes me, whom do I owe.

## 2. Decisions (Sid, 2026-12-13)

- **D1. Bills a friend paid are in version 1.** Fynora sees only the user's own statements, so without
  them a trip shows only half the trip.
- **D2. Your part of a friend-paid bill counts as your spending when you pay them**, in that bill's
  category, in the month you pay. Reports stay bank money only, so Part 14's "Not your spending adds up
  to bank spending minus Reports spending" still holds. Until paid it shows as "You owe Priya".
- **D3. What cancels out between two people cancels by itself**, as person balances already net today.
  Rahul owes you 5,000 on the trip and you owe him 3,000: his page says he owes you 2,000. The 3,000 you
  owed counts as your spending in the month it became covered (the later of the two bills' dates). The
  trip page still shows both sides and the net.
- **D4. A friend-paid bill is stored in its own tables** (the typed bill plus one part per person, a split
  mirrored), read by the same ledger. No pretend bank payment, and no new loan kind.
- **D5 (Sid, 2026-12-13, PR 3 planning). Your part of a friend-paid bill counts in the month it was
  covered** -- paid back, paid in cash, or cancelled out -- in that bill's category. Reports' "With people"
  gets a line, "Your part of bills friends paid", listing exactly that spending, so the section still ties
  to the month's figures: spending with no People answers, less Not your spending, plus this line, is the
  month's spending. Spending can then be above bank money out that month (cash, or a cancel-out against
  money from an earlier month), and the line says why. This replaces D2's "Reports stay bank money only"
  for these two cases.

## 3. Goals, non-goals, anti-goals

**Goals.** Group bills into an event; add bills a friend paid; see total, paid by you, your share, owed
to you, you owe, net per person; settle with the tools that exist (UPI link, summary text, paid in cash,
let go); every figure elsewhere stays exactly right.

**Non-goals (version 1).** Trips shared with other Fynora users or edited by friends; "Rahul pays Priya
directly" debt simplification (Fynora can't see payments between friends); cash the user spent
themselves; trip budgets; non-INR amounts; suggesting bills after an upload; reminders to friends.

**Anti-goals.** An event changing any figure by itself; a payment in the list the bank never made; the
same money counted twice (as a share, a split payment and a trip settlement); older installed phone apps
crashing on something new.

## 4. How it works today (what this builds on)

- `bill_splits` -> `split_parts` (person, amount, due date, let go) -> `split_payments` (credit or by
  hand). One split per bill, so each bill has its own people (only the two who went scuba diving get a
  part of that bill).
- `loan_entries` (LENT, PAID_BACK, BORROWED, REPAID, CASH_SETTLED, LET_GO). `PeopleLedger` rebuilds
  everything per request; nothing is copied.
- One signed net balance per person (`PeopleLedger.balances()`), and `PeopleService.settle` acts on it.
- A REPAID debit counts in no report (`PeopleLedger`, "every LENT or REPAID debit not let go").
- More paid back than owed flips the balance (10-18 rules).

## 5. The event

- `events`: id, user_id, name (required), optional start/end dates, status ACTIVE / FINISHED / ARCHIVED,
  created/updated. Finished is separate from settled: settled is always worked out, never stored.
- `event_bills`: event_id, user_id, bill_txn_id UNIQUE. A bill is in at most one event; moving it asks
  first.
- Any plain payment of the user's can join, split or not. Unsplit = all the user's own share.
- Tagging, moving, removing, archiving and deleting an event change no figure anywhere else.
- Event dates only pre-filter the bill picker; bills outside them can be added (flights booked months
  ahead).
- Delete: allowed when the event has only tagged bills. With friend-paid bills, delete is refused with a
  reason until those are removed; Archive is the normal end.

## 6. Bills a friend paid

- Form on the event page, "Someone else paid": who paid (a person, including "Someone new"), what for,
  date, total, category, how it is split (the Split screen's equal / amount / parts editor, the user can
  be left out).
- Stored as `event_other_bills` (event_id, user_id, payer person_key, total, date, note, category) and
  `event_other_bill_parts` (one per person: amount, parts). Only the user's own part creates anything
  owed: "You owe Priya 2,000". Other people's parts are shown on the trip only; Fynora does not record
  what Rahul owes Priya.
- The ledger reads the user's part as owed to the payer, so their person page, balance, Insights settle
  question and Part 17 reminders see it the same way as other money owed.
- Paying back (D2): a debit to the payer answered "paying back" (REPAID, as today) pays what is owed
  oldest first. The part of it that pays a friend-paid bill counts as spending in that bill's category, in
  the payment's month; the part that pays a borrowing stays out, as today.
- Paid in cash for a friend-paid bill: closes it and counts as spending (the user did spend it), dated the
  cash entry. They "let it go": not offered (D2 of the 11-27 design: let go only for what they owe you).
- Cancelling out (D3): when the user owes a person on a friend-paid bill and that person owes the user
  (any split part or loan), the smaller side cancels by itself; the cancelled part of the friend-paid bill
  counts as spending in the month it became covered.
- Edit / delete a friend-paid bill: free while nothing of the user's part is paid or cancelled; after
  that, refused with a reason (same pattern as removing a paid person in Part 7a). Undo works.
- Refunds on a friend-paid bill are typed by hand as a lower total.

## 7. The trip page (web and phone)

Under People, an "Events" list (active first, then finished; archived behind a filter). The page:

- Header: name, dates, number of bills, Active / Finished.
- Figures: **Trip total** (all bills, net of refunds already linked), **You paid** (your bank bills),
  **Your share**, **Owed to you**, **You owe**, **Net**. Office-reimbursable bills shown apart as "Office
  will pay back" with received / waiting.
- People: per person, owed to you and you owe on this trip, and the net; tap opens their person page.
- Bills: your bills and friend-paid bills, each with who paid and its split; tap opens the Split screen
  (yours) or the friend-paid form.
- Settle: per person, the summary text preview (Part 10 pattern) and the UPI pay link when they owe you;
  "Paid in cash" as on the person page. Opening a UPI link never marks anything paid.

Tagging also from the Split screen (event picker with "New event") and payment details ("Add to event").

## 8. Edge cases the builder must cover

- Bill edited: follows the current amount. Deleted: leaves the event. Turned into a transfer/refund:
  shown greyed, not counted.
- A refund on a split trip bill after a friend paid their part: existing overpay flip applies; the trip
  shows it.
- Family: existing family rules apply unchanged; being in an event changes nothing for family.
- Typed-in people and payee joins work as everywhere (one person, one balance).
- A credit is counted once: as a share, a split payment, or paying a friend-paid debt, never twice.
- Paise: splits divide exactly, as the Split screen does today.
- Older phone apps: they never see events. Person balances they show may include friend-paid amounts;
  they must not crash and must not offer an action the server refuses without a reason. Checked before
  merge against the last store build.
- Account delete / export include the new tables.

## 9. Build order (one PR each)

1. Server: events, tagging, event summary API; tests that tagging changes no figure.
2. Web + phone: Events list, trip page, tagging from Split screen and payment details.
3. Server + apps: friend-paid bills (tables, ledger, paying back as spending, cancelling out, edit/undo).
4. Settle from the trip page + hardening (refunds, older-app checks, export/delete).

## 10. Left to the builder

Table and endpoint names; how the ledger books the spending of a repayment under the friend-paid bill's
category without changing the payment's own category (to be checked in the plan); copy wording beyond
the strings above; the order of rows on the trip page.
