# Money with people: fixes across the whole feature

Date: 2026-11-27. Status: draft for Sid's review. Builds on
`docs/superpowers/specs/2026-10-18-shared-payments-and-loans-design.md` (the original design, "the 10-18
spec" below), which stays in force except where this document changes it.

## 1. Why

Sid pressed **Lent** on a payment to a person on the phone and got "Fynora can't tell this sender apart
from others, so it can't keep this for them." Tracing that one message through the code showed a wider
set of problems across Split this, Share of a bill, Lent, Paid back, Borrowed, settling up, Every month
and recognising a person. Sid asked for one design covering fixes for every part, to be built one part
at a time.

Real customers use the app (since 2026-10-11), so every fix has to keep figures exactly right, and older
phone apps already installed have to keep working against the new server.

## 2. How it works today (short)

- **Your answers sit beside payments, never on them.** `share_links` (a credit is someone's share of a
  bill), `loan_entries` (lent, paid back, borrowed, repaid, paid in cash, let go) and `split_rules`
  ("every month"). `PeopleLedger.build` reads them with the user's rows on every request and works out
  spending, income and each person's balance. Nothing is copied into a figure.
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

## 3. Problems found

Traced in code on main at 33d74d1d9. Nothing was run against production data.

| # | Problem | Where |
|---|---------|-------|
| P1 | Lent is offered on any payment to a person, but the server refuses it when the id is unclear. This is what Sid hit. | `PeopleTransactionSection.tsx:90`, `PeopleModal.tsx:77` vs `PeopleService.addEntry` |
| P2 | Same for Paid back and Borrowed on the row, and for "They owed you" / "Borrowed" after "No, it's not a share" in Insights (the share question is not limited to clear ids). | `PeopleSuggestions` SHARE_CHECK, `PeopleLookAtRow.tsx`, `PeopleQuestion.tsx` |
| P3 | Lent, Paid back, Borrowed, Paid in cash and Let it go cannot be undone from any screen. `DELETE /people/entries/{id}` exists; nothing calls it, and the person timeline does not carry entry ids. The 10-18 spec's goal 6 says every link can be undone. | `PersonScreen.tsx`, `Person.tsx`, `PeopleDtos.TimelineItem` |
| P4 | Paying back money you borrowed cannot be recorded. `REPAID` exists on the server and in the 10-18 spec's table; no button creates it. "Paid in cash" and "Let it go" work only when the person owes you. A "You owe Priya" balance can only be cleared by mislabelling the payment as Lent. | row screens, `PeopleService.settle` |
| P5 | Refusals say "That doesn't fit this payment." for several different reasons: the bill is already split, it is already marked lent, it is a transfer or refund, or it is a part-answer where none is allowed. | `ErrorCode.PEOPLE_WRONG_DIRECTION` |
| P6 | The unclear-id message says "sender" even on a payment the user made. | `ErrorCode.PEOPLE_NOT_ONE_PAYEE` |
| P7 | The row does not say what you already answered. A payment marked Lent shows the same buttons as one never answered. | row screens |
| P8 | A share's amount cannot be chosen: the picker always links as much as fits, although the API accepts an amount. | `BillPickerModal.tsx`, `BillPickerSheet.tsx` |
| P9 | One person with two different UPI ids (for example `rahul.sharma@okaxis` and `<phone number>@ybl`) becomes two people with two balances, and there is no way to join them. An unclear-id payment cannot be assigned to a known person either. | `CounterpartyIdentity`, no merge anywhere |
| P10 | "Yes, paid back" in Insights saves in two separate calls (mark the earlier payment Lent, then mark this one Paid back). If the second fails, the first stays. | `PeopleLookAtRow.tsx`, `PeopleQuestion.tsx` |

## 4. Goals, non-goals, anti-goals

**Goals**
1. No button that is certain to fail. Every action shown can succeed, or the screen says plainly why it
   is not offered.
2. Every answer can be undone from where it was given or from the person page, and figures go back
   exactly (the 10-18 spec's goal 6, finished).
3. Both directions of a loan work end to end: lend and get paid back; borrow and pay back.
4. When Fynora splits one person in two, the user can join them, and can say who an unclear payment was.
5. Every refusal names its reason in plain words.

**Non-goals (unchanged from the 10-18 spec unless Sid decides otherwise, see D5)**
- Typing in splits for bills that are not in the user's statements.
- Cash that never touches a statement, beyond settling a balance.
- Joining people automatically, or by AI.

**Anti-goals**
- A merge or assignment the user did not confirm changing anyone's balance.
- An undo that leaves a figure different from before the answer.
- An older installed app breaking against the new server.

## 5. The fixes, in seven parts

Each part is one PR (web, phone and server together), built and verified before the next starts.

### Part 1. No dead-end buttons, clear refusals (P1, P2, P5, P6, P7)

**What the user sees.** On a payment row, "With people" shows only what can work:

```
With people
  Marked as lent · ₹500            (when already answered; Undo comes in Part 2)
  Split this                    >
  Lent                          >  (only when Fynora can tell who this is)
  "Your bank didn't show who this was paid to clearly enough to keep track of a loan."
                                   (instead of Lent / Paid back / Borrowed, when it can't)
```

**Server.**
- New `GET /api/v1/people/transactions/{txnId}`: whether this payment's person can be tracked
  (`identifiesOnePayee`), the person (key and label) when it can, and the user's current answer on it
  (entry id, direction, amount) if any. Existing `personOf` and `billShares` stay for older apps.
- Each Insights suggestion carries `trackable`. "No, it's not a share" offers "They owed you" and
  "Borrowed" only when it is true; otherwise only "Something else".
- Split `PEOPLE_WRONG_DIRECTION` into specific codes with their own messages. Proposed wording (Sid can
  change it):
  - already split: "This bill is already split. Undo its shares first to mark it lent."
  - already lent or repaid: "This payment is marked as lent. Undo that first to split it."
  - not plain: "This is a transfer, refund or reversal, so it isn't money with a person."
  - wrong side: "That doesn't fit a payment in this direction." (kept for API misuse; the screens no
    longer offer it)
- New wording for `PEOPLE_NOT_ONE_PAYEE`: "Your bank didn't show who this was clearly enough, so Fynora
  can't keep track of money with them."
- New error codes take the next free `TXN_0xx` numbers at build time.

**Approaches considered.** (a) Hide the button and show one line why (picked: no dead end, and the
reason is visible). (b) Show it greyed out with the reason on tap: more taps for the same outcome, and
greyed controls read as broken. (c) Let it save as a one-off loan tied to that payment: fragments
balances and cannot be paid back against; Part 5's "Who is this?" solves the same need properly.

### Part 2. Undo everywhere (P3)

- **Row.** "Marked as lent · ₹500 · Undo" (and the same for paid back, borrowed, repaid) calls the
  existing `DELETE /people/entries/{id}`.
- **Person page.** Every timeline line made from an entry gets Undo: lent, paid back, borrowed, repaid,
  paid in cash, let go. `TimelineItem` gains `entryId` (null for shares). Shares keep their existing
  Undo on the bill; a share made by an every-month rule is undone by removing the rule, as today.
- **Server behaviour to keep.** `deleteEntry` already restores the category a let-go changed and removes
  a lent payment's let-gos with it. Undoing a "paid in cash" simply reopens the balance.
- No confirmation dialog: undo is itself reversible by answering again. The screen says "Undone."

### Part 3. Paying back what you borrowed (P4)

- **Row.** On a payment to a person the user owes (balance below zero), offer "Paid them back" (`REPAID`)
  in place of "Lent". With no debt to them, "Lent" as today.
- **Insights.** A mirror of the payback question: a payment to someone the user owes asks "Paying back
  what you borrowed? You owe Priya ₹500."
- **Settle when you owe.** "Paid in cash" works from either side and closes the balance to zero.
  `settle` accepts any non-zero balance. The ledger needs to know which side a cash settle closed: the
  builder picks between a new direction value and storing the side. A new value needs a migration:
  `loan_entries.direction` has a check constraint listing the six values (V281).
- **Ledger rule (my call, for Sid to check).** `REPAID` mirrors `PAID_BACK`: it moves a balance the user
  owes toward zero, and past zero the excess counts the other way; with nothing owed it does not touch
  the balance (a debt Fynora never saw), and the payment still leaves spending.
- "They let it go" for a debt the user owes is not in this part (see D2).

### Part 4. Choosing amounts (P8)

- **Share amount.** The picker shows an amount field filled with the most that fits (what is left of the
  credit and of the bill). The user can lower it. `POST /people/shares` already caps and accepts it.
- **Lent part of a payment (D3).** If Sid agrees: a payment to a person can be marked partly lent ("₹1,000
  of this ₹2,000 was a loan"). Today `addEntry` refuses a part-answer on a bill, and the ledger drops the
  whole bill from spending when it is lent. A part-lent bill must instead lower the bill by the lent
  amount, the way a share does, and a bill could then carry both shares and a part-loan as long as they
  add up to no more than the bill.

### Part 5. Same person (P9)

Two user-confirmed tools, both undoable, both applied when the ledger reads (nothing rewritten in
`transactions`):

- **"Same person as…"** on the person page: pick another person from the user's people list. Stored as
  `person_aliases (user_id, key, joined_to_key)`. Every place that reads a person key (rows,
  `loan_entries.person_key`, `split_rules.sender_key`, family settings, suggestions, labels) maps it
  through the alias first, through one helper. The joined person shows one balance and one timeline.
  If either id was marked Family, the joined person is family (my call: it only stops questions, it
  never changes a figure). Undo: "Not the same person" removes the alias.
- **"Who is this?"** on an unclear-id payment (where Part 1 shows the reason line): pick a person from the
  list. Stored as `txn_person (user_id, txn_id, person_key)`. That payment then counts as theirs, and
  Lent, Paid back and Borrowed become available on it. Undo removes the row.
- Only people with a clear id can be picked as the target, so a join never lands on a weak key.
- Suggesting likely pairs (same name, two ids) is left out at first (see D4).

**Approaches considered.** (a) Join at read time through an alias table (picked: undoable, nothing
rewritten, matches how the ledger already works). (b) Rewrite `counterparty_key` on the rows: not
undoable, and the next re-import or backfill sweep would overwrite it. (c) Make `CounterpartyIdentity`
smarter (match by name too): the 10-18 design chose over-splitting on purpose because a wrong join
silently moves one person's money onto another, which is an anti-goal.

### Part 6. "Yes, paid back" in one step (P10)

`POST /people/entries` accepts an optional `lentTxnId`. With it, the server marks that earlier payment
Lent and this one Paid back in one transaction, or neither. Both apps send one call.

### Part 7. Split with someone who hasn't paid yet (D5, only if Sid wants it)

Today a dinner paid to a restaurant can be split only once friends have sent money. This part would let
the user say "Rahul owes me ₹1,000 of this bill" before he pays: a `LENT` entry whose person is a friend
picked from the list, not the bill's payee, for part of the bill. It needs `loan_entries` to allow
several people on one bill (today `UNIQUE (txn_id, direction)` from V281 allows one), and it moves toward the 10-18
spec's non-goal, so it is Sid's decision.

## 6. Order

1, 2, 3, 6, 4, 5, then 7 if wanted. Parts 1 and 2 stop the harm (failing buttons, permanent mistakes);
3 and 6 finish what the 10-18 spec promised; 4 and 5 add new abilities.

## 7. Decisions for Sid

| # | Question | My recommendation |
|---|----------|-------------------|
| D1 | Unclear-id payments: hide Lent/Paid back/Borrowed with a reason line, or show them greyed? | Hide, with the reason line |
| D2 | Add "They let it go" for money the user owes (it would count as income)? | Not now |
| D3 | Allow marking part of a payment as lent (Part 4)? | Yes |
| D4 | Suggest likely same-person pairs, or only manual joining? | Manual only at first |
| D5 | Build Part 7 (split before a friend pays)? | Decide after Parts 1–6 ship |
| — | The proposed refusal wording in Part 1 | Sid to edit freely |

## 8. Constraints for every part

- Older installed apps: new fields are optional, existing endpoints keep their shape, and new error codes
  only replace a message the old app already shows as-is.
- Figures verified at value level, not just tests: for each part, a before/after check of a test user's
  Reports totals and person balances over a scenario that exercises the change (lend, undo; borrow,
  repay; share with a chosen amount; join two ids, then undo).
- Migrations (Parts 3 if needed, 5, and 7) take the next free Flyway version after fetching main.
- Phone changes are JavaScript only; how they reach phones (store build or update) is Sid's call per
  release.
- Web and phone change together in each part.

## 9. Left to the builder

- Exact endpoint and field names, and the response shape of the new row endpoint.
- Whether the cash-settle side is a new direction or a stored side (Part 3).
- Where the alias lookup helper lives, as long as every key read goes through it (Part 5).
- Test layout, following the existing `PeopleLedgerTest`, `PeopleServiceIT` and screen tests.
