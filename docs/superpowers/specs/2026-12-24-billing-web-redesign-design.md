# Web Billing page redesign

Approved by the owner on 2026-12-24, from a clickable mock-up covering nine customer situations.

## Why

The old page led with a picture, four number cards and six usage tiles (goals, budgets, imports and so
on). None of that is about billing. The three things a person opens the page for were lower down or
split across cards: what plan am I on, when am I charged next, and how do I change or stop it. The same
status was stated in up to four places.

It also offered things that did not work or were not true:

- "Switch to Yearly billing" always failed. The server refuses a cycle change on the same plan.
- A renewal that failed showed as a payment of ₹0, because the server stores no amount for it.
- "Features unlocked" counted only the features the plan has, so it was always 100%.

## Approaches considered

1. **Restyle the same sections.** Least work, but keeps the content the owner disliked.
2. **One sentence first, then only what can be done (chosen).** A dark band says the plan's state in a
   sentence, with the one action that matters there. Everything else is a short list below it.
3. **Separate pages for plan, payments and settings.** Too much navigation for this little content.

## Design

1. **Status band**, the dark surface the Dashboard and People already use. One sentence, one line of
   detail, and buttons only when the situation needs one. When a paid period is running, a line shows the
   last payment, today and the next date.
2. **What Plus adds**, for someone on Free: a five-row Free and Plus table, the monthly or yearly choice,
   the price including GST, and one button that states the amount.
3. **Manage your plan**, for a website subscriber: payment method, pause, cancel. Each row says what
   happens before the button is pressed.
4. **Payment history**: date, amount, status, invoice.
5. Links to the refund policy, billing help and inviting friends.

| Situation | Sentence |
| --- | --- |
| Free | You’re on Free. You’ve added 2 of 2 accounts. |
| Payment started, not finished | Your Plus payment isn’t finished. |
| Paid, not confirmed yet | Activating your Plus plan… |
| Plus | Plus renews on 3 January for ₹249. |
| Cancelled | Plus ends on 3 January. You won’t be charged again. |
| Renewal failed | Your last payment didn’t go through. |
| Paused | Plus is paused. Nothing is being charged. |
| Gift or referral reward | You have Plus free until 24 March. |
| Bought in a phone app | Plus renews on 3 January through Google Play. |

## Rules the page keeps

- Nothing offers to pay again while a payment is being confirmed.
- The account count leaves out investment holdings, as the server's limit does.
- The API sends no price per subscriber, so the page shows today's list price. When the last payment was
  higher than that (an older, dearer price), the page leaves the next amount out and states the last
  payment instead of promising a lower charge.
- A failed or retried payment shows a dash for the amount.
- A subscription bought in a phone app is read-only here.
- While Premium is hidden, a Premium holder is shown as Plus, with their real price and the option to
  move to the Plus price. With Premium visible, it can be bought and switched to as before.

## Not included

- Switching between monthly and yearly on one plan. The server does not support it, so the page explains
  the way that works: cancel, then choose yearly once the period ends.
- Any server or phone app change.
- Buying Plus while a free gift or reward of it is running. The offer returns when it ends.

## Added after review (24 December)

- **A failed attempt does not end the payment.** Razorpay's window stays open and lets the customer try again, so the page waits for success or for the window to close.
- **Changing the card** needs Razorpay's `subscription_card_change` option; its default refuses the change. The server stores the new card only with the next successful charge, and the page says so.
- **The page catches up by itself** after an unfinished payment, a slow payment row, a late renewal, a new card on a failed renewal, or a plan that has ended.
- **A plan that has ended** but is not yet on Free gets a 404 from `GET /billing/subscription`. The page says the plan has ended instead of "couldn't load".
- **No amount or period is shown** when it cannot be supported: payments not loaded, payment refunded, or a payment from before a pause.

## Tried against Razorpay's test mode (24 December)

Bought Plus monthly with a first attempt that failed and a second that worked, changed the card, paused, resumed, cancelled, kept the plan, opened the invoice and sent a cancellation to Razorpay. Razorpay's own records were read back for the purchase, the card change, the pause and the resume. Webhooks were signed and sent by hand, from Razorpay's real records, because Razorpay cannot reach a local machine.

- Changing the card costs a small payment that Razorpay refunds within seconds (₹5 in test mode). The page says so, without the amount.
- **Update card** is not offered on a plan that is ending, because no more payments are taken.

## The phone app (25 December 2026)

The Subscription screen now follows this design: the same sentences, order and payment list. It replaces
the separate Paywall and My Subscription screens and the usage tiles. What differs, and why:

- It sells monthly only, through the phone's own store, and only to someone with no billing elsewhere.
- While iPhone purchases are switched off, a Free user there sees no price, no button and no mention of
  the website.
- Changing plan, card, cancelling and undoing a cancellation stay on the website. Pause and resume work
  on the phone. On an iPhone "Manage on web" comes before them.
- A store plan opens that store's own settings, and only on a phone that has that store.
- A payment the store or the server has not confirmed hides the buy button, and the screen checks again
  every 30 seconds until the plan is on.

`mobile/src/lib/billingStatus.test.ts` fails if the phone's prices or its "What Plus adds" rows stop
matching the web's.
