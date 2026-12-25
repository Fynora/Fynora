# Insights Web Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The website's Insights page becomes the approved one: a headline with its reason, what moved it, things worth a second look, small payments, money that came back, ready questions and what is still to go out.

**Architecture:** The page draws `GET /insights/page` and `GET /insights/look-at?also=PAGE_V2,...` with React Query and works out no figure except "Still to go out". Each section is its own component under `frontend/src/components/insights/`. Two small additions to the server's answers fill gaps found while planning (decisions 1 and 2).

**Tech Stack:** React, TypeScript, React Query, Tailwind, Vitest; Java 21 and Spring for the two additions.

**Spec:** `docs/superpowers/specs/2026-12-24-insights-redesign-design.md`, sections 4 to 12, 14 and 16. Approved mock-ups: website, several months and first month.

## Global Constraints

- The server's sentences are shown as sent. The page adds no advice and never says "charged twice" or "duplicate".
- Expenses are red and income is green, always with a sign or words beside the colour.
- A section with nothing to say is not drawn. A failed section never hides another.
- Buttons and links are at least 44 pixels high. Both themes, 320 pixels wide and up, reduced motion.
- Names and amounts in tests are made up.

## Decisions

1. **`payments` on the three new findings.** The mock-up's "See payments" opens the rows on the page, and the server sent none. `LookAtRowDto` gains `payments`, left out of the JSON when empty, so installed apps see no change. For a bank charge the rows add up to the total in the title.
2. **`missingStatements` on the page.** Section 4 row 2 asks for the missing statement period, and the server sent only the dates covered. One sentence: "A statement is missing for 10 to 19 November."
3. **The month is in the address** (`?month=2026-10`), replaced and not added to history, so Back from Transactions returns to the same month.
4. **Glass look.** The mock-ups use the dashboard's surface, so `/app/insights` gets the dashboard's glass page, `GlassPanel` and `.flow-hero`. No new colours.
5. **Done is saved at once** and undone with a request. The 5-second wait goes away: the server has a real undo now. The "Done: ... Undo" line stays where the row was until the page is left, also after the list is read again.
6. **Done and undo for one row run one after the other**, so a quick Undo can never reach the server before the Done it undoes.
7. **Answers that settle a question** ("Lent to ...", "Every month") remove the row with no undo, as today.
8. **Check later is offered on every row.** Saved rows go last and count neither in "N left" nor in the menu dot.
9. **The confidence card opens from the dates line** only when its month is the page's month. Otherwise the line is plain text.
10. **Not drawn as in the mock-up:** the number of accounts in the dates line and the paid and refunded pair of amounts, because the server sends sentences and not those figures; and "See all 27 payments", because small payments never name a person (section 15.2). The headline links to Reports instead.
11. **"Still to go out"** shows five rows: dates still ahead first, then dates already past, greyed and marked "may already be paid". "See all" opens the regular payments inside the same card.
12. **The AI month story leaves the website**, with its component and its three client calls. The server's endpoints stay. Privacy and the home page FAQ say where AI text appears, so both are corrected.
13. **Opened** is counted after the same 1.5 seconds as the existing view count.

## Review Focus

- Undo tapped before the save has finished: the row must end as not done, here and on the server.
- The list is read again (another tab, an answer) while a Done line is showing: the line stays and the row never appears twice.
- All steps falling, or mixed: bars stay inside the track and the last total matches the headline.
- A month with only refunds, or no spending at all: no broken sentence, no link to an empty report.
- Names of 60 characters and seven-figure amounts at 320 pixels: the amount is never cut.

---

### Task 1: The two server additions

**Files:** `backend/src/main/java/com/finora/dto/LookAtRowDto.java`, `dto/InsightsPageDto.java`, `service/InsightFindings.java`, `service/InsightsPageMath.java`, `service/InsightsPageService.java`; tests `InsightFindingsTest`, `InsightsPageMathTest`, `LookAtServiceTest`, `InsightsPageIT`; then `openapi.json` and the three generated types.

**Produces:** `LookAtRowDto.payments: List<InsightsPaymentRow>`; `InsightsPageDto.missingStatements: String` (nullable).

- [ ] Tests: equal payments carry both rows; a price rise carries its last three, newest first; a charge with GST and a part given back carries rows whose sum equals `total`; an old request's JSON has no `payments`; gaps are cut to the month, overlapping ones joined, none gives null.
- [ ] Implement, run the unit tests and the Insights ITs, regenerate the spec and types, commit.

### Task 2: Client shapes and the row rules

**Files:** `frontend/src/api/endpoints.ts`, `lib/insightsFeed.ts`, `components/Sidebar.tsx`, their tests.

**Produces:** `insightsApi.page(month?)`, `insightsApi.undoAcknowledge(kind, itemKey)`, `insightsApi.saveRow(kind, itemKey)`, `insightsApi.unsaveRow(kind, itemKey)`; types `InsightsPage`, `InsightsStep`, `InsightsPayment`; `LookAtRow` with `key` and `saved` on every kind and a `finding` kind; `pageKey(month)`, `lookAtKey(month)`, `rowRef(row)`.

- [ ] Tests: `also` string; the three findings are kept and a broken one is dropped; saved rows and done rows raise no menu dot.
- [ ] Implement, commit.

### Task 3: Headline card

**Files:** create `components/insights/HeadlineCard.tsx`, `StepBars.tsx`, `PaymentDots.tsx`, `lib/insightsPage.ts` with tests; `index.css`.

**Produces:** `stairs(steps, everythingElse)` returning `{left, width}` in percent; `signed(n)`; `monthsList(months, pageMonth)`; `coveredLine(from, through)`.

- [ ] Tests: `stairs` for all rises, all falls, mixed, and a single step, always inside 0 to 100; each state's text; opening a category shows reason, payees and payments; dots stop at 20 and are hidden from screen readers.
- [ ] Implement, commit.

### Task 4: Worth a look

**Files:** create `components/insights/WorthALook.tsx` with test; delete `LookAtCard.tsx` and its test after moving its row behaviour.

- [ ] Tests: done, undo, failed done, failed undo, undo before the save returns, Done line survives a new read, check later and Open, five rows and "Show all", counts, people, bill and split rows as today.
- [ ] Implement, commit.

### Task 5: The other sections and the page

**Files:** create `components/insights/StillToGoOut.tsx`, `MonthSections.tsx` (ask, money back, small payments, what stood out); rewrite `pages/Insights.tsx` and its test; `App.tsx`; `dashboard/MonthPicker.tsx`; `people/UploadNewsCard.tsx`, `people/WithPeopleCard.tsx`; remove `RegularPaymentsCards.tsx` and `AiText.tsx`.

- [ ] Tests: order of sections, each state, page failure with retry while findings stay, month picker and address, hash link from the dashboard, view and checklist timers, usage events.
- [ ] Implement, commit.

### Task 6: Words elsewhere

**Files:** `pages/Privacy.tsx`, `pages/landing/landing-config.ts`, `pages/helpArticles.ts`, their tests.

- [ ] Privacy names the Insights dates recorded; AI wording says "in the app". Commit.

### Task 7: Check and open the pull request

- [ ] Browser: both themes; 1360, 768, 375 and 320 wide; every state against a local server with made-up data.
- [ ] `npm run lint`, `npx tsc -b`, `npm test`, `npm run build`, `npm run dupes`, backend tests for what changed.
- [ ] Open the pull request and stop.
