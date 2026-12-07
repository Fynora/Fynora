# A person's tag shown on their payments (ideas 5 and 4) — design

Approved by Sid on 2026-12-06 ("Approve design"). It follows the People relationship tags
(`2026-11-28-people-relationships-design.md`) and the People list (`2026-12-06-people-list-design.md`).

## Why

After a person is tagged ("Cook"), the tag is hard to see anywhere except their person page. A payment
row says "Person", and its details say "Paid to: Person". The confirm message for a service tag also
doesn't say that future payments will be filed too.

## What

1. **Server.** `TransactionDto` gains an optional `relationship`: the tag of the person on the other side.
   If the person has no tag but the old family switch is on, it is `RELATIVE`, as the person page shows it.
   - It is set on a row whose payee key is a tagged person's, under any joined spelling, while the row
     reads as a person (`counterpartyType` PERSON).
   - It is also set on a payment the user said was a tagged person's ("Whose payment is this?").
   - It comes from the same per-request lookup that gives rows the user's name for a person.
   - Admin views never carry it. Older apps ignore the field.
2. **Row** (web Ledger, phone ledger). When a row has a tag, its "Person" label reads as the tag ("Cook").
   A screen reader says "Sent to your cook" or "Received from your cook". Rows without a tag are unchanged.
3. **Details** (web Ledger edit, phone transaction sheet). "Paid to" / "Received from" read "Person · Cook".
   Change still changes only the type (Person / Business / …).
4. **Confirm message** (idea 4). The tag confirm on web and phone reads
   "File 1 payment to X, and future ones, as Household help?" ("payments" when more than one).

## Not in scope

- Tapping the tag on a row (the payment's "See X" already opens the person).
- Other screens that list payments without the person's name today (merchant pages, export, import
  preview). They don't carry `personName` either.

## Approaches considered

- **Chosen: send the tag on each row from the server.** One lookup per request, beside the names. Joins
  and chosen payments resolve the same way as the name does.
- **Rejected: the apps fetch the People list and match rows client-side.** The payee key is deliberately
  not sent to the apps, so they can't match rows. Sending it would undo that decision.
