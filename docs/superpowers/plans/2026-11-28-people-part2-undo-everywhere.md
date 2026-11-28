# People Part 2: Undo Everywhere — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every lent / paid back / borrowed / repaid / paid in cash / let go answer can be undone, from the payment's row and from the person page.

**Architecture:** The server already has `DELETE /api/v1/people/entries/{id}` (`PeopleService.deleteEntry`). This part only gives the clients what they need to call it: the person timeline carries each entry's id, and the row and person screens show an Undo next to every entry line. No new endpoint, no migration, no ledger change.

**Tech Stack:** Spring Boot (Java 25), React + Vitest (`frontend/`), React Native + Jest/RNTL (`mobile/`), openapi-typescript for generated types.

**Spec:** `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md`, Part 2 (P3), §10 constraints.

## Global Constraints

- Older installed apps: new fields are optional, existing endpoints keep their shape.
- Web and phone change together. Phone changes are JavaScript only.
- No confirmation dialog: answering again reverses an undo. After an undo the screen says "Undone."
- Shares keep their existing Undo on the bill. A share made by an every-month rule is undone by removing the rule (unchanged), so SHARE timeline lines get no Undo.
- `deleteEntry` behaviour is unchanged: undoing LENT also removes that payment's let-gos and restores their category; undoing a LET_GO restores its category; undoing CASH_SETTLED reopens the balance.
- Figures verified at value level: before/after balance for lend → undo, and settle in cash → undo.
- Commit scopes: backend / web / mobile / shared. Subjects lower-case. No AI trailer.

## Review Focus

1. Undoing a LENT line on the person page while its LET_GO line is also shown: both lines go after the refresh, and the bill's category comes back (Task 1 test `undoLentFromTimelineRemovesItsLetGoLine`).
2. A row that has an answer but `trackable` is false (the key changed after a re-read): Undo must still show, since undo never needs identity (Task 2 and 3 tests "offers Undo on an answer even when the payer can't be told apart").
3. Double tap on Undo: the second call must not fire while the first is in flight (existing `inFlight` guard; Task 2 and 3 tests "a second Undo tap while saving does nothing").
4. Undo fails (network / 5xx): the answer line stays and the error shows; "Undone." does not (Task 2 and 3 tests).
5. Older server whose timeline has no `entryId`: no Undo appears on the person page, nothing breaks (Task 4 and 5 tests "no Undo without an entry id").

---

### Task 1: Timeline carries the entry id (backend + types)

**Files:**
- Modify: `backend/src/main/java/com/finora/people/PeopleDtos.java:58`
- Modify: `backend/src/main/java/com/finora/people/PeopleService.java` (`person(...)`, the two `new TimelineItem(...)` calls)
- Test: `backend/src/test/java/com/finora/people/PeopleServiceIT.java`, `backend/src/test/java/com/finora/controller/PeopleControllerIT.java`
- Regenerate: `backend/openapi/openapi.json`, `frontend/src/api/generated-types.ts`, `mobile/src/api/generated-types.ts`, `admin-portal/src/api/generated-types.ts`

**Interfaces:**
- Produces: `TimelineItem(LocalDate date, String kind, BigDecimal amount, UUID txnId, UUID entryId)`; `entryId` is the loan entry's id for entry lines and `null` for `SHARE` lines. JSON field `entryId`.

- [ ] **Step 1: Write the failing tests** in `PeopleServiceIT`:
  - `timelineEntryLinesCarryTheirEntryId`: lend 2000 to `vpa:friend.k`, settle in CASH; timeline has a LENT line whose `entryId()` equals `entryId(lent, LENT)` and a CASH_SETTLED line with a non-null `entryId()`. A share linked from the same person gives a SHARE line with `entryId()` null.
  - `undoLentFromTimelineRemovesItsLetGoLine`: lend 2000, settle LET_GO; call `deleteEntry` with the LENT line's `entryId`; timeline is empty, `owedToUser` is 0, and the bill's category equals the category it had before the let-go.
  - `undoCashSettledFromTimelineReopensTheBalance`: lend 2000, settle CASH (owed 0); delete the CASH_SETTLED line's `entryId`; `owedToUser` is 2000.
  - In `PeopleControllerIT`, `personTimelineJsonHasEntryId`: GET `/api/v1/people/person?key=…` after a lend; the JSON timeline item has `entryId` equal to the entry's id.
- [ ] **Step 2: Run them, expect compile failure** (`entryId()` missing): `./mvnw -q verify -Dit.test='PeopleServiceIT,PeopleControllerIT' -Dtest=none -Dsurefire.failIfNoSpecifiedTests=false`
- [ ] **Step 3: Add `UUID entryId` as the last `TimelineItem` component**; pass `e.getId()` for entry lines and `null` for SHARE lines.
- [ ] **Step 4: Run the same command, expect PASS.**
- [ ] **Step 5: Regenerate the OpenAPI spec and the three generated-types files** (the Part 1 method: `backend/scripts/generate-openapi-spec.sh` against a throwaway `postgres:16-alpine`, then `openapi-typescript@7.13.0`). Add `entryId?: string | null` to `PersonTimelineItem` in both `endpoints.ts` files, with a comment saying null for shares and missing on an older server.
- [ ] **Step 6: Commit** `feat(backend): person timeline lines carry their entry id so they can be undone`

