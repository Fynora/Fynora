# Plus gift letter

Approved by Sid on 2026-12-23 ("B. The letter"), from a moving mock-up.

## Why

An admin can give a customer free Plus. The customer got a push and, if the admin chose to send it, an
email, but nothing in the app marked the moment. The first design (month pills and stars) was turned down
as not premium; this one uses Fynora's own dark surface, one object and slow movement.

## What it does

The first time the customer opens the dashboard after a gift, a full-screen letter rises out of a
graphite sleeve: "For Asha. Three months of Plus, with our thanks." Under it, the end date, "Open Fynora"
and "See what's included" (the Subscription page). About two seconds, then still. With Reduce Motion on,
it is there at once.

## Rules

- Once on the web and once in the phone app for each gift. A later gift opens its own letter.
- Gifts already running when this ships are shown too. A gift that has ended is not.
- Admin gifts only. A referral reward keeps its own moment on the Referrals page.
- Never over the first-run setup, the referral-code question, the lock screen or another dialog.

## Approaches

1. **Remember "seen" on the gift, on the server, per app (chosen).** Survives a reinstall, a new phone
   and a cleared browser. Costs two columns (V386) and one endpoint.
2. On the device only. Less work, but plays again in every new browser.
3. One shared "seen". Simplest, but the customer would get it on the web or the phone, not both.

## How

- `GET /api/v1/billing/subscription` carries `giftLetter` (id, months, end, seen per app); both apps read
  that answer already, so opening the app costs no extra request.
- `POST /api/v1/billing/gift/{giftId}/seen` with `WEB` or `PHONE` keeps the first time only, and only for
  the caller's own gift.
- It is saved when the letter comes on screen, not when it is closed. A save that fails is tried again on
  the next answer. If the app is closed before any save gets through, the letter opens once more.
- `frontend/src/components/GiftLetter.tsx` and `mobile/src/components/GiftLetter.tsx`. The phone part
  reaches customers with the next store build.
