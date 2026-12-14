# People Part 16 PR 4: Settle from the Trip Page -- Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From each person on a trip page, the user can settle up with the tools the person page already
has: Ask (UPI QR card), Share summary (only this trip's open bills, then the totals), Paid in cash, and Let
it go. Each acts on that person's whole balance.

**Architecture:** The server adds two fields to each open item, the bill it comes from: `txnId` for the user's
own payment and `otherBillId` for a bill a friend paid. That way the apps can pick out this trip's lines. The
apps then get a settle panel, opened from a trip person row. It reads the person's live balance with the
person page's own query (`['people','person',key]`) and reuses the person page's Ask flow, summary preview
and `peopleApi.settle`. The settle endpoint and the ledger do not change.

**Tech Stack:** Spring Boot (backend), React + TanStack Query + Vitest (web), Expo / React Native + Jest (phone).

**Spec:** `docs/superpowers/specs/2026-12-13-people-part16-trips-design.md` (§3 goals, §7 "Settle", §8, §9 item 4).
PRs 1 (#2833), 2 (#2835), 3a (#2847) and 3b (#2848) are merged.

## Global Constraints

- One person, one balance (spec §8). The trip page settles the same balance as the person page, never a trip slice (Sid, 2026-12-14).
- Opening a UPI link never marks anything paid (spec §7). Only "Paid in cash" and "Let it go" call `POST /people/settle`.
- "Let it go" is offered only when the person owes the user (11-27 design D2).
- Fynora sends nothing. The user shares the summary or card themselves (Part 10).
- No migration, no new error code, no change to `PeopleLedger`, `PeopleService.settle` or any figure.
- Older phone apps (last store build 1.2.4) must keep working: the new open-item fields are additive and optional.
- Commit messages carry no AI-attribution trailer (repo CLAUDE.md). Scopes: `backend`, `shared`. Tests use invented names and amounts only.
- Node 22 for every web and phone command (`npx -y node@22 ...`).

## Rulings made while planning (Sid can overturn any)

- **S1 (Sid, 2026-12-14). Whole balance.** Ask, Paid in cash and Let it go on the trip page act on the person's whole balance, as on their page. The ledger settles oldest first, so a trip-only settlement would need pinning cash to bills.
- **R5. Trip summary.** Lists the trip's open items only (those whose `txnId` is one of the trip's bills or whose `otherBillId` is one of its friend-paid bills). It ends with "₹X for the trip, ₹Y in all." when the two differ. With no trip item open (everything paid oldest first, or the balance now runs the other way), it falls back to the person page's own summary. Cost if wrong: a summary that leaves out a non-trip debt the friend then disputes. The total line names it.
- **R6. When the Settle button shows.** On a trip person row whose trip side is open (`owedToYou > 0 || youOwe > 0`), family included, as on the person page. The panel then reads the live balance. With the whole balance at 0 it says "All settled" and offers nothing. Cost if wrong: a button that opens onto "All settled".
- **R7. Let it go is in the panel.** Spec §3 lists it among the settle tools and §7 says "as on the person page". Cost if wrong: one extra button.
- **R8. Paid in cash says how much it settles** whenever the whole balance differs from the trip's net (`owedToYou − youOwe`): "Settles everything with Priya: ₹2,500." Cost if wrong: an extra line of text.
- **R9. Hardening already shipped.** Refund netting, transfer/delete drop-out, export/purge, family marking and the older-app BORROWED line were built and tested in PRs 1 and 3a (`EventSummaryIT.refundIsNetted`, `refundAfterAFriendPaidShowsWhatYouOwe`, `deletedOrTransferBillDropsOut`, `familyIsMarked`, `friendPartReachesOldAppsAsBorrowed`, `EventDataIT`, `EventOtherBillDataIT`). Task 6 re-runs them, and checks the one new field against app 1.2.4.

## Review Focus

1. **The balance runs the other way from the trip.** Rahul owes ₹3,000 on the trip and the user owes him ₹2,000 there, so the whole balance is "owes you ₹1,000". The panel shows both lines, and Paid in cash settles ₹1,000. Test: `TripSettle` "cancel-out shows the whole balance" (Tasks 3 and 5).
2. **Trip items already part-paid oldest first.** Priya owes ₹500 from November and ₹2,000 on the trip, and paid ₹2,000, which the ledger applies oldest first. The trip summary reads "₹500 left of ₹2,000 …". Test: `tripSummaryText` "part-paid trip item reads as what is left" (Tasks 2 and 4).
3. **Double tap on Paid in cash.** Exactly one settle call. Test: `TripSettle` "settles once on a double tap" (Tasks 3 and 5).
4. **Person read fails.** The panel shows "Couldn't load this." with Try again, and no settle button. Test: `TripSettle` "read failure offers retry, no buttons" (Tasks 3 and 5).
5. **After a settle, the trip and money figures refresh.** `['people']` is invalidated (trip, person and list) along with the money figures, because a cash settle can turn a friend-paid part into spending (D5). Test: `TripSettle` "cash refreshes people and money figures" (Tasks 3 and 5).

## Commands

- Server ITs: `cd backend && ./mvnw -q verify -Dit.test='<Class>' -Dtest=NoSuchTest -Dsurefire.failIfNoSpecifiedTests=false`. Results are in `target/failsafe-reports/failsafe-summary.xml`. PR CI skips server ITs on this public repo, so run them locally.
- OpenAPI + types: `cd backend && scripts/generate-openapi-spec.sh`, then `npm run generate:types` in `frontend/` and in `mobile/`.
- Web: `cd frontend && npx -y node@22 node_modules/.bin/vitest run <file>`; `npx -y node@22 node_modules/.bin/tsc -b`; eslint on the changed files.
- Phone: `cd mobile && NODE_OPTIONS=--experimental-vm-modules npx -y node@22 node_modules/.bin/jest <file>`; `npx -y node@22 $(which npm) run -s typecheck`; eslint on the changed files.

---

### Task 1: Open items name their bill (server)

**Files:**
- Modify: `backend/src/main/java/com/finora/people/PeopleDtos.java` (`OpenItemDto`)
- Modify: `backend/src/main/java/com/finora/people/PeopleService.java` (`openItems(...)`)
- Test: `backend/src/test/java/com/finora/people/EventSummaryIT.java`
- Regenerate: `backend/openapi/openapi.json`, `frontend/src/api/generated-types.ts`, `mobile/src/api/generated-types.ts`
- Modify: `frontend/src/api/endpoints.ts`, `mobile/src/api/endpoints.ts` (`interface OpenItem`)

**Interfaces:**
- Produces: `OpenItemDto(LocalDate date, BigDecimal left, BigDecimal original, String kind, String note, LocalDate dueDate, UUID txnId, UUID otherBillId)`, with the existing 5- and 6-argument constructors kept. In the apps: `OpenItem.txnId?: string | null` and `OpenItem.otherBillId?: string | null` ("An older server leaves it out").

- [ ] **Step 1: Write the failing test** `openItemsNameTheirBill` in `EventSummaryIT`:
  ```java
  Transaction hotel = shopBill(6000, 3);
  splitEqually(hotel, PRIYA);                       // Priya's part: 3000, a split part on hotel
  UUID dinner = friendBill(RAHUL, 4000, 2000, 5);   // the user owes Rahul 2000
  assertThat(people.person(userId, PRIYA).openItems()).singleElement().satisfies(o -> {
      assertThat(o.txnId()).isEqualTo(hotel.getId());
      assertThat(o.otherBillId()).isNull();
  });
  assertThat(people.person(userId, RAHUL).openItems()).singleElement().satisfies(o -> {
      assertThat(o.txnId()).isNull();
      assertThat(o.otherBillId()).isEqualTo(dinner);
  });
  ```
- [ ] **Step 2: Run it.** Expected: compile failure, because `txnId()` and `otherBillId()` are not defined on `OpenItemDto`.
- [ ] **Step 3: Add the two fields** at the end of `OpenItemDto`, and pass `i.txnId()` / `i.otherBillId()` from `PeopleLedger.OpenItem` in `PeopleService.openItems`.
- [ ] **Step 4: Run** `EventSummaryIT,FriendBillIT,People*IT,LoanDueDateIT`. Expected: all pass, 0 failures.
- [ ] **Step 5: Regenerate** openapi.json and both `generated-types.ts`, then add the two optional fields to both `OpenItem` interfaces. Run web `tsc -b` and the phone typecheck. Expected: exit 0. The `FieldsOf<OpenItem, …>` drift check compiles.
- [ ] **Step 6: Commit** `feat(backend): an open item names the bill it comes from`.

### Task 2: Web trip summary text, and a shared summary preview

**Files:**
- Modify: `frontend/src/lib/personSummary.ts`
- Test: `frontend/src/lib/personSummary.test.ts`
- Create: `frontend/src/components/people/SummaryPreview.tsx` (moved out of `pages/Person.tsx` unchanged)
- Modify: `frontend/src/pages/Person.tsx` (imports the moved component)

**Interfaces:**
- Produces: `export interface TripScope { name: string; billIds: ReadonlySet<string>; otherBillIds: ReadonlySet<string> }`.
- Produces: `export function tripSummaryText(p: Pick<PersonDetail,'label'|'bankLabel'|'owedToUser'|'openItems'>, trip: TripScope, payUrl: string | null): string | null`.
- Produces: `export function tripItems(p: Pick<PersonDetail,'openItems'>, trip: TripScope): OpenItem[]`.
- Produces: `export function SummaryPreview(props: { to: string; text: string; hasNotes: boolean; onClose: () => void; onShare: () => Promise<void> })`, the same props as today.
- Wording: owed to the user: `Hi <name>, here's what's open between us from <trip name>: <lines>.<tail>` plus `\nPay here: <url>` when there is a link. The user owes: `Hi <name>, here's what I owe you from <trip name>: <lines>.<tail>`, never with a link. `<lines>` use the existing private `line()`. `<tail>`: when the trip items' `left` sum equals `|owedToUser|`, use today's rule (`" ₹X in all."` only with more than one item); otherwise `" ₹T for the trip, ₹X in all."`. With no trip item open, return `summaryText(p, payUrl)` (R5).

- [ ] **Step 1: Write failing tests** in `personSummary.test.ts`, `describe('tripSummaryText (Part 16)')`. The trip is `{ name: 'Sample Goa trip', billIds: new Set(['t-hotel']), otherBillIds: new Set(['ob-cab']) }` and the label is `'Priya Sample'` with `bankLabel: null`:
  - "lists only the trip's lines, then both totals": `owedToUser: 2500`; items `{date:'2026-11-20',left:500,original:500,kind:'LENT',note:'Sample lunch',txnId:'t-nov'}` and `{date:'2026-12-05',left:2000,original:2000,kind:'LENT',note:'Sample hotel',txnId:'t-hotel'}`; payUrl `'upi://pay?pa=x'`. Expect exactly `"Hi Priya, here's what's open between us from Sample Goa trip: ₹2,000 Sample hotel on 5 Dec. ₹2,000 for the trip, ₹2,500 in all.\nPay here: upi://pay?pa=x"`.
  - "part-paid trip item reads as what is left": a single hotel item `left: 500, original: 2000`, `owedToUser: 500`. Expect `"Hi Priya, here's what's open between us from Sample Goa trip: ₹500 left of ₹2,000 Sample hotel on 5 Dec."`.
  - "what the user owes, from a friend's bill, no link": `owedToUser: -300`; item `{date:'2026-12-06',left:300,original:300,kind:'BORROWED',note:'Sample cab',otherBillId:'ob-cab',txnId:null}`; payUrl `'upi://pay?pa=x'`. Expect `"Hi Priya, here's what I owe you from Sample Goa trip: ₹300 Sample cab on 6 Dec."`.
  - "no trip item open falls back to the person summary": only the November item. Expect the result to equal `summaryText(p, null)`.
  - "settled says nothing": `owedToUser: 0` gives `null`.
- [ ] **Step 2: Run** `vitest run src/lib/personSummary.test.ts`. Expected: FAIL, because `tripSummaryText` is not exported.
- [ ] **Step 3: Implement** `tripItems` and `tripSummaryText` in `personSummary.ts`, and move `SummaryPreview` into its own file.
- [ ] **Step 4: Run** `personSummary.test.ts` and `src/pages/Person.test.tsx`. Expected: all pass, Person tests unchanged.
- [ ] **Step 5: Commit** `feat(shared): a trip's own summary text on web`.

### Task 3: Web settle panel on the trip page

**Files:**
- Create: `frontend/src/components/people/TripSettle.tsx`
- Test: `frontend/src/components/people/TripSettle.test.tsx`
- Modify: `frontend/src/pages/Event.tsx` (People rows)
- Test: `frontend/src/pages/Event.test.tsx`

**Interfaces:**
- Consumes: `tripSummaryText`, `TripScope`, `SummaryPreview` (Task 2); `useAskForMoney`, `handOver` (`components/people/AskForMoney.tsx`); `upiPayUrl`, `UPI_PAYMENT_LIMIT_PAISE` (`lib/upiPay.ts`); `peopleApi.person`, `peopleApi.settle`, `peopleApi.preferences`; `useInvalidateMoneyFigures`, as `Person.tsx`'s `refreshFigures` uses it.
- Produces: `export function TripSettle({ person, trip, onClose }: { person: EventPerson; trip: TripScope; onClose: () => void })`, a dialog using `useDialogA11y`.
- Panel content, top to bottom:
  - Title `Settle with <name>`.
  - Trip line: `On this trip: owes you ₹A` / `On this trip: you owe ₹B` / `On this trip: owes you ₹A, you owe ₹B`.
  - Whole line, from `useQuery(['people','person',key])`: `Owes you ₹X in all` / `You owe ₹X in all` / `All settled`.
  - Buttons, as on `Person.tsx`: `Ask` (owed > 0, amount = whole balance); `Share summary` (when `tripSummaryText` is not null, pay link built exactly as in `Person.tsx` `openSummary`); `Paid in cash` / `Paid them in cash`; `Let it go` (owed > 0).
  - Under the cash button, when `owedToUser !== owedToYou − youOwe`: `Settles everything with <name>: ₹X.` (R8).
  - Success notice `Settled in cash.` / `Let go.`. Failure: `serverMessage(err, "Couldn't save that. Try again.")`.
  - While loading: `Loading…`. Read failure: `Couldn't load this.` and a `Try again` button, with no settle buttons.
- Event page: each People row keeps its link to the person page and gets a `Settle` button beside it (outside the `<Link>`) when `owedToYou > 0 || youOwe > 0`. The trip scope is built from `e.bills` (`txnId`) and `e.otherBills` (`id`).

- [ ] **Step 1: Write failing tests** in `TripSettle.test.tsx` (mock `peopleApi`):
  - "shows the trip line and the whole balance": person `owedToYou: 2000, youOwe: 0`; detail `owedToUser: 2500`. Expect `On this trip: owes you ₹2,000`, `Owes you ₹2,500 in all`, and `Settles everything with Sample Priya: ₹2,500.`.
  - "cancel-out shows the whole balance": `owedToYou: 3000, youOwe: 2000`; detail `owedToUser: 1000`. Expect `On this trip: owes you ₹3,000, you owe ₹2,000` and `Owes you ₹1,000 in all`. Clicking `Paid in cash` calls `settle('k','CASH')` once.
  - "user owes: no Ask, no Let it go": detail `owedToUser: -300`. Expect `Paid them in cash` present, and no `Ask` or `Let it go`.
  - "all settled offers nothing": detail `owedToUser: 0` shows `All settled` and no buttons.
  - "settles once on a double tap": two rapid clicks on `Paid in cash` produce one `settle` call.
  - "read failure offers retry, no buttons": `person` rejects. `Couldn't load this.` and `Try again` show, with no `Paid in cash`. Try again calls `person` a second time.
  - "cash refreshes people and money figures": after the click, the `['people']` queries and every `MONEY_FIGURE_KEYS` key are invalidated.
  - "Ask never settles": clicking `Ask` (with a saved UPI id) opens the card and makes no `settle` call.
- [ ] **Step 2: Run** `vitest run src/components/people/TripSettle.test.tsx`. Expected: FAIL, because the module is not found.
- [ ] **Step 3: Implement** `TripSettle.tsx`, guarding writes with an in-flight ref as `Person.tsx` `save` does.
- [ ] **Step 4: Add to `Event.test.tsx`:** "a person with something open has Settle", and "a settled person has none (`owedToYou: 0, youOwe: 0`)". Clicking Settle opens the `Settle with Sample Priya` dialog; the person link still points to `personPath(key)`. Run it and watch it fail, then wire `Event.tsx`.
- [ ] **Step 5: Run** both test files, `Person.test.tsx`, `tsc -b` and eslint on the changed files. Expected: all pass, exit 0.
- [ ] **Step 6: Commit** `feat(shared): settle with a person from the web trip page`.

### Task 4: Phone trip summary text, and a shared summary preview

**Files:**
- Modify: `mobile/src/lib/personSummary.ts`
- Test: `mobile/src/lib/personSummary.test.ts`
- Create: `mobile/src/components/people/SummaryPreview.tsx` (moved out of `screens/PersonScreen.tsx` unchanged, with its styles)
- Modify: `mobile/src/screens/PersonScreen.tsx`

**Interfaces:**
- Produces: the same `TripScope`, `tripItems` and `tripSummaryText` signatures and wording as Task 2.
- Produces: `export function SummaryPreview({ to, text, hasNotes, onClose })`, the same props as today's.

- [ ] **Step 1: Write the same five failing tests** as Task 2 Step 1, with the same expected strings.
- [ ] **Step 2: Run** `jest src/lib/personSummary.test.ts`. Expected: FAIL, because `tripSummaryText` is not exported.
- [ ] **Step 3: Implement**, and move `SummaryPreview`.
- [ ] **Step 4: Run** `personSummary.test.ts` and `src/screens/PersonScreen.test.tsx`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(shared): a trip's own summary text on the phone`.

### Task 5: Phone settle sheet on the trip screen

**Files:**
- Create: `mobile/src/components/people/TripSettleSheet.tsx`
- Test: `mobile/src/components/people/TripSettleSheet.test.tsx`
- Modify: `mobile/src/screens/EventScreen.tsx` (People rows)
- Test: `mobile/src/screens/EventScreen.test.tsx`

**Interfaces:**
- Consumes: Task 4's exports; `useAskForMoney` (`components/people/AskForMoney`); `upiPayUrl`, `UPI_PAYMENT_LIMIT_PAISE`; `peopleApi`; `invalidateFinancialData`; `AppModal`; `hapticSuccess` / `hapticError`.
- Produces: `export function TripSettleSheet({ person, trip, onClose }: { person: EventPerson; trip: TripScope; onClose: () => void })`. It is an `AppModal` slide-up sheet with the same content, wording and states as Task 3. The Ask prompt and `SummaryPreview` render as children of this sheet's `AppModal`, which supports nesting (`AppModal` closes inner modals first), never as siblings at screen level. Outcomes are announced with `AccessibilityInfo.announceForAccessibility`, as `PersonScreen` does.
- Event screen: each People row keeps its press-to-open person page, and gets a `Settle` action next to it (accessibility label `Settle with <name>`) when `owedToYou > 0 || youOwe > 0`.

- [ ] **Step 1: Write the same eight failing tests** as Task 3 Step 1, with the same strings. "Refreshes" asserts that `invalidateFinancialData` was called, and that `['people']` is covered by it (check `lib/invalidateFinancialData.ts`; if it does not cover `['people']`, invalidate that key as well).
- [ ] **Step 2: Run** `jest src/components/people/TripSettleSheet.test.tsx`. Expected: FAIL, because the module is not found.
- [ ] **Step 3: Implement** `TripSettleSheet.tsx`.
- [ ] **Step 4: Add the two Event screen tests** from Task 3 Step 4 to `EventScreen.test.tsx`. Run and watch them fail, then wire `EventScreen.tsx`.
- [ ] **Step 5: Run** both files, `PersonScreen.test.tsx`, the phone typecheck and eslint on the changed files. Expected: all pass, exit 0.
- [ ] **Step 6: Commit** `feat(shared): settle with a person from the phone trip screen`.

### Task 6: Hardening check, live check, older app

No new code unless a check fails. A failure gets a failing test, then the fix.

- [ ] **Step 1: Server regression.** Run `Event*IT,FriendBill*IT,People*IT,WithPeople*IT,LoanDueDateIT`. Expected: 0 failures (R9's tests among them).
- [ ] **Step 2: Full suites.** Run the full web vitest and the full phone jest. Expected: 0 failures. If a failure looks unrelated, name it and show it is the same on `origin/main`.
- [ ] **Step 3: Older app.** In app 1.2.4's source (version-bump commit `35114d887`), read how `OpenItem` and `openItems` are parsed and used (`personSummary.ts`, `PersonScreen.tsx`). Confirm the two extra JSON fields are ignored: no strict schema, no key enumeration into text. Record what you read in the ledger.
- [ ] **Step 4: Live check, web (Chrome)** against a local backend and vite, with invented data. The trip has Sample Priya (owes ₹2,000 on the trip and ₹500 from November) and Sample Rahul (the cancel-out case). Check the Settle panel figures, the Share summary text (trip line plus "₹2,000 for the trip, ₹2,500 in all."), that Ask opens the card with no settle call in the network log, and that Paid in cash makes Priya's trip row and person page show settled.
- [ ] **Step 5: Live check, phone (iOS simulator)** against the same local backend. Confirm the first request goes to localhost: the worktree's `mobile/.env.local` must point at the local server, never production. Repeat Step 4's checks and save screenshots of the panel and the summary preview.
- [ ] **Step 6: Commit** any fixes, then open the PR. Its body lists S1 and R5 to R9 and the live-check results, and ends with the Claude Code line.
