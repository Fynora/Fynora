# Sealed pass, phone screens: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build the phone screens of the approved sealed pass design, shown only while the `SEALED_PASS` switch is on.

**Architecture:** `mobile/src/sealed-pass/` holds the wording, the pass drawing, the provider and the parts, mirroring
`frontend/src/sealed-pass/`. A provider inside `AuthProvider` keeps a carried code in secure storage and claims it once the
phone number is verified. One link hook opens `Pass` in whichever navigator is on screen.

**Tech Stack:** Expo 58, React Navigation 7, TanStack Query, Reanimated, react-native-svg, Jest. No new package.

**Spec:** `docs/superpowers/specs/2026-12-24-sealed-pass-referral-design.md`

## Global Constraints

- With the switch off, Refer and earn, the invite card and Import look and work as today.
- The friend's name stays on the phone: never sent, never stored.
- A pass code never goes to Sentry or Expo Observe.
- No confetti, no badges. The envelope opens once, in under a second, and at once with Reduce Motion.
- Same wording as the web. Days and limits come from the server.
- The bottom tab bar and `navigation/taxonomy.ts` do not change.

## Review Focus

- WhatsApp not installed: the person still gets their link, and no second pass is spent.
- A link tapped while signed out, half way through sign-up, during setup, and while signed in.
- The app closed or offline between opening the pass and joining.
- A slow or failed answer must never hide the import result and its warnings.
- A push arriving while the answer is on screen must not cover it.

## Decisions

- Pushes: `SEALED_PASS_USED` opens Refer and earn; `SEALED_PASS_PLUS_STARTED` opens Subscription, which says until when.
  Both show as a banner, not a blocking alert, while the app is open.
- A refused pass is told with `AppAlert`, which stays hidden behind the lock screen and waits its turn.
- `/pass` is claimed in the app and in the hosted iPhone file together (`appLinks.seam.test.ts` requires it). An iPhone still
  on an older build would open the app and ignore the link, so the switch stays off until the new build is in the stores.

## Tasks

1. **Shared pieces.** `sealed-pass/passCopy.ts`, `passApi` and types in `api/endpoints.ts`, `sealed-pass/PassCard.tsx`,
   code hidden in `lib/monitoring.ts`. Tests: message, link, code reading, dates, both card states, redaction.
2. **Refer and earn.** Move the shared cards to `components/referralParts.tsx`; `sealed-pass/SealedPassScreen.tsx`;
   `ReferralsScreen` picks by switch. Tests: as the web's, plus WhatsApp missing and share sheet closed.
3. **The pass page.** `screens/PassScreen.tsx`, `navigation/usePassDeepLink.ts`, `/pass` in `appLinks.config.js` and the hosted
   file, param keys in `lib/observe.ts`. Tests: closed, open, not ready, unavailable, connection lost, every link timing.
4. **Carry and import.** `sealed-pass/PassProvider.tsx`, `sealed-pass/PassImport.tsx`, Import screen. Tests: claims once,
   survives restart and lost connection, cleared on refusal and sign-out.
5. **The answer.** `sealed-pass/PassAnswerView.tsx`, `screens/PassAnswerScreen.tsx`, invite card, pushes, refresh list.
   Tests: each question, not certain, removed, Plus until, summary still reachable, failure shows summary.
6. **Check.** All phone tests, lint, types, then the whole flow in a simulator against a real local server.
