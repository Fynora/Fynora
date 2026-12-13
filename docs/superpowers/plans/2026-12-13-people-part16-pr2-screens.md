# People Part 16 PR 2: trip screens on web and phone Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On web and phone, the user can make an event ("Goa trip"), add payments to it, see its trip
page (trip total, you paid, your share, owed to you, office money, people, bills) and tag a payment
into an event from the Split screen and from a payment's details.

**Architecture:** Client screens over the PR 1 server (`/api/v1/people/events`, merged in #2833), plus
one additive server field. Each app gets an `eventsApi` block, a small pure `lib/events.ts` for the
figure rows and list order, an Events list, a trip page, a payment picker, and one shared inline
`EventChooser` used inside the Split screen and the payment's people section. All queries sit under
`['people', 'events', …]`, so every refresh that already follows money with people also refreshes trips.

**Tech Stack:** Spring Boot (one DTO field); web React + react-router + TanStack Query, Vitest + RTL;
phone React Native (Expo) + React Navigation, Jest + RNTL.

**Spec:** `docs/superpowers/specs/2026-12-13-people-part16-trips-design.md` §7 (trip page), §5 (event
rules), §8 (edge cases). This PR is §9 step 2. Friend-paid bills (PR 3) and Settle (PR 4) are not here.

## Global Constraints

- Figure names, exactly: **Trip total**, **You paid**, **Your share**, **Owed to you**, **You owe**, **Net**;
  office block **Office will pay back** with **received** / **waiting** (spec §7).
- Every figure is the server's; the apps never add, net or recompute money.
- `youOwe` is 0 until PR 3. **You owe** and **Net** show only when `youOwe > 0` (so PR 3 needs no screen
  change to show them).
- Events list order: active first, then finished; archived only behind a "Show archived" switch (spec §7).
- Event dates only pre-filter the payment picker; "All dates" is always one tap away (spec §5).
- A payment already in another event: ask "This payment is in {name}. Move it here?" before sending
  `move: true`; Cancel changes nothing (spec §5).
- Delete event asks first and says payments and splits stay. Archive is offered beside it (spec §5).
- Name: 1–60 characters (server rule); the field has `maxLength={60}` and Save is off while blank.
- Web routes: `/app/events` and `/app/events/:eventId`. Not under `/app/people/…`, which is
  `/app/people/:personKey`. No new sidebar or More-menu item (menu grouping is gated by the nav taxonomy
  spec); Events is reached from the People page/screen.
- Phone: new `MoreStack` screens `Events` and `Event: { eventId: string }`; both call
  `usePreventScreenCapture()` (money screens). Pickers draw inside the sheet they open from, never a
  second native modal (stacked native modals freeze iOS).
- Query keys: `['people', 'events']` (list), `['people', 'events', id]` (trip page),
  `['people', 'events', 'of-bill', billId]`.
- Failures: gate the error card on `!data`, never on `isError` alone (cached data stays on screen).
- Commits: lower-case subject; scopes `backend`, `frontend`, `mobile`, `shared`, `docs`; no Co-Authored-By
  or any AI trailer. Tests use invented names and amounts only.

## Review Focus

1. A payment already in another event, added from the picker or a chooser → the move question names that
   event; Cancel sends nothing more (Tasks 5, 9).
2. A tagged payment since turned into a transfer or refund (`counted: false`) → shown greyed as "Not
   counted", its amount struck, and never in a figure; the app does not recompute totals (Tasks 4, 8).
3. An event with dates → the picker opens on those dates, and "All dates" shows a payment booked months
   earlier (a flight); an event without dates opens on all payments (Tasks 5, 9).
4. The trip page fails to load after a refresh with data already shown → the figures stay; no "Couldn't
   load" card replaces them (Tasks 4, 8).
5. A trip person who is family → shown with the Family tag, the same as the People list; tapping opens
   their person page (Tasks 4, 8).

---

### Task 1: Server: the payment's own amount on a trip's bill row

**Why:** `EventBillDto.amount` is net of refunds. The Split screen's header prints the payment's own
amount, so the trip page needs that amount to open the Split screen truthfully.

**Files:**
- Modify: `backend/src/main/java/com/finora/people/PeopleDtos.java` (`EventBillDto`)
- Modify: `backend/src/main/java/com/finora/people/EventSummary.java` (bill rows)
- Test: `backend/src/test/java/com/finora/people/EventSummaryIT.java`
- Regenerate: `backend/openapi/openapi.json`, `{frontend,mobile,admin-portal}/src/api/generated-types.ts`

**Interfaces:**
- Produces: `EventBillDto(..., BigDecimal paymentAmount)` added as the last component: the payment's own
  amount, before refunds or shares.

- [ ] **Step 1: Failing test** in `EventSummaryIT.refundIsNetted`: add
  `assertThat(billOf(hotel.getId()).paymentAmount()).isEqualByComparingTo("4000");`
- [ ] **Step 2: Run** `cd backend && ./mvnw -q verify -Dtest=none -Dsurefire.failIfNoSpecifiedTests=false -Dit.test=EventSummaryIT -Dfailsafe.failIfNoSpecifiedTests=false`. Expected: compile failure, no `paymentAmount()`.
- [ ] **Step 3: Implement**: add the component; fill it with `t.getAmount()` for every row.
- [ ] **Step 4: Run** the same command. Expected: 16/16 pass.
- [ ] **Step 5: Regenerate** the spec (`backend/scripts/generate-openapi-spec.sh` against a throwaway Postgres
  container; remove it after), then `npm run generate:types` in frontend, mobile and admin-portal.
  Expected: the spec diff only adds `paymentAmount`.
- [ ] **Step 6: Commit** `feat(backend): a trip's bill row carries the payment's own amount`.

### Task 2: Web: events API and figure rows

**Files:**
- Modify: `frontend/src/api/endpoints.ts`
- Create: `frontend/src/lib/events.ts`, `frontend/src/lib/events.test.ts`

**Interfaces:**
- Produces, in `endpoints.ts`: types `EventStatus = 'ACTIVE' | 'FINISHED' | 'ARCHIVED'`, `EventListItem`,
  `EventFigures`, `EventOffice`, `EventPerson`, `EventBill`, `TripEvent` (the summary), `EventRef`,
  `EventRequest { name: string; startDate: string | null; endDate: string | null; status?: EventStatus }`,
  each added to `_peopleShapesMatchTheServer` against `EventListItemDto`, `EventFigures`, `EventOffice`,
  `EventPersonDto`, `EventBillDto`, `EventDto`, `EventRefDto`. And `eventsApi`:
  `list()`, `get(id)`, `create(req)`, `edit(id, req)`, `remove(id)`,
  `addBills(id, billIds: string[], move: boolean)`, `removeBill(id, billId)`, `ofBill(billId)` (resolves
  `null` when in none), returning the types above.
- Produces, in `errorCodes.ts`: `PEOPLE_EVENT_BILL_TAKEN = 'TXN_030'`, `PEOPLE_EVENT_NOT_A_BILL = 'TXN_033'`.
- Produces, in `lib/events.ts`:
  - `figureRows(f: EventFigures): { label: string; amount: number }[]`: Trip total, You paid, Your share,
    Owed to you, then You owe and Net only when `f.youOwe > 0`.
  - `orderEvents(list: EventListItem[], showArchived: boolean): EventListItem[]`: ACTIVE, then FINISHED,
    then (only with `showArchived`) ARCHIVED, each keeping the server's order.
  - `dateRange(start: string | null, end: string | null): string | null`: "3 Dec – 7 Dec 2026",
    "From 3 Dec 2026", "Until 7 Dec 2026", or null.
  - `isTaken(err: unknown): boolean`: the error's `errorCode` is `TXN_030`.

- [ ] **Step 1: Failing tests** (`lib/events.test.ts`):
  - `figureRowsHideYouOweAtZero`: youOwe 0 gives four labels in order; youOwe 250 gives six.
  - `orderEventsPutsActiveFirstAndHidesArchived`: [FINISHED a, ACTIVE b, ARCHIVED c] gives [b, a];
    with showArchived gives [b, a, c].
  - `dateRangeReadsEachShape`: both, start only, end only, neither.
  - `isTakenReadsTheCode`: an axios-shaped error with `errorCode: 'TXN_030'` is true; `'VAL_001'` is false.
- [ ] **Step 2: Run** `cd frontend && npx vitest run src/lib/events.test.ts`. Expected: fails, no module.
- [ ] **Step 3: Implement** the types, `eventsApi`, the codes and `lib/events.ts`.
- [ ] **Step 4: Run** that test and `npx tsc -b`. Expected: both pass (the shape check proves the
  types match the server).
- [ ] **Step 5: Commit** `feat(frontend): events api and trip figure rows`.

### Task 3: Web: Events list and new event

**Files:**
- Create: `frontend/src/pages/Events.tsx`, `frontend/src/pages/Events.test.tsx`,
  `frontend/src/components/people/EventForm.tsx` (name + optional start/end; used here and on the trip page)
- Modify: `frontend/src/App.tsx` (routes `/app/events`, `/app/events/:eventId`, lazy like People),
  `frontend/src/pages/People.tsx` (an "Events" link row above the search card, to `/app/events`)

**Interfaces:**
- Consumes: `eventsApi.list`, `eventsApi.create`, `orderEvents`, `dateRange` (Task 2).
- Produces: `EventForm({ initial?: EventRequest; busy: boolean; onSave(req: EventRequest): void; onCancel(): void })`;
  `eventPath(id: string): string` → `/app/events/${id}`, exported from `lib/events.ts`.

- [ ] **Step 1: Failing tests** (`Events.test.tsx`, `vi.mock('../api/endpoints')` as `People.test.tsx` does):
  - `listsActiveThenFinished`: rows show name, date range, "{n} payments" and the trip total; archived
    hidden until "Show archived" is switched on.
  - `newEventOpensItsPage`: "New event", type "Goa trip", Save → `create` called with
    `{ name: 'Goa trip', startDate: null, endDate: null }`, then navigates to `/app/events/{id}`.
  - `blankNameCannotSave`: Save disabled for an empty or spaces-only name.
  - `emptyStateSaysWhatEventsAreFor`: no events → "Group a trip's payments to see what it cost and who owes you."
  - `failureWithoutDataShowsTryAgain`.
  - In `People.test.tsx`: `linksToEvents`: an "Events" link to `/app/events`.
- [ ] **Step 2: Run** `npx vitest run src/pages/Events.test.tsx src/pages/People.test.tsx`. Expected: fails.
- [ ] **Step 3: Implement**. The end date input's `min` is the start date; the form refuses end before start.
- [ ] **Step 4: Run** the same. Expected: pass.
- [ ] **Step 5: Commit** `feat(frontend): events list and new event`.

### Task 4: Web: the trip page

**Files:**
- Create: `frontend/src/pages/Event.tsx`, `frontend/src/pages/Event.test.tsx`

**Interfaces:**
- Consumes: `eventsApi.get/edit/remove/removeBill`, `figureRows`, `dateRange`, `EventForm`, `personPath`,
  `SplitBillModal` (opened with `{ id: txnId, amount: paymentAmount, date, description: title, merchant: title }`).
- Produces: nothing used by later tasks except the page's "Add payments" button, which opens Task 5's picker.

- [ ] **Step 1: Failing tests** (`Event.test.tsx`):
  - `showsTheFigures`: the four figure labels with server amounts; no "You owe" at youOwe 0; with
    `youOwe: 250, net: 1350` both appear.
  - `officeShownApart`: office `{ total: 2400, received: 0, waiting: 2400 }` → "Office will pay back",
    "received ₹0", "waiting ₹2,400"; with office null the block is absent.
  - `peopleOpenTheirPage`: a person row shows name, "owes you ₹600", a Family tag when `family`, and
    links to `personPath(key)`.
  - `notCountedBillIsGreyed` (RF2): `counted: false` → "Not counted", and the figures shown are the
    server's unchanged.
  - `billOpensTheSplitScreen`: tapping a bill opens "Split this bill" with the payment's own amount.
  - `removeABill`: "Remove from event" → `removeBill(eventId, txnId)`.
  - `editNameAndDates`, `markFinishedAndActive`, `archive`, `deleteAsksFirst`: delete copy is
    "Delete {name}? Its payments and splits stay as they are." and navigates to `/app/events` after.
  - `keepsFiguresWhenARefetchFails` (RF4): data shown, the next fetch rejects → figures still on screen.
  - `unknownEventSaysSo`: 404 → "This event isn't there any more." with a link to Events.
- [ ] **Step 2: Run** `npx vitest run src/pages/Event.test.tsx`. Expected: fails.
- [ ] **Step 3: Implement**. Header: name, date range, "{n} payments", Active/Finished. The figures, office block,
  People ("{name} · owes you ₹x", or "settled" at 0), Bills (date, title, amount, "Split" chip, your
  share). After every write, invalidate `['people', 'events']`.
- [ ] **Step 4: Run** the same. Expected: pass.
- [ ] **Step 5: Commit** `feat(frontend): the trip page`.

### Task 5: Web: add payments to an event

**Files:**
- Create: `frontend/src/components/people/EventBillPicker.tsx`, `.test.tsx`
- Modify: `frontend/src/pages/Event.tsx` ("Add payments" opens it)

**Interfaces:**
- Consumes: `transactionsApi.search({ type: 'EXPENSE', status: 'OK', dateFrom, dateTo, keyword, page })`,
  `eventsApi.addBills`, `isTaken`.
- Produces: `EventBillPicker({ event: TripEvent; onClose(): void })`.

- [ ] **Step 1: Failing tests**:
  - `opensOnTheEventDates` (RF3): an event 3–7 Dec searches with `dateFrom: '2026-12-03', dateTo: '2026-12-07'`;
    "All dates" searches without them; an event without dates starts on all dates.
  - `alreadyInThisEventIsTicked`: payments already in the event show checked and disabled.
  - `addsTheChosen`: tick two, "Add 2" → `addBills(id, [a, b], false)`.
  - `movesOnlyWhenAsked` (RF1): `addBills` rejects with TXN_030 → "One of these is in another event.
    Move it here?"; Move → `addBills(id, [a, b], true)`; Cancel → no second call.
  - `searchByName`: typing narrows with `keyword`.
- [ ] **Step 2: Run** `npx vitest run src/components/people/EventBillPicker.test.tsx`. Expected: fails.
- [ ] **Step 3: Implement**. At most 200 ticked at once (server cap); a "Load more" pages the search.
- [ ] **Step 4: Run** the same. Expected: pass.
- [ ] **Step 5: Commit** `feat(frontend): add payments to an event`.

### Task 6: Web: tag from the Split screen and the payment's details

**Files:**
- Create: `frontend/src/components/people/EventChooser.tsx`, `.test.tsx`
- Modify: `frontend/src/components/people/SplitBillModal.tsx` (below the parts, above Save: "Event"),
  `frontend/src/components/people/PeopleModal.tsx` (a bill shows "In {name}" linking to the trip, or "Add to event")

**Interfaces:**
- Consumes: `eventsApi.ofBill/list/create/addBills/removeBill`, `isTaken`, `eventPath`.
- Produces: `EventChooser({ billId: string })`: inline (no new dialog). Shows the current event, or a list
  of ACTIVE events plus "New event" (name field, creates then adds), and "Not in an event" (removes).
  Tagging saves at once and does not wait for the split's Save.

- [ ] **Step 1: Failing tests** (`EventChooser.test.tsx`):
  - `showsTheCurrentEvent`: `ofBill` → `{ name: 'Goa trip' }` → "In Goa trip" with a link to the trip.
  - `addsToAnEvent`: pick "Goa trip" → `addBills(goa, [bill], false)`.
  - `newEventFromHere`: "New event", "Office offsite", Save → `create` then `addBills(newId, [bill], false)`.
  - `movesOnlyWhenAsked` (RF1): picking another event while in one → "Move it from Goa trip to Pune
    weekend?" → `addBills(pune, [bill], true)` only on Move.
  - `takeItOut`: "Not in an event" → `removeBill(goa, bill)`.
  - In `PeopleModal.test.tsx`: `billShowsEventChooser`; a transfer or a credit shows none.
  - In `SplitBillModal.test.tsx`: `splitScreenShowsEventChooser`.
- [ ] **Step 2: Run** those three test files. Expected: fails.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** the three, then `npx vitest run` (whole web suite), `npm run lint`, `npx tsc -b`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(frontend): put a payment in an event from the split screen and its details`.

### Task 7: Phone: events API and figure rows

Mirror of Task 2 in `mobile/src/api/endpoints.ts`, `mobile/src/api/errorCodes.ts` and
`mobile/src/lib/events.ts` (+ `events.test.ts`), with the same names, the same tests and the same
shape check. Money formatting uses `fmtCurrency`.

- [ ] Steps as Task 2, run with `cd mobile && npx jest src/lib/events.test.ts` and `npm run typecheck`.
- [ ] Commit `feat(mobile): events api and trip figure rows`.

### Task 8: Phone: Events list and the trip screen

**Files:**
- Create: `mobile/src/screens/EventsScreen.tsx`, `EventScreen.tsx` (+ tests),
  `mobile/src/components/people/EventForm.tsx`
- Modify: `mobile/src/navigation/types.ts` (`Events: undefined; Event: { eventId: string }`),
  `mobile/src/navigation/AppTabs.tsx` (two MoreStack screens, `title: ''`), `mobile/src/screens/PeopleScreen.tsx`
  (an "Events" row at the top navigating to `Events`)

**Interfaces:**
- Consumes: Task 7; `SplitBillSheet` opened from a bill row with the Task 4 shape.

- [ ] **Step 1: Failing tests**: the Task 3 and Task 4 test lists, in RNTL; plus
  `blocksScreenCapture` (both screens call `usePreventScreenCapture`, mocked and asserted called) and
  PeopleScreen `opensEvents`.
- [ ] **Step 2: Run** `npx jest src/screens/EventsScreen.test.tsx src/screens/EventScreen.test.tsx src/screens/PeopleScreen.test.tsx`. Expected: fails.
- [ ] **Step 3: Implement** with `GlassScreen`, `Card`, `AppRefreshControl` and `SkeletonCard`, as PeopleScreen does.
  The bill row's Split sheet opens from the screen (no other modal is open there).
- [ ] **Step 4: Run** the same. Expected: pass.
- [ ] **Step 5: Commit** `feat(mobile): events list and the trip screen`.

### Task 9: Phone: add payments, and tag from the Split sheet and payment details

**Files:**
- Create: `mobile/src/components/people/EventBillPicker.tsx` (a full-screen modal opened from the trip
  screen, which has no other modal open), `mobile/src/components/people/EventChooser.tsx` (+ tests)
- Modify: `mobile/src/components/people/SplitBillSheet.tsx`, `PeopleTransactionSection.tsx` (new prop
  `onOpenEvent(eventId: string)`), `mobile/src/screens/TransactionDetailSheet.tsx` (closes itself, then
  `navigate('More', { screen: 'Event', params: { eventId }, initial: false })`)

**Interfaces:**
- Same component contracts as Tasks 5 and 6. `EventChooser` draws inside the sheet it is in.

- [ ] **Step 1: Failing tests**: the Task 5 and Task 6 test lists, in RNTL; plus
  `chooserDrawsInsideTheSheet` (no `Modal` rendered by `EventChooser`).
- [ ] **Step 2: Run** those test files. Expected: fails.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** the whole phone suite `npm test`, then `npm run lint` and `npm run typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(mobile): add payments to an event, and tag from the split sheet and details`.

### Task 10: Full checks and the real apps

- [ ] Backend: `./mvnw -q verify -Dit.test='Event*IT,*People*IT'` passes (Task 1 touched the summary).
- [ ] Web: `npx vitest run`, `npm run lint`, `npx tsc -b` in frontend; `npx tsc -b` in admin-portal.
- [ ] Phone: `npm test`, `npm run lint`, `npm run typecheck` (with `npx node@22`, as CI does).
- [ ] Real web app against a local backend with invented data: make "Goa trip", add a split hotel bill,
  a lent payment and an office taxi, then check each figure against Reports and the person page.
  Screenshot the trip page.
- [ ] iOS simulator, same data: Events, trip screen, Add payments, the chooser in the Split sheet and
  in payment details (no freeze), pull to refresh. Screenshot.
- [ ] Commit any fix found with its test first; then push and open the PR.
