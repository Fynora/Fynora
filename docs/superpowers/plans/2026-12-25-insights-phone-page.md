# Insights Phone Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The phone's Insights tab becomes the approved page the website already has.

**Architecture:** The screen draws `GET /insights/page` and `GET /insights/look-at?also=PAGE_V2,...` with React Query. It works out no figure except "Still to go out". Each section is its own component under `mobile/src/components/insights/`. The server does not change.

**Tech Stack:** Expo SDK 58, React Native, TypeScript, React Query, Jest and React Native Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-24-insights-redesign-design.md`, sections 4 to 12 and 14. The website's version is the reference for behaviour: `frontend/src/pages/Insights.tsx`.

## Global Constraints

- The server's sentences are shown as sent. No advice, no "charged twice", no "duplicate".
- Expenses are red and income is green, always with a sign or words beside the colour.
- A section with nothing to say is not drawn. A failed section never hides another.
- Touch targets are at least 44 points. Both themes, 320 points wide and up, large text, reduced motion.
- The screen stays blocked for screenshots. The bottom bar does not change.
- Names and amounts in tests are made up.

## Decisions

1. **Headline card uses `HeroPanel`**, near-black in both themes, like the dashboard and billing cards today. The design names `heroTones` (cream in dark theme), which was the dashboard's card before the money flow redesign; only the old dashboard still uses it.
2. **A visit ends when the tab is left.** The tab stays mounted, so "Done, Undo" lines and the once-a-visit usage counts are cleared on leaving, not on unmount.
3. **The phone no longer builds "To look at" itself.** That was for servers without the endpoint. The dot on the tab counts the same server rows as the page, without saved ones, and shows nothing when they cannot be read.
4. **Shares expected in move to With people**, as on the website: "Still to go out" is only money going out.
5. **The AI story and the "Why?" sheet leave the app**, with their component and client calls. The server keeps the endpoints for installed apps.
6. **Import's Done step** reads the same rows, so it asks for the same kinds. It gains a line for the new findings and leaves out rows saved for later.
7. **Two questions the old page asked at the top are gone** ("What needs a look?"): the sections are in that order now. "Where did my money go?" is the headline's Reports link.
8. **Picking the newest month is the same as picking none**, so the tab's dot and the page share one list.

## Review Focus

- Undo tapped before the save has finished: the row ends as not done, here and on the server.
- Leaving the tab with a save in flight: it still reaches the server, and a failure puts the row back.
- Names of 60 characters and seven-figure amounts at 320 points and at the largest text: the amount is never cut.
- All steps falling, or mixed: bars stay inside the track.
- A month sent by Import's Done step, then leaving: back to the newest month.

### Task 1: Data, rules and row actions

**Files:** `api/endpoints.ts`, `lib/insightsPage.ts`, `lib/insightsFeed.ts`, `lib/useInsightsLookAtCount.ts`, `lib/importDone.ts`, `components/insights/useWorthALook.ts`, `components/insights/useInsightsEvents.ts`, and their tests.

- [ ] Port the types, the four client calls and the row rules. Shapes are checked against the generated API types.
- [ ] Port the row actions with every test the website has: undo order, stale answers, every month's list, a failed save.

### Task 2: Sections and screen

**Files:** `components/insights/HeadlineCard.tsx`, `StepBars.tsx`, `PaymentDots.tsx`, `MonthSections.tsx`, `WorthALook.tsx`, `StillToGoOut.tsx`, `WithPeopleSection.tsx`, `ConfidenceSection.tsx`, `UploadNewsCard.tsx`, `screens/InsightsScreen.tsx`, and their tests. Remove `AiText`, `LookAtSection`, `InsightsQuestions`, `ComingUpSection`, `PaidRegularlySection`.

- [ ] Each section with tests, then the screen in the design's order.

### Task 3: Check on simulators

- [ ] Made-up data on a local server: several months, first month, unfinished month, no data. Light and dark, small and large phone, largest text, reduced motion.
- [ ] Full suite, lint, types, and a bundle for both platforms.
