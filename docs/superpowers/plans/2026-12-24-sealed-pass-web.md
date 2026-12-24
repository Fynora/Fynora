# Sealed pass, web screens: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build every web screen of the approved sealed pass design, shown only while the `SEALED_PASS` switch is on.

**Architecture:** One `sealed-pass` folder holds the copy, the API types, the pass drawing and the screens. A small provider
near the top of the app keeps the code a friend arrived with and claims it once their phone is verified. `/pass` is a
ready-made page of its own, so a chat preview never needs JavaScript.

**Tech Stack:** React, React Router, TanStack Query, Tailwind, Vitest, the existing prerender scripts.

**Spec:** `docs/superpowers/specs/2026-12-24-sealed-pass-referral-design.md`

## Global Constraints

- With the switch off, Refer and earn, the invite card and Import look and work as today.
- The friend's name stays in the page: never sent, never stored.
- A pass code never goes to error reports, analytics or another site.
- No confetti, no badges. The envelope opens once, in under a second, and at once with Reduce Motion.
- Wording comes from the spec. No arrows, no invented numbers: days and limits come from the server.

## Review Focus

- A link shared once must be reusable: tapping Copy after WhatsApp must not spend a second pass.
- A browser that blocks a new window or the clipboard must still give the person their link.
- Someone already signed in who opens a pass; someone whose pass is refused: both must be told why.
- A reload, or a lost connection, between opening the pass and joining must not lose it.
- A failed answer must never hide the import summary and its warnings.

## Tasks

1. **Shared pieces.** `src/sealed-pass/passCopy.ts` (questions, message, WhatsApp link, dates), `passApi` in
   `src/api/endpoints.ts`, `PassCard.tsx` (open and closed). Tests: message with and without a name, link shape, both states.
2. **Refer and earn.** `SealedPassScreen.tsx`, `EarlierReferrals.tsx`; `pages/Referrals.tsx` picks by switch.
   Tests: one pass for both buttons, blocked window, blocked clipboard, each blocked reason, yearly limit, paying sender,
   earlier referrals shown only when there are any, old screen when off.
3. **The pass page.** `pages/Pass.tsx`, `/pass` in the prerender with its own picture, noindex, no address tags and no app
   banner. Tests: closed, open, not ready, unavailable, connection lost, built-in browser note, preview tags.
4. **Carry and import.** `PassProvider.tsx` claims after phone verification; the notice when refused; the sealed card and
   "Have a pass from a friend?" on Import; Cookie Policy line. Tests: claims once, survives reload and lost connection,
   cleared on refusal and sign-out.
5. **The answer.** `PassAnswer.tsx`, shown after saving and at `/app/pass`. The invite card asks for a pass.
   Tests: each question, not certain, no spending, removed, Plus until, summary still reachable, failure shows summary.
6. **Check.** Full web tests, lint, types, build, then the whole flow in a browser against a real local server.
