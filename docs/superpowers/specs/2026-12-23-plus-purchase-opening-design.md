# After paying for Plus: the opening

Approved by Sid on 2026-12-23 ("A. The opening"), from a moving mock-up.

## Why

After paying on the web, the customer saw one grey line, "Activating your Plus plan…", for as long as the
server took to hear from the payment provider, and then nothing. The gift letter is quiet and dark; Sid
asked for the same kind of moment here in a different style.

## What it does

A dark screen with one line of light while the payment is confirmed. When the server says Plus is on, the
dark parts along the line and shows a very large "Plus" on ivory, the customer's first name, the renewal
date, and two buttons. With Reduce Motion on, nothing moves.

## Rules

- It opens only on the server's own answer, never on the payment window closing.
- New purchases of Plus, including an unfinished payment that is completed later. Not renewals, not a
  change between monthly and yearly, not a payment method change.
- After 30 seconds without an answer it closes, and the page says Plus is still being turned on and not to
  pay again.
- Escape, or back on Android, closes it at any time. Closed while waiting, it does not come back.
- Nothing is stored: reloading the page while it waits ends it.

## Approaches

1. **The opening (chosen).** Bright and typographic, the opposite of the letter.
2. The list: what Plus includes, lit line by line. More informative, less of a moment.

## Also fixed

A check that failed while waiting (a dropped connection) could leave the web page on "Activating…" for
good, and on the phone was shown as a failed purchase to someone who had paid. Both now try again until
the 30 seconds are up.

## Where

`frontend/src/components/PlusOpening.tsx` (from `Billing.tsx`) and `mobile/src/components/PlusOpening.tsx`
(from `SubscriptionScreen.tsx`). The phone part needs the next store build, and buying is off on iPhone by
default (`lib/iosPurchases.ts`).