### Task 2: Undo on the row — web

**Files:**
- Modify: `frontend/src/components/people/PeopleModal.tsx`
- Test: `frontend/src/components/people/PeopleModal.test.tsx`

**Interfaces:**
- Consumes: `peopleApi.deleteEntry(id: string): Promise<void>` (exists), `PaymentPeople.answer.id`.

- [ ] **Step 1: Write the failing tests:**
  - "offers Undo beside the answer and says Undone": the row answers `{direction:'LENT', amount:500, id:'e1'}`; the button named `Undo marked as lent` calls `deleteEntry('e1')`; the status reads `Undone.`
  - "offers Undo on an answer even when the payer can't be told apart": `trackable:false` with an answer → Undo is shown.
  - "a second Undo tap while saving does nothing": `deleteEntry` pending, tap twice → called once.
  - "a failed Undo keeps the answer and shows the error": `deleteEntry` rejects → alert shows, no `Undone.`
- [ ] **Step 2: Run** `npx node@22 node_modules/.bin/vitest run src/components/people/PeopleModal.test.tsx` from `frontend/`; expect the four to FAIL.
- [ ] **Step 3: Put an Undo text button on the answer line**, styled like the share Undo, `aria-label` `Undo ${ANSWER_WORDS[direction].toLowerCase()}`, calling `save(() => peopleApi.deleteEntry(answer.id), 'Undone.')`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(web): undo a loan answer from its row`

### Task 3: Undo on the row — phone

**Files:**
- Modify: `mobile/src/components/people/PeopleTransactionSection.tsx`
- Test: `mobile/src/components/people/PeopleTransactionSection.test.tsx`

Same four tests and behaviour as Task 2 (accessibility label `Undo marked as lent`, 44pt target, `c.primary` text like the share Undo). Run `npx node@22 node_modules/.bin/jest src/components/people/PeopleTransactionSection.test.tsx` from `mobile/`. Commit `feat(mobile): undo a loan answer from its section`.

### Task 4: Undo on the person page — web

**Files:**
- Modify: `frontend/src/pages/Person.tsx`
- Test: `frontend/src/pages/Person.test.tsx`

**Interfaces:**
- Consumes: `PersonTimelineItem.entryId` (Task 1), `peopleApi.deleteEntry`.

- [ ] **Step 1: Write the failing tests:**
  - "every entry line has Undo": timeline with LENT (`entryId:'e1'`), CASH_SETTLED (`'e2'`), LET_GO (`'e3'`) and SHARE (`entryId:null`); three Undo buttons, named `Undo you lent ₹2,000` etc. (the line's own words); none on the share line.
  - "Undo calls deleteEntry and says Undone": click LENT's Undo → `deleteEntry('e1')`, status `Undone.`, people queries invalidated.
  - "no Undo without an entry id": older-server item with no `entryId` key → no Undo.
  - "a failed Undo shows the error".
- [ ] **Step 2: Run** `vitest run src/pages/Person.test.tsx`; expect FAIL.
- [ ] **Step 3: Add the Undo button** to each history line with an `entryId` (`aria-label` `Undo ${describe(item).toLowerCase()}`), calling `save(() => peopleApi.deleteEntry(item.entryId))`; add a `saved` state shown as `role="status"` `Undone.`, cleared when the next save starts. Key list items by `entryId` when present.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(web): undo any loan line from the person page`

### Task 5: Undo on the person page — phone

**Files:**
- Modify: `mobile/src/screens/PersonScreen.tsx`
- Test: `mobile/src/screens/PersonScreen.test.tsx`

Same four tests and behaviour as Task 4. The Undo is a `Pressable` with a 44pt target, `c.primary` label. "Undone." is shown in `c.successInk` under the history. The in-flight guard also disables the buttons (`busy` state, as in the section). Run `jest src/screens/PersonScreen.test.tsx`. Commit `feat(mobile): undo any loan line from the person page`.

### Task 6: Full verification

- [ ] Backend `./mvnw verify` (in the background; no commits while it runs). Web `vitest run`, `tsc -b`, lint. Phone `jest`, `tsc --noEmit`, lint. Admin `tsc`. OpenAPI drift is clean after the suite.
- [ ] Value-level check: in `PeopleServiceIT`, the Task 1 tests already assert balance before and after for lend → undo and cash → undo. Record their numbers in the PR.
- [ ] `scripts/check-fixture-hygiene.sh --each origin/main HEAD` is clean.
