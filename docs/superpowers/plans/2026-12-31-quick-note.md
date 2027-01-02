# Quick note (step 1: write and see notes) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, in the session itself. This repository's `CLAUDE.md` does not allow handing implementation checks to sub-agents, so superpowers:subagent-driven-development is not used here. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person opens Fynora on a typing box, types `250 chai`, and it is kept as a note that no total, balance, report or budget ever reads.

**Architecture:** Notes get their own table and their own server paths under `/api/v1/notes`; nothing that adds up money touches them, and a source-scan test keeps it that way. The phone adds a typing screen that opens over the tabs (the way Ask Fyn does), a notes list in the More stack, and one new link, `/app/note`, that only opens the typing screen. Two pull requests: the server first, then the phone with the link.

**Tech Stack:** Spring Boot + plain SQL (`NamedParameterJdbcTemplate`) + Flyway + Postgres; React Native on Expo 58, React Navigation, TanStack Query, Jest + React Native Testing Library; one redirect route in the React website.

**Spec:** `docs/superpowers/specs/2026-12-31-quick-note-design.md`. Mock-up, version 2: https://claude.ai/artifact/AXcmHHytpKKELCrjCChm2M

**This plan covers step 1 of the spec only.** Step 2 (joining notes to statement rows) is built only if the four-week count in Task 11 says go, and gets its own plan.

## Calls made while planning (not in the spec; change any of them)

1. **A server switch, `QUICK_NOTES`, on from the start.** The spec's stop rule can end the feature. The phone part ships in a store build, which cannot be taken back, so the switch is what hides it. While off: the phone shows no tile, no card and no screens, and the server answers 404. Notes already written stay stored and stay in the data download.
2. **In step 1 a note's label is "Bank or card" or "Cash".** The mock-up's "Waiting for statement" is true only once step 2 exists. Until then nothing happens when a statement arrives, so the screen must not promise it.
3. **The 45-day question moves to step 2.** Before joining exists every bank note would be asked.
4. **Removing a note keeps an empty row for 90 days.** The row stays (hidden, its words blanked) so a late repeat of the same save cannot bring the note back, and so the count in Task 11 still sees that the customer wrote on that day. `QuickNoteRemovedSweep` deletes it for good after 90 days. Deleting the account removes the rows completely.
5. **The Back Tap help page gives the app's own link form** (`finora://app/note`). Whether an iPhone Shortcut opening the web link goes through Safari first is not established and needs a real iPhone; the app's own form cannot go through Safari. The web link `/app/note` is claimed too, so it works from anywhere else.
6. **With four small tiles the quick-actions sheet shows two rows of two.** It holds three across today.
7. **Opens are not counted.** The shared navigation list is governed by its own design and a running four-week baseline, so the two new screens are left out of it, as Events and Journey are. The stop rule needs only notes written.
8. **Notes do not join the change stamp.** They are written and read on the phone that wrote them; the list reloads when the screen is opened.

## Global Constraints

- A note is never a payment. No code outside the files named in Task 3's allow-list may read `quick_notes`.
- The amount is the first number in the line; the rest is the words. No number: cannot save.
- Amount: more than 0, at most 9,99,99,999.99, at most two decimal places. Words: at most 140 characters after trimming.
- "Bank or card" (`BANK`) is the default; one tap changes it to "Cash" (`CASH`).
- The date is the phone's own date today; it can be changed later from the list. The server accepts a date from 366 days back to 1 day ahead (UTC).
- At most 1,000 live notes per person.
- Free for everyone. Phone only: the website shows no notes.
- The link carries no information and opens only the typing screen, only after the app lock.
- Exact wording, from the approved mock-up: "Quick note", "Save note", "A note, not a payment. Your totals do not change.", "Saved ₹250 chai", "Undo", "Done", "Your notes", "in 3 notes, outside your proven total".
- Expense amounts elsewhere stay red; a note's amount is plain ink (it is not an expense in any total).
- Note words and amounts never go into logs, error reports, push messages, SMS or anything sent to an AI.
- Phone code: read the Expo 58 pages first (`mobile/AGENTS.md`): https://docs.expo.dev/versions/v58.0.0/sdk/linking/ , `/sdk/clipboard/`, `/sdk/securestore/`, `/sdk/screen-capture/`.
- Run the phone only against a local server. The primary checkout's `mobile/.env.local` points at production, which holds real customers.
- Node 22 for every JavaScript command (`npx node@22 ...`); CI uses 22, this Mac has 26.
- Git: one worktree per pull request, never the primary checkout; no `Co-Authored-By` or any AI line in a commit message; commit scopes from `commitlint.config.js` (`backend`, `mobile`, `frontend`, `db`, `docs`); `git commit && git push` chained.
- Never reuse a branch after its pull request is squash-merged. PR 2 starts in a fresh worktree from `origin/main` after PR 1 is merged and deployed.
- Merging needs Sid's yes. Main needs one approving review.
- Before each push: `gh repo view --json visibility`. If `PRIVATE`, the pull request needs the `full-ci` label and a push after it, and no push after its full run passes.

## Review Focus

1. **The same save arrives twice** (double tap, a lost reply, Return and the button together). One note, and the second answer returns the first note. Tests: Task 2 `repeatedKeyReturnsTheSameNote`, `twoSavesAtOnceMakeOneNote`; Task 7 `a second press while saving sends nothing`.
2. **A late repeat arrives after Undo.** The note stays removed, and the answer has `removed: true`. Test: Task 2 `repeatAfterRemoveDoesNotBringItBack`. The phone must not show "Saved" for an answer with `removed: true`.
3. **The link arrives while the app is locked, signed out, in setup, or with the switch off.** The typing box appears only after unlock, the keyboard never opens over the PIN pad, a link still waiting is dropped at sign-out, and with the switch off the app just opens. Tests: Task 7 `does not focus the box while the lock covers the app`, `closes itself when quick notes are off`; Task 9 `opens the typing screen from both link forms`, `drops a waiting link at sign-out`.
4. **Amounts typed the way people type them**: `₹1,200 petrol`, `1,20,000 rent`, `chai 250`, `250`, `12.5 tea`, `tea`, `0 tea`, `250.999 x`, `2 samosa 30`. Test: Task 6 `parseNoteLine` table.
5. **Saving fails (no network, server error).** The line waits in a row of its own ("Not saved ₹250 chai", with "Try again" and "Edit"), a plain message says it was not saved, and the line survives closing the app: it is kept on the phone with the key it was sent under, and sent again when the screen next opens. Tests: Task 7 `keeps the line in a row of its own and says so, and Try again is the same save`, `sends a kept line again on opening, under its own key, as it was paid and dated the day it was typed`, `offers back a half-typed line`.
6. **The next line is typed before the server has answered for the last one** (Return keeps the keyboard up). The two must never run together into one note, and neither may be lost. Tests: Task 7 `empties the box at the press and shows the note as on its way until the server answers`, `keeps only the new letters when the box could not be emptied in time`, `saves the whole line when its last letters and Return arrive together`.
7. **A screen presented above the app lock.** A screen the phone presents as a sheet of its own (`presentation: 'modal'`) sits above the lock screen and stays readable while the app is locked. No screen may be registered that way. Test: Task 7, `AppTabs.test.tsx` `opens no screen as a sheet of the phone, which the app lock could not cover`.
8. **Very large text.** The box and its button must stay above the keyboard at the largest text sizes. Test: Task 7 `keeps the box and its button out of the part that scrolls`; looked at on an iPhone simulator at an accessibility text size.

---

# Pull request 1: server

Worktree: `/Users/sid/Downloads/finora/.claude/worktrees/quick-note` (branch `worktree-quick-note`, already holds the spec and this plan). Before the first commit: `npm ci` at the worktree root (the commit-message hook runs from there).

### Task 1: the table and its store

**Files:**
- Create: `backend/src/main/resources/db/migration/V402__quick_notes.sql`
- Create: `backend/src/main/java/com/finora/entity/QuickNote.java`
- Create: `backend/src/main/java/com/finora/repository/QuickNoteStore.java`
- Test: `backend/src/test/java/com/finora/repository/QuickNoteStoreIT.java`

**Interfaces:**
- Produces:
  - `record QuickNote(UUID id, UUID userId, BigDecimal amount, String words, PaidWith paidWith, LocalDate noteDate, Instant createdAt, Instant updatedAt, Instant deletedAt)` with `enum PaidWith { BANK, CASH }` and `static final String FLAG = "QUICK_NOTES"`.
  - `QuickNoteStore` (a `@Repository` over `NamedParameterJdbcTemplate`, the shape of `SubscriptionExitSurveyStore`; named `...Repository` because `DataExportServiceTest`'s purge scan matches that suffix):
    - `QuickNote insertOrFind(UUID userId, BigDecimal amount, String words, PaidWith paidWith, LocalDate noteDate, String idempotencyKey)`
    - `List<QuickNote> findLive(UUID userId)` (newest `note_date` first, then newest `created_at`)
    - `long countLive(UUID userId)` (the list adds its total up from the rows it read; there is no separate sum)
    - `Optional<QuickNote> findOwn(UUID id, UUID userId)` (this person's note, removed or not)
    - `int eraseRemovedBefore(Instant cutoff)` (for `QuickNoteRemovedSweep`, daily, 90 days)
    - `Optional<QuickNote> update(UUID id, UUID userId, BigDecimal amount, String words, PaidWith paidWith, LocalDate noteDate)` (empty when not this person's live note)
    - `boolean remove(UUID id, UUID userId, Instant now)`
    - `List<QuickNote> findByUserId(UUID userId)` (live only, for the data download)
    - `int hardDeleteByUserId(UUID userId)`

- [ ] **Step 1: Confirm the number is free.** `git fetch origin`, then `git ls-tree --name-only origin/main backend/src/main/resources/db/migration/ | sort -V | tail -3` and `grep -rl "V402" /Users/sid/Downloads/finora/.claude/worktrees --include=*.sql`. On 2026-12-31 the newest was `V401` and no other worktree held `V402`. If taken, use the next free number here and in the file comment.

- [ ] **Step 2: Write the failing tests** in `QuickNoteStoreIT extends AbstractIntegrationTest`:

```java
@Test void insertThenFindLiveReturnsIt()            // amount 250.00, words "chai", BANK, today
@Test void sameKeyTwiceReturnsOneRowWithTheSameId() // insertOrFind twice, key "k1" -> same id, countLive == 1
@Test void sameKeyForAnotherPersonIsAnotherNote()
@Test void nullKeyAlwaysInserts()
@Test void updateChangesOnlyThisPersonsLiveNote()   // other person's id -> Optional.empty, row unchanged
@Test void removeBlanksTheWordsAndHidesTheRow()     // words == "" and deleted_at set in the table; findLive empty
@Test void sameKeyAfterRemoveReturnsTheRemovedRowAndInsertsNothing() // deletedAt != null on the result; one row in the table
@Test void sumAndCountLeaveOutRemovedNotes()
@Test void hardDeleteByUserIdRemovesEveryRowOfThatPersonOnly()
@Test void theDatabaseRefusesAnAmountOfZero()       // direct INSERT -> DataIntegrityViolationException
```

- [ ] **Step 3: Run them; they fail to compile.** In `backend`: `./mvnw -q test -Dtest=QuickNoteStoreIT`. (Naming the class with `-Dtest` runs one `*IT` class; a bare `./mvnw test` skips every `*IT`.)

- [ ] **Step 4: Write the migration.**

```sql
-- Quick note (spec: docs/superpowers/specs/2026-12-31-quick-note-design.md).
--
-- A note is what a person typed at the moment of paying: an amount and a few words. It is NOT a payment.
-- No total, balance, report or budget reads this table, and QuickNoteIsolationTest fails the build if code
-- outside the notes feature names it.
--
-- deleted_at: removing a note blanks its words and hides the row; the row stays so that a late repeat of the
-- same save (same idempotency_key) cannot bring the note back. The index covers removed rows for that reason.
--
-- No CHECK on paid_with, for the reason V375 gives: the values are validated in code (QuickNote.PaidWith).
--
-- ON DELETE CASCADE, but AccountPurgeSweepService deletes these rows explicitly: it makes the users row
-- anonymous rather than deleting it, so the cascade never fires on that path.
CREATE TABLE quick_notes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount          NUMERIC(11,2) NOT NULL,
    words           VARCHAR(140) NOT NULL DEFAULT '',
    paid_with       VARCHAR(10) NOT NULL,
    note_date       DATE NOT NULL,
    idempotency_key VARCHAR(255),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at      TIMESTAMPTZ,
    CONSTRAINT quick_notes_amount_positive CHECK (amount > 0)
);
CREATE UNIQUE INDEX idx_quick_notes_user_idempotency_key
    ON quick_notes (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_quick_notes_user_live ON quick_notes (user_id, note_date DESC, created_at DESC)
    WHERE deleted_at IS NULL;

INSERT INTO feature_flags (key, description, enabled) VALUES
    ('QUICK_NOTES',
     'Quick note on the phone: type an amount and a few words, kept as a note that no total reads. When off, '
     'the phone shows no way to reach it and the server answers 404; notes already written stay stored.',
     true);
```

- [ ] **Step 5: Write `QuickNote` and `QuickNoteStore`.** `insertOrFind` is one `INSERT ... ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING RETURNING *`, and when that returns no row, a `SELECT` by `(user_id, idempotency_key)`. `update` and `remove` are single conditional `UPDATE`s with `WHERE id = :id AND user_id = :userId AND deleted_at IS NULL`; `remove` sets `words = ''`. Timestamps go in as `OffsetDateTime` (the Postgres driver does not take `Instant`; see `SubscriptionExitSurveyStore.utc`).

- [ ] **Step 6: Run the tests; all pass.** Same command as Step 3.

- [ ] **Step 7: Commit.** `git add` the four files, the spec and this plan; message `feat(db): add the quick notes table and its store`.

### Task 2: the rules and the server paths

**Files:**
- Create: `backend/src/main/java/com/finora/notes/QuickNoteDto.java`, `QuickNoteService.java`, `QuickNoteController.java`
- Modify: `backend/src/main/java/com/finora/controller/EntitlementController.java:35-45`
- Test: `backend/src/test/java/com/finora/notes/QuickNoteServiceTest.java`, `QuickNoteIT.java`; extend the existing test of `EntitlementController` (find it with `grep -rl "EntitlementController" backend/src/test`)

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces (JSON field names are exactly these):
  - The three names start with `QuickNote` on purpose: the API contract names a type by its short name alone, and the support desk already has a `NoteDto`. A second one silently replaced it in the contract.
  - `QuickNoteView(UUID id, BigDecimal amount, String words, QuickNote.PaidWith paidWith, LocalDate noteDate, Instant createdAt, boolean removed)`; `removed` is true only in the answer to a save repeated after the note was removed
  - `QuickNotesPage(List<QuickNoteView> notes, BigDecimal total, long count)`
  - `QuickNoteSaveRequest(BigDecimal amount, String words, QuickNote.PaidWith paidWith, LocalDate noteDate, String idempotencyKey)`; `idempotencyKey` is ignored on an update
  - `GET /api/v1/notes` → `ApiResponse<QuickNotesPage>`; `POST /api/v1/notes` → `ApiResponse<QuickNoteView>`; `PUT /api/v1/notes/{id}` → `ApiResponse<QuickNoteView>`; `DELETE /api/v1/notes/{id}` → `ApiResponse<Void>`
  - `GET /api/v1/entitlements` names `QUICK_NOTES: true` in `features` while the switch is on, for every plan
- `QuickNoteService(QuickNoteStore notes, FeatureFlagService featureFlags, Clock clock)`: `QuickNotesPage list(UUID userId)`, `QuickNoteView create(UUID userId, QuickNoteSaveRequest request)`, `QuickNoteView update(UUID userId, UUID id, QuickNoteSaveRequest request)`, `void remove(UUID userId, UUID id)`.

Refusals, each an `ApiException` with this status and message:

| When | Status | Message |
|---|---|---|
| switch off (every path) | 404 | Quick notes are not available. |
| amount missing, ≤ 0, more than 2 decimals, or > 99999999.99 | 400 | Enter an amount between ₹0.01 and ₹9,99,99,999.99. |
| words longer than 140 after trimming | 400 | Keep the words to 140 characters. |
| paidWith missing | 400 | Choose bank or card, or cash. |
| noteDate missing, more than 366 days back, or more than 1 day ahead | 400 | Choose a date within the last year. |
| 1,000 live notes already (create only) | 409 | You have 1,000 notes. Remove some to add more. |
| id is not this person's live note (update); id is not this person's note at all (remove) | 404 | Note not found. |
| remove of a note this person already removed | 200 | (Undo pressed twice, or again after a lost answer) |
| update that leaves the date as it is, however old | 200 | (only a newly chosen date has to be within the last year) |
| `paidWith` given as a number or in small letters | 400 | The request body is missing or malformed. |

Words are trimmed, runs of whitespace become one space, and control characters are removed before the length check. `null` words become `""`. A blank `idempotencyKey` is treated as none.

- [ ] **Step 1: Write the failing unit tests** in `QuickNoteServiceTest` (mock `QuickNoteStore` and `FeatureFlagService`, fixed `Clock`):

```java
@ParameterizedTest @CsvSource({"0", "-1", "100000000.00", "1.234"}) void refusesAnAmountOutsideTheRange(String amount)
@Test void acceptsTheSmallestAndLargestAmount()        // 0.01 and 99999999.99
@Test void trimsAndCollapsesTheWords()                 // "  chai   tapri \n" -> "chai tapri"
@Test void refuses141CharactersAndAccepts140()
@Test void acceptsADateOneDayAheadAnd366DaysBackAndRefusesOneDayPastEach()
@Test void refusesThe1001stNoteButARepeatOfAnEarlierSaveStillAnswers() // countLive == 1000: new key -> 409; a key that already has a row -> that row
@Test void everyPathAnswers404WhileTheSwitchIsOff()
@Test void updateAndRemoveOfSomeoneElsesNoteAnswer404()
@Test void aRepeatWhoseNoteWasRemovedAnswersWithThatNoteAndWritesNothing()
```

- [ ] **Step 2: Run; they fail to compile.** `./mvnw -q test -Dtest=QuickNoteServiceTest`

- [ ] **Step 3: Write `QuickNoteDto`, `QuickNoteService`, `QuickNoteController`** (the controller is the shape of `SubscriptionExitSurveyController`: `CurrentUser`, `ApiResponse.ok`). `create` looks the key up before the 1,000 check, so a repeat is never refused by the limit. No method logs a request body.

- [ ] **Step 4: Change `EntitlementController.mine()`** so it builds one copy of the features map and adds each switch-driven name on its own: `FYN_ANSWERS` under today's condition, unchanged, and `QUICK_NOTES` whenever `featureFlags.isEnabled(QuickNote.FLAG)`. Add two tests beside the existing ones: `namesQuickNotesForAFreePlanWhileItsSwitchIsOn`, `leavesQuickNotesOutWhileItsSwitchIsOff`; the existing `FYN_ANSWERS` tests must pass untouched.

- [ ] **Step 5: Write the failing request tests** in `QuickNoteIT extends AbstractIntegrationTest` (real requests with a signed-in test user, as `SubscriptionExitSurveyIT` does):

```java
@Test void savedNoteComesBackInTheListWithTotalAndCount()   // POST 250.00 "chai" BANK -> GET: notes[0], total 250.00, count 1
@Test void repeatedKeyReturnsTheSameNote()                  // two POSTs, same key -> same id, GET count 1
@Test void twoSavesAtOnceMakeOneNote()                      // CyclicBarrier, 2 threads, same key -> both 200, same id, one row
@Test void repeatAfterRemoveDoesNotBringItBack()            // POST k, DELETE, POST k -> 200, GET count 0
@Test void changedNoteShowsItsNewAmountWordsDateAndKind()
@Test void removedNoteLeavesTheListAndTheTotal()
@Test void aSignedOutRequestIsRefused()                     // 401 on all four paths
@Test void switchOffAnswers404AndKeepsTheRows()             // flip the flag row, expect 404, row still in the table; restore the flag in @AfterEach
```

- [ ] **Step 6: Run both test classes; all pass.** `./mvnw -q test -Dtest=QuickNoteServiceTest` then `./mvnw -q test -Dtest=QuickNoteIT`.

- [ ] **Step 7: Commit.** `feat(backend): save, list, change and remove quick notes`

### Task 3: nothing else may read a note

**Files:**
- Test: `backend/src/test/java/com/finora/notes/QuickNoteIsolationTest.java`
- Test: `backend/src/test/java/com/finora/notes/QuickNoteMoneyUnchangedIT.java`
- Test: `backend/src/test/java/com/finora/security/crossuser/QuickNoteCrossUserIT.java`

**Interfaces:** Consumes Tasks 1 and 2. Produces nothing later tasks call.

- [ ] **Step 1: Write `QuickNoteIsolationTest`** (a source scan, no Spring). It walks `backend/src/main/java` and `backend/src/main/resources` and collects every file whose text contains `quick_notes`, `QuickNote` or `QUICK_NOTES`. The set must equal exactly:

```
entity/QuickNote.java
repository/QuickNoteStore.java
notes/QuickNoteDto.java
notes/QuickNoteService.java
notes/QuickNoteController.java
controller/EntitlementController.java
service/DataExportService.java
dto/DataExportDto.java
service/AccountPurgeSweepService.java
db/migration/V402__quick_notes.sql
```

The failure message says: "Quick notes are not payments. A file that adds up money must not read them. If this file is part of the notes feature, add it here." (The three export and purge files join in Task 4; until then the test lists only the first six and the migration.)

- [ ] **Step 2: Write `QuickNoteMoneyUnchangedIT`.** One test user with one account whose `current_balance` is set to a known value and three imported-style transactions. Read, before: the account row's balance, the user's transaction count, and the JSON of `GET /api/v1/dashboard/summary` (use the dashboard path the phone calls; find it in `mobile/src/api/endpoints.ts`). Save three notes (two `BANK`, one `CASH`). Read the same three things again. `void threeNotesChangeNoBalanceNoPaymentCountAndNoDashboardFigure()` asserts all three are equal, byte for byte for the JSON after dropping any field named like a timestamp.

- [ ] **Step 3: Write `QuickNoteCrossUserIT extends CrossUserRefusalSupport`** in the shape of `GoalCrossUserIT`: the owner saves a note with words `"Owner note " + UUID`; `anotherCustomerCannotChangeTheNote` (PUT), `anotherCustomerCannotRemoveTheNote` (DELETE), `anotherCustomerDoesNotSeeTheNoteInTheirList` (GET body must not contain the owner's words), each with `assertRefused(..., ownersWords)` and the matching `assertReached` for the owner.

- [ ] **Step 4: Run all three; all pass** (they test code that already exists, so they pass at once; prove each can fail: add `// quick_notes` to `transactions/TransactionService.java`, run the scan, see it fail, remove the line).

- [ ] **Step 5: Commit.** `test(backend): keep quick notes out of every total`

### Task 4: data download and account deletion

**Files:**
- Modify: `backend/src/main/java/com/finora/dto/DataExportDto.java` (beside `SubscriptionExitSurveyExportDto`, line ~555)
- Modify: `backend/src/main/java/com/finora/service/DataExportService.java` (the four places `exitSurveysOf` / `subscription_exit_feedback.json` / `ExportBundle` appear: lines ~900, ~921-931, ~1029, ~1185, ~1312)
- Modify: `backend/src/main/java/com/finora/service/AccountPurgeSweepService.java` (setter at ~385-390, purge line at ~1123)
- Modify tests: `DataExportServiceTest.java` (constructor call ~1297, map at ~2094, scan pattern at ~2183 needs no change), `DataExportServiceIT.java`, `AccountPurgeSweepServiceIT.java` (~252, ~332, ~475)
- Modify: `QuickNoteIsolationTest.java` (add the three files)

**Interfaces:**
- Consumes: `QuickNoteStore.findByUserId`, `hardDeleteByUserId`.
- Produces: `DataExportDto.QuickNoteExportDto(UUID id, BigDecimal amount, String words, String paidWith, LocalDate noteDate, Instant createdAt)` with `static QuickNoteExportDto from(QuickNote n)`; a file `quick_notes.json` in the download; `ExportBundle.quickNotes()`.

Manifest text, exact: "Notes you typed with Quick note: the amount, your words, bank or cash, and the date. Notes are not payments and are not part of any total."

- [ ] **Step 1: Write the failing tests.** `DataExportServiceIT.exportIncludesQuickNotes()` (insert one live and one removed note; `quick_notes.json` holds only the live one, with its words). `AccountPurgeSweepServiceIT.purgeDeletesQuickNotes()` (one live, one removed; after the purge no row for that user in `quick_notes`). Add `Map.entry("quickNoteStore.hardDeleteByUserId", "quick_notes.json")` to `everyPurgedTableIsExportedOrListedAsExcluded`.
- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Wire the download and the purge**, each a copy of how `subscriptionExitSurveyStore` is wired in the same file (the optional setter, the null check, the list, the manifest entry, the bundle field).
- [ ] **Step 4: Run** `DataExportServiceTest`, `DataExportServiceIT`, `AccountPurgeSweepServiceIT`, `AccountDeletionTableCoverageIT`, `QuickNoteIsolationTest`; all pass. `AccountDeletionTableCoverageIT` needs no edit: it passes once the purge names the table, and fails if it does not.
- [ ] **Step 5: Commit.** `feat(backend): put quick notes in the data download and the account purge`

### Task 5: contract files, full check, pull request

**Files:**
- Modify (generated): `backend/openapi/openapi.json`, `frontend/src/api/generated-types.ts`, `mobile/src/api/generated-types.ts`, `admin-portal/src/api/generated-types.ts`

- [ ] **Step 1: Regenerate the contract**, as `docs/engineering/openapi-contracts.md` says: local Postgres up, `./mvnw -DskipTests package`, `./scripts/generate-openapi-spec.sh` with the `DB_*` values that file gives, then `npm run generate:types` in `frontend`, `mobile` and `admin-portal` (Node 22). The diff must add only the notes paths and schemas. CI's `openapi-contract-check` blocks a stale file.
- [ ] **Step 2: Run everything for the backend.** Commit first, then `./mvnw clean verify` (the full run, about ten minutes; `clean` because a stale class can hide a failure; never commit backend files while it runs, the commit hook recompiles under it). Expected: build success, every `*IT` run. Then copy the built jar to the scratchpad, start it from there against a throwaway local Postgres, and try the paths by hand with a test user: save, repeat the save with the same key, list, change, remove, repeat the save again; flip the switch off in the local database and see 404.
- [ ] **Step 3: Reread the diff** against the spec's rules 1, 2, 3 and 8 and this plan's refusal table. Fix what is found; rerun Step 2.
- [ ] **Step 4: Check visibility, commit, push, open the pull request.** `gh repo view --json visibility`; `git commit -m "chore(backend): regenerate the API contract for quick notes" && git push -u origin worktree-quick-note`; `gh pr create`. The description says: server only, nothing visible to customers until the phone build; migration `V402`; the switch is on; how to switch off (admin Settings, `QUICK_NOTES`). Bind the pull request with the app's PR tools and read its CI. Do not merge.
- [ ] **Step 5: After Sid merges:** `gh pr view <n> --json state,mergedAt,headRefOid` against `git log -1`; `git ls-tree -r --name-only origin/main | grep V402__quick_notes`; check the deploy applied the migration (Railway deploy log line for `V402`), and that `GET /api/v1/entitlements` for a test account names `QUICK_NOTES`.

---

# Pull request 2: phone, the link, one website redirect

Fresh worktree from `origin/main` after PR 1 is merged and deployed (`EnterWorktree`, name `quick-note-phone`). Root `npm ci`, then `npm ci` in `mobile` and in `frontend`, all with Node 22. Read the Expo 58 pages named in Global Constraints before the first phone file.

### Task 6: reading the typed line, the draft, the server calls

**Files:**
- Create: `mobile/src/lib/quickNote.ts`, `mobile/src/lib/quickNote.test.ts`
- Create: `mobile/src/lib/quickNoteDraft.ts`, `mobile/src/lib/quickNoteDraft.test.ts`
- Create: `mobile/src/api/quickNotes.test.ts`
- Modify: `mobile/src/api/endpoints.ts` (beside `exitSurveyApi`, ~3215), `mobile/src/context/AuthContext.tsx` (`clearLocalState`)

**Interfaces (produced):**

```ts
// lib/quickNote.ts
export const NOTE_MAX_AMOUNT = 99999999.99;
export const NOTE_MAX_WORDS = 140;
export type PaidWith = 'BANK' | 'CASH';
/** null when the line has no usable amount. */
export function parseNoteLine(text: string): { amount: number; words: string } | null;
/** Up to `limit` distinct words lines, most used first, newest first on a tie; never ''. */
export function wordsUsedBefore(notes: readonly QuickNote[], limit?: number): string[];   // default 6
/** "in 1 note, outside your proven total" / "in 3 notes, outside your proven total" */
export function notesTotalLine(count: number): string;
/** The phone's own date as "2026-12-31". */
export function todayForNote(now?: Date): string;

// lib/quickNoteDraft.ts  (safeStorage key 'quick_note_draft'; keeps at most DRAFT_MAX_TEXT = 500 units of text)
export async function loadDraft(): Promise<{ text: string; paidWith: PaidWith } | null>;
export async function saveDraft(text: string, paidWith: PaidWith): Promise<void>;  // blank text removes it
export async function clearDraft(): Promise<void>;

// api/endpoints.ts
export type PaidWith = 'BANK' | 'CASH';   // lib/quickNote.ts re-exports it
export interface QuickNote { id: string; amount: number; words: string; paidWith: PaidWith; noteDate: string; createdAt: string; removed: boolean }
export interface QuickNotesPage { notes: QuickNote[]; total: number; count: number }
export interface QuickNoteSave { amount: number; words: string; paidWith: PaidWith; noteDate: string; idempotencyKey?: string }
export const notesApi = {
  list: () => Promise<QuickNotesPage>, create: (body: QuickNoteSave) => Promise<QuickNote>,
  update: (id: string, body: QuickNoteSave) => Promise<QuickNote>, remove: (id: string) => Promise<void>,
};
```

`parseNoteLine` rule: the first run that matches `\d+(?:,\d+)*(?:\.\d+)?` is the amount, commas dropped. Null when there is no such run, the value is 0, it is above `NOTE_MAX_AMOUNT`, or it has more than two decimals. The words are the rest of the line with that run cut out, a `₹`, `rs` or `inr` (any case, with or without a point) beside the number removed, whitespace collapsed, trimmed, cut to 140 characters counted as the server counts them.

Added while building, each with tests (the spec's rule left these open, and each one is a wrong amount or stray words otherwise):

- **A `k` straight after the number is thousands** (`2k rent` is 2,000; `2kg atta` and `2 k rent` are 2). Saved as 2 it would be an amount nobody typed.
- **A comma that is not a thousands comma means no amount** (`12,5 tea`, `1,2000 x`). Groups of three (`250,000`) and the Indian way (`1,20,000`) are read. It could be twelve and a half or 125, and the phone does not guess.
- **A decimal point that opens the line or follows a space belongs to the number** (`.5 toffee` is 0.50). One after a letter does not (`Rs.250` is 250).
- **`/-` after the number, and punctuation left beside the number, are not words** (`500/- auto`, `250, chai`, `chai - 250`, `-250 chai`). Punctuation that belongs to a word stays (`250 .net course`, `co. 250`).
- **A rupee mark inside a word stays** (`bars 250`, `250 rsvp dinner`).
- Trailing zeros are not extra decimals (`250.000` is 250).

The draft is cleared in `clearLocalState`, which runs at sign-out and when a session expires, so the next person on the phone is never offered it. The test for the date does not set a time zone: inside Jest that does not reach the clock, so it passes a stand-in clock instead.

- [ ] **Step 1: Write the failing tests.**

```ts
it.each([
  ['250 chai', 250, 'chai'], ['chai 250', 250, 'chai'], ['₹1,200 petrol', 1200, 'petrol'],
  ['1,20,000 rent', 120000, 'rent'], ['Rs. 80 auto', 80, 'auto'], ['12.5 tea', 12.5, 'tea'],
  ['250', 250, ''], ['2 samosa 30', 2, 'samosa 30'], ['  40   bus   pass ', 40, 'bus pass'],
])('reads %s', (line, amount, words) => expect(parseNoteLine(line)).toEqual({ amount, words }));
it.each(['', 'tea', '0 tea', '0.00', '250.999 x', '100000000 x', '१२० chai'])('refuses %s', (line) =>
  expect(parseNoteLine(line)).toBeNull());
it('cuts the words to 140 characters');   // for a line read back; the typing screen refuses a longer line (review of 1 January 2027, Task 10)
it('lists words used before, most used first, without blanks or repeats');
it('says "in 1 note" and "in 3 notes"');
it('uses the phone\'s own date, not UTC, just after midnight in India');   // new Date('2026-12-31T19:00:00Z') in Asia/Kolkata -> '2027-01-01'
// quickNoteDraft.test.ts (mock safeStorage)
it('gives back what was saved'); it('removes the draft when the text is blank');
it('returns null for stored text that is not a draft');   // corrupt JSON
```

- [ ] **Step 2: Run; they fail.** `cd mobile && npx node@22 node_modules/.bin/jest src/lib/quickNote`
- [ ] **Step 3: Write the two modules and `notesApi`.** Call `clearDraft()` in `clearLocalState` in `AuthContext.tsx` (beside `forgetDashboardSwitch`), with a test for sign-out and one for an expired session.
- [ ] **Step 4: Run; all pass. Commit.** `feat(mobile): read a typed note line and keep a draft`

### Task 7: the typing screen

**Files:**
- Create: `mobile/src/components/notes/useQuickNotes.ts`, `mobile/src/components/notes/useQuickNotes.test.tsx`
- Create: `mobile/src/screens/QuickNoteScreen.tsx`, `mobile/src/screens/QuickNoteScreen.test.tsx`
- Modify: `mobile/src/navigation/types.ts` (`OverTabsParamList`), `mobile/src/navigation/AppTabs.tsx:187-194`, `mobile/src/navigation/AppTabs.test.tsx` (what opens over the tabs, and that no screen is a sheet of the phone), `mobile/src/navigation/tabBarSpace.guard.test.ts` (count and `overTabs` list), `mobile/src/lib/quickNote.ts` (`noteAmountLabel`), `mobile/src/lib/quickNoteDraft.ts` and its test (the lines that are not notes yet)

**Interfaces:**
- Consumes: Task 6.
- Produces:

```ts
// navigation/types.ts
export type OverTabsParamList = { Tabs: undefined; Fyn: ...unchanged; QuickNote: { nonce: number } | undefined };
// components/notes/useQuickNotes.ts
export const NOTES_QUERY_KEY = ['quick-notes'] as const;
export function useQuickNotesOn(): { on: boolean; known: boolean };   // entitlements features.QUICK_NOTES === true, same query key as useFynOn; known only once the server has answered
// lib/quickNote.ts
export function noteAmountLabel(amount: number): string;                // "₹250", "₹1,20,000", "₹12.50": never rounded to the rupee
export function useNotes(enabled: boolean): UseQueryResult<QuickNotesPage>;
export function useOpenQuickNote(): () => void;                        // navigation.navigate('QuickNote', { nonce: Date.now() })
// lib/quickNoteDraft.ts: lines that have left the box and are not notes yet, each in a place of its own in the phone's encrypted store
export const UNSENT_MAX = 3;
export interface UnsentNote { key: string; line: string; paidWith: PaidWith; noteDate: string }
export function loadUnsent(): Promise<UnsentNote[]>;                    // oldest first; anything stored that is not such a line is left out
export function saveUnsent(lines: UnsentNote[]): Promise<void>;         // keeps these and forgets any other; room for twice UNSENT_MAX, because a line saved as the screen opens, before the kept ones are read, is not counted against them
export function forgetUnsent(key: string): Promise<void>;               // only ever takes away, so it is safe after the screen has closed
// clearDraft() now forgets these too (sign-out); saveDraft('') forgets only the half-typed line
// Since 2 January 2027 saveUnsent is gone: keepUnsent(line, inPlaceOf?) keeps one line and leaves every other as it is, because two
// boxes can hold lines at once (docs/superpowers/specs/2027-01-02-note-without-unlock-design.md, section 10).
```

What the screen does (the look is the mock-up's "Typing" board; glass and type come from `mobile/src/theme`, no new colours):

- Header "Quick note" and one button on its right: a close mark (label "Close") until something is saved in this visit, the word "Done" after. Both close the screen.
- One box (the app's own `components/TextInput`, never React Native's: see the iOS line-height note in its file). Placeholder `250 chai`, at most 500 characters (what the draft keeps). Above it, as on the mock-up, the amount large (`noteAmountLabel`) with the words and "Today"; nothing while the line has no amount.
- Word buttons from `wordsUsedBefore(notes)` (label "Add chai"); a press appends the word to the line, unless the line would pass 500 characters.
- Two choices, "Bank or card" (chosen) and "Cash", as radio buttons for a screen reader.
- "Save note", disabled while `parseNoteLine` is null. Return in the box does the same and keeps the keyboard up. A save reads the box and the choice as they are at that instant, not as last drawn: on a busy phone the last letters and Return arrive together.
- At the press: the box empties, the choice goes back to "Bank or card", and the line shows in a row "Saving ₹250 chai" until the server answers. The box is emptied at the press and not at the answer because the next line is often begun before the answer; emptied later, it would land on the end of this one. Lines go to the server one after another, in the order they were typed, each under a new key (`newIdempotencyKey`) and dated the day it was typed.
- A phone will not let the app change the box while newer key presses are still on their way to it, so the emptying can be lost to a key pressed in the same instant. The box then reports what it held with the new letters on its end, one more with each key. The screen reads that, and only that, as the new letters alone and asks the box again, until the phone takes the change (`typedIn` in the screen; seen on an iPhone simulator with three lines typed without a pause).
- From the press until the server has it, the line is also kept on the phone (`saveUnsent`), with its key, how it was paid and its day. No more than three lines may wait at once (`UNSENT_MAX`): a fourth stays in the box with "Not saved. Your note is still here. The notes above go first."
- On success: the row goes, the line is forgotten on the phone (`forgetUnsent`, also when the screen has closed meanwhile), `['quick-notes']` is invalidated, a success haptic from `lib/haptics`, a line "Saved ₹250 chai" with "Undo" (the last two saves of this visit), and the screen reader is told "Saved ₹250 chai".
- "Undo" (label "Undo ₹250 chai", so two of them can be told apart) removes that note (`notesApi.remove`) and takes its line away; if the box is empty the text and its choice go back into it. A second press while the first is on its way sends nothing, and a 404 counts as undone. If it fails: "Not removed. Try again."
- If the save answer has `removed: true` (a line sent again after its note was removed somewhere else), nothing is shown and nothing waits: the person took that note away.
- On failure: the row turns into "Not saved ₹250 chai" with "Try again" and "Edit", and "Not saved. Your note is still here. Try again." shows under the box and is read out. The line does not go back into the box, where the next line may already be. When the server refused with a reason of its own (a 4xx, such as the 1,000-note limit), the message is "Not saved. " and that reason. "Try again" sends the same line under the same key, so it is the same save. "Edit" (only while the box is empty) puts the line back into the box as it was paid and takes the row away; saved again unchanged it keeps its key and its day, and changed in any way it is a note about today that still goes under the key it had (changed by the review of 1 January 2027, see Task 10; before that it was a new save). A 404 means quick notes were switched off since the screen opened: the plan is read again and the screen closes, with the line still kept on the phone.
- On opening, lines kept from an earlier visit are sent again under their own keys and days, without being read out if they fail again; a kept line that no longer reads as a note is dropped.
- Every change to the line or the choice is written to the draft, one write after another, and nothing is written before the stored draft has been read or after the screen has gone; on opening, a stored draft is put back unless the person is already typing.
- The box takes focus on opening (and again when the screen is opened while already open), but not while `useAppCovered()` is true; it takes focus when the cover lifts, and gives it up when the cover comes down, so a PIN is never typed into the box.
- `usePreventScreenCapture()` (it shows amounts).
- When `useQuickNotesOn()` is known and off, the screen calls `navigation.goBack()` and draws nothing. While it is not known (still loading, or no signal) the box is there: the line is at least kept as the draft.
- A footer line "A note, not a payment. Your totals do not change." The text button "See all" (closes this screen and opens `Notes`) is added in Task 8, and on iPhone only "Open this faster" (opens `QuickNoteShortcut`) in Task 9: each button arrives with the screen it opens, so no build has a button that leads nowhere. Nothing in the app opens this screen until Task 8.
- Only what is above the box scrolls (the read-out, the saved and waiting rows, the two choices, the word buttons, which sit in one sideways row that must not stretch). The box, "Save note" and the footer line stay put just above the keyboard: in one scrolling page a very large text size pushed the box under the keyboard. When the scrolling part does not fit, its end is shown. The title, the big amount and the footer line grow no further than the app's big-text limit. The screen calls `useTabBarSpace()` (0 over the tabs) and joins the guard's `overTabs` list, as `FynScreen` does.

- [ ] **Step 1: Write the failing tests** in `QuickNoteScreen.test.tsx` (mock `notesApi`, `entitlementsApi`, `safeStorage`; fake timers where a save resolves):

```tsx
it('cannot save a line with no amount');                       // 'tea' -> Save note disabled, create not called on Return
it('saves the amount, the words, bank by default, and today'); // create called with { amount: 250, words: 'chai', paidWith: 'BANK', noteDate: todayForNote(), idempotencyKey: expect.any(String) }
it('saves as cash after one tap on Cash');
it('saves on Return and stays on the screen with an empty box');
it('shows "Saved ₹250 chai" and Undo, and Undo removes the note and gives the line back');
it('a second press while saving sends nothing');               // one create call
it('keeps the line in a row of its own and says so, and Try again is the same save');
it('empties the box at the press and shows the note as on its way until the server answers');
it('keeps only the new letters when the box could not be emptied in time');
it('sends a kept line again on opening, under its own key, as it was paid and dated the day it was typed');
it('keeps the box and its button out of the part that scrolls');
it('offers back a half-typed line');                           // loadDraft -> box shows it
it('adds a word used before with one tap');
it('does not focus the box while the lock covers the app');    // AppCoveredProvider value={true}
it('closes itself when quick notes are off');
```

- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Write `useQuickNotes.ts` and `QuickNoteScreen.tsx`; register `<OverTabs.Screen name="QuickNote" component={QuickNoteScreen} options={{ title: 'Quick note', animation: 'slide_from_bottom' }} />`.** It rises from the bottom like a sheet but is an ordinary page of the stack, and must stay one. Ruling, 31 December 2026: the plan first said `presentation: 'modal'`; on an iPhone simulator that sheet stayed readable, with a working Close button, above the lock screen after the app had been in the background for more than a minute, because the phone gives such a sheet a window of its own and the lock is a view inside the app's. `AppTabs.test.tsx` now refuses any screen registered with a presentation other than a plain page.
- [ ] **Step 4: Update `tabBarSpace.guard.test.ts`:** the reachable-screen count rises by one here (41 → 42) and `screens/QuickNoteScreen.tsx` joins `overTabs`.
- [ ] **Step 5: Run the screen's tests, the guard, `lib/observe.test.ts` and `navigation/fynOverTabs.integration.test.tsx`; all pass. Commit.** `feat(mobile): type and save a quick note`

### Task 8: the notes list, changing and removing, the dashboard card

**Files:**
- Create: `mobile/src/screens/NotesScreen.tsx`, `NotesScreen.test.tsx`
- Create: `mobile/src/components/notes/NoteEditSheet.tsx`, `NoteEditSheet.test.tsx`
- Create: `mobile/src/components/notes/NotesCard.tsx`, `NotesCard.test.tsx`
- Create: `mobile/src/components/notes/PaidWithChoice.tsx` (the "Bank or card" / "Cash" pair, taken out of the typing screen so the sheet uses the same one), `mobile/src/components/notes/noteRefusal.ts` (the server's reason for a refusal, taken out of the typing screen for the same reason)
- Modify: `mobile/src/navigation/types.ts` (`MoreStackParamList.Notes: undefined`), `mobile/src/navigation/AppTabs.tsx` (More stack), `mobile/src/screens/MoneyFlowScreen.tsx`, `mobile/src/screens/ClassicDashboardScreen.tsx`, `mobile/src/screens/QuickNoteScreen.tsx` ("See all"), `mobile/src/components/notes/useQuickNotes.ts` (`failed`), `mobile/src/lib/quickNote.ts` (`paidWithLabel`, `readNoteAmount`, `noteWordsFit`, `noteDayLabel`, `notesByDay`), `tabBarSpace.guard.test.ts` (42 → 43), `fynOverTabs.integration.test.tsx`

**Interfaces:** Consumes Tasks 6 and 7. Produces the `Notes` route and `<NotesCard />` (no props; draws nothing unless the switch is on and `count > 0`).

- `NotesScreen`: title "Your notes"; the total large with `notesTotalLine(count)` under it; notes grouped by day ("Today", "Yesterday", then the date) in a `TabSectionList` with `useTabBarSpace()`; each row has the amount in plain ink, the words (or "No words"), and "Bank or card" or "Cash"; every row has a dashed edge (nothing is proven in step 1). Loading: the app's skeleton rows. Failure: "Couldn't load your notes." with "Try again". Empty: "No notes yet. Type one the moment you pay." with a button "Write a note" (`useOpenQuickNote`). A button "Write a note" in the header when there are notes. `usePreventScreenCapture()`.
- A row opens `NoteEditSheet` (an `AppModal`; no second modal opened while its parent is closing, see `NESTED_MODAL_DISMISS_MS`): amount, words, the date through the app's `DateField` (no later than today, no earlier than 366 days back), the two choices, "Save changes", and "Remove note", which asks through `appAlert` "Remove this note?" with "Remove" and "Keep".
- `QuickNoteScreen` gains its text button "See all" under the footer line, with the box and outside the part that scrolls. It opens `Notes` with `navigation.navigate('More', { screen: 'Notes', initial: false })` and calls no `goBack()`: the typing screen sits over the tabs, and opening a page inside a tab closes it (`fynOverTabs.integration.test.tsx` proves this on the real routers, with the More menu left under the page). It is shown only when there is a note to see: the server's count is above 0, or a note was saved in this visit. Tests: `describe('"See all"')` in `QuickNoteScreen.test.tsx`. The card below is also the first thing in the app that opens the typing screen, through `useOpenQuickNote()`.
- `NotesCard`: "Your notes", the total in plain ink, `notesTotalLine(count)`, inside a dashed edge. It holds two buttons side by side, never one inside the other: the body opens `Notes` (label "Your notes, ₹450 in 3 notes, outside your proven total"), and a round plus, "Write a note", opens the typing screen. It draws nothing while quick notes are off (even with notes kept from an earlier visit), while the notes are on their way, when they could not be read, and when there are none.
- `useQuickNotesOn()` also returns `failed`: the plan could not be read and there is no earlier answer. The list needs it to say "Couldn't load your notes." instead of waiting for ever; "Try again" then reads the plan again, and the notes once the plan says quick notes are on.
- The sheet, as built: header "Change note"; the amount in a box of its own, read by the rules of the typed line (`readNoteAmount`: "1,300", "12.5", "2k"); "Enter an amount above 0, with at most two decimals." once something is typed that cannot be saved; "Use 140 characters or fewer." for long words; the date offers today back to 366 days, and also the note's own day when that is older; "Save changes" closes without a server call when nothing was changed; one change at a time, and no way out of the sheet while one is on its way; a refusal shows "Not saved." and the server's reason, anything else "Not saved. Try again."; a 404 has the plan and the notes read again; "Remove note" asks "Remove this note?" / "This cannot be undone." with "Keep" and "Remove"; a note the server no longer has counts as removed; a failed remove says "Not removed. Try again.". Error reports carry `quick-note:change` or `quick-note:remove`, a code and a duration, never the note.

- Seen on an iPhone simulator against a local server (31 December 2026), and changed, each with a test written first:
  - The Home card's dashed edge is a frame of its own inside the card (`notes-card-edge`). On an iPhone the card is a glass panel of the phone's, and a dashed border set on it was not drawn at all.
  - The sheet's room for the phone's clock belongs to the dimmed page above it (`minHeight` on the "Close" area), not a gap over the sheet: as a gap it left a band of the page with no dimming.
  - While the keyboard is up the sheet keeps no room for the phone's own edge, which is under the keyboard; with it, "Remove note" was half out of sight.
  - `DateField` takes `required`: a date that is always set offers no "Clear". The sheet passes it, since a note always has a day.
  - Pulling Home down reads the notes again, on both versions of Home. Notes are not part of the change stamp, so this is how a note written on another phone reaches the card.
  - A row's amount keeps to 55% of the row, on one line, shrunk to fit. With the phone's text set large a long amount otherwise left the words a sliver.
- Looked at there and found right: the card (light, dark, large text) and both of its buttons; the list's day groups, dashed rows, a long line of words on two lines, "No words"; the sheet opening on the note, the keyboard, a changed amount saved and the total following it, the date picker, "Remove note" asking over the sheet, "Keep", "Remove"; "Write a note"; saving a note and "See all" closing the typing screen with the More menu under the list; the empty list; pull to refresh on the list; the largest amount a note can hold at large text. Not looked at: Android, a real phone, a screen reader reading it aloud, the smallest iPhone, the refusal and no-signal messages (tests only).

- [ ] **Step 1: Write the failing tests.**

```tsx
// NotesScreen.test.tsx
it('shows the total and "in 3 notes, outside your proven total"');
it('groups notes under Today, Yesterday and a date');
it('labels a cash note "Cash" and a bank note "Bank or card", and never says "Waiting"');
it('shows the empty state with a way to write a note');
it('shows a retry when loading fails, and retry loads the notes');
it('draws nothing but goes back when quick notes are off');
// NoteEditSheet.test.tsx
it('saves a changed amount, words, date and kind');            // update called with the four values
it('cannot save an amount of 0 or words past 140 characters');
it('removes the note only after "Remove" is chosen');
it('shows the server\'s message when a change is refused');
// NotesCard.test.tsx
it('is not drawn with no notes'); it('is not drawn while quick notes are off');
it('shows the total and opens the notes list');
```

- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Write the three files and register `Notes` in the More stack** (`options={{ title: '' }}`, as `People` has). Mount `<NotesCard />` in both dashboards, below the money figures and above the transactions list; in `MoneyFlowScreen` and `ClassicDashboardScreen` it must sit outside every block that computes or shows a proven total. As built: in `MoneyFlowScreen` between the notices and the month's transactions; in `ClassicDashboardScreen` after the financial note card and before "Recent Transactions". Each dashboard's own test file checks the card is there with notes, absent without, and that no other figure on the page moves.
- [ ] **Step 4: Run the three test files, `MoneyFlowScreen.test.tsx`, `ClassicDashboardScreen`'s tests and the guard; all pass. Commit.** `feat(mobile): see, change and remove quick notes`

### Task 9: the link, the quick-actions tile, the Back Tap page, the website redirect

**Files:**
- Modify: `mobile/appLinks.config.js` (`APP_LINK_EXACT_PATHS` gains `'/app/note'`), `frontend/public/.well-known/apple-app-site-association` (one component `{ "/": "/app/note" }`, placed after `/app/settings`)
- Modify: `mobile/src/navigation/useAppPathDeepLink.ts`, `useAppPathDeepLink.test.ts`, `useAppPathDeepLink.integration.test.tsx`, `mobile/src/navigation/types.ts` (`RootParamList`)
- Modify: `mobile/src/components/dashboard/QuickActionSheet.tsx` and its test, `mobile/src/navigation/AppTabs.tsx:282-292`
- Create: `mobile/src/screens/QuickNoteShortcutScreen.tsx`, `QuickNoteShortcutScreen.test.tsx`; register `QuickNoteShortcut: undefined` in the More stack; guard count 43 → 44
- Modify: `frontend/src/App.tsx` (one route beside line 236), and the test file that covers the `/app/imports/new` redirect
- Modify: `scripts/check-nav-tracking-coverage.py` only if it flags the new lines (an arrival from outside the app is one of its two allowed exclusions)

**Interfaces:**
- Consumes: `OverTabsParamList.QuickNote`, `useOpenQuickNote`, `useQuickNotesOn`.
- Produces:
  - `AppPathTarget` gains `| { screen: 'QuickNote' }`; `parseAppPathDeepLink` returns it for the path `/app/note` exactly (not `/app/note/x`).
  - `RootParamList = AuthStackParamList & AppTabParamList & Pick<OverTabsParamList, 'QuickNote'>`.
  - `QuickActionSheet` prop `onQuickNote?: () => void` (left out while the switch is off); `tilesFit(windowWidth: number, fontScale: number, count: number): boolean`.
  - `QuickNoteScreen` gains, on iPhone only, its text button "Open this faster", which opens `QuickNoteShortcut`. Tests in `QuickNoteScreen.test.tsx`: shown on iPhone, absent on Android. The link opens the typing screen with no screen under it to go back to only if the tabs are missing, which cannot happen (`Tabs` is always the first route over the tabs); the test for the link checks that Close still lands on a tab.
  - `QUICK_NOTE_APP_LINK: string` exported from `QuickNoteShortcutScreen.tsx`, built with `Linking.createURL('app/note')` from `expo-linking` (confirm on the Expo 58 linking page what it returns in a store build and in a dev build; the expected values are `finora://app/note` and `finora-dev://app/note`).

- As built (31 December 2026), where it differs from the lines above or adds to them:
  - The page exports a function, `quickNoteAppLink(): string`, not the constant `QUICK_NOTE_APP_LINK`. `Linking.createURL` throws when it cannot read the app's settings, and this file is loaded with the tabs, so a throw at load would take the whole app down. The function checks what it gets with the app's own link reader (`parseAppPathDeepLink`) and falls back to `finora://app/note`. If the fallback is ever wrong the page shows a link that opens nothing, which is why the check is there.
  - The https forms and a trailing slash also open the typing screen (`https://app.fynora.net/app/note/`), since `parseAppLink` already strips the slash.
  - `tilesFit` takes the count but does not cap the text scale; the behaviour for three tiles is what it was.
  - "Open this faster" is always shown on an iPhone, beside "See all" in one row (`quick-note-links`) that wraps at large text.
  - The Back Tap page shows the link as text that can be selected, under step 1 with the "Copy link" button, and says "Not copied. Press and hold the link to copy it." when the phone refuses the copy.
  - `docs/engineering/mobile/mobile-setup.md` lists `/app/note` among the claimed paths (and `/pass`, which was missing), and says neither is emailed.
  - `scripts/check-nav-tracking-coverage.py` needed no change.
- Found on an iPhone simulator against a local server (31 December 2026), each traced with a temporary print before any change, then fixed with a test written first:
  - **A link sent before sign-in was lost.** The app lock draws "Set a PIN" instead of the app, so the navigator and the hook holding the link were unmounted; after setup the app opened on Home. The same was true of every emailed link this hook handles, and a link that arrived while only the lock screen of a closed app was showing had no listener at all. `useAppPathLinkInbox(signedIn)` now keeps the waiting link above the lock: `App.tsx` mounts it inside `AuthProvider` and before `AppLockGate`. It listens only while no navigator does, keeps the newest link, drops it at sign-out (five wrong PINs sign out with no navigator there), and a link that came in behind the lock wins over the older link the app was opened with. The other link hooks (email change, referral, a shared file) were not changed and were not checked for the same loss.
  - **The keyboard came up over the lock's number pad.** The Shortcut's link reaches the app a moment before the app decides to lock. The typing screen opened and took the keyboard, the lock put it away, and about a tenth of a second later the box had the keyboard again with no call from the screen (what gives it back was not established; it is not the screen's own effect, which did not run). Under the lock the box is now not editable, and it hands the keyboard straight back if it is given it.
- Looked at there and found right: the link with the app open (over the open tab, one close returns to it), sent twice (one typing screen), sent during "Set a PIN" (opens after the PIN), with the app locked in the background (lock first, no keyboard, then the typing screen with the keyboard), and with only the lock screen of a just-started app showing; the tile first of three in one row, and in rows at the largest text; the Back Tap page in light, dark and the largest text, its last line clear of the tab bar; "Copy link" turning to "Copied" and back, and the phone's clipboard holding the link shown; "Open this faster" beside "See all". The installed development build's link is `finora://app/note`.
- Not seen there: four tiles in two rows of two (needs Ask Fyn, which needs the AI consent; tests only), the app started from nothing by the link itself (the development build starts through its own launcher), Android, a real phone, a screen reader reading aloud, and Back Tap itself.
- A development build shows a red banner, "The action 'NAVIGATE' ... was not handled by any navigator", for every `finora://app/...` link, the settings link included: the navigation container is given the `finora://` prefix with no screen map and tries the path as a screen name. It was there before this work, it is not shown in a store build, and it is left alone here.

- [ ] **Step 1: Write the failing tests.**

```ts
// useAppPathDeepLink.test.ts
it.each(['https://app.fynora.net/app/note', 'https://dev-app.fynora.net/app/note', 'finora://app/note', 'finora-dev://app/note',
         'https://app.fynora.net/app/note?x=1'])('opens the typing screen from both link forms: %s', (url) =>
  expect(parseAppPathDeepLink(url)).toEqual({ screen: 'QuickNote' }));
it('ignores anything deeper', () => expect(parseAppPathDeepLink('https://app.fynora.net/app/note/x')).toBeNull());
// useAppPathDeepLink.integration.test.tsx (the real router)
it('puts the typing screen over the tab that was open, and closing it shows that tab');
it('waits for sign-in and setup, then opens');     // ready false -> no navigation; ready true -> QuickNote
it('drops a waiting link at sign-out');
// QuickActionSheet test
it('shows Quick note first among the small tiles when given onQuickNote, and leaves it out otherwise');
it('keeps three tiles in one row and puts four in two rows of two');   // tilesFit(390, 1, 3) true; with 4, two rows each holding 2
it('falls back to full-width rows at large text, with four choices');
// QuickNoteShortcutScreen.test.tsx
it('copies the app link');                         // Clipboard.setStringAsync called with QUICK_NOTE_APP_LINK; "Copied" shown
it('lists the steps in order');
// frontend
it('sends /app/note to the dashboard');            // same assertion style as the /app/imports/new test
```

`appLinks.seam.test.ts` needs no edit and must pass: it fails unless the phone list and the website file agree.

- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: The link.** Add the path in both files. In `tryConsume`, a `QuickNote` target calls `navigationRef.navigate('QuickNote', { nonce: Date.now() })` with the comment "Untracked: a link enters from outside the app." Rewrite the function's doc comment to name the new link and who sends it (the person's own iPhone Shortcut, not an email).
- [ ] **Step 4: The tile.** In `QuickActionSheet`, "Quick note" (icon `create-outline`) is the first small tile; with four tiles the row wraps to two per row (each tile half the row minus the gap, not a percentage of the row: see the wrapping-row trap fixed in #3060). In `AppTabs`, `onQuickNote={notesOn.on ? openQuickNote : undefined}`.
- [ ] **Step 5: The Back Tap page** (`QuickNoteShortcutScreen`, title "Open Quick note faster", reached only on iPhone). Text, to be checked on a real iPhone before the store build (Task 10, Step 6):

  1. "Copy this link." with a button "Copy link" (shows "Copied" for two seconds).
  2. "Open the Shortcuts app. Tap +, then Add Action, and choose Open URLs."
  3. "Paste the link. Name the shortcut Fynora note."
  4. "Open Settings, then Accessibility, Touch, Back Tap. Choose Double Tap, then Fynora note."
  5. "Now tap the back of your iPhone twice to write a note."

  A last line: "Fynora still asks for your PIN or Face ID first." The page scrolls in a `TabScrollView` with `useTabBarSpace()`, as the guard requires of every page under the tabs.
- [ ] **Step 6: The website.** `<Route path="/app/note" element={<Navigate to="/app" replace />} />`, so the link is not a "page not found" on a phone without the app.
- [ ] **Step 7: Run** the changed tests, `appLinks.seam.test.ts`, `appLinks.selfOpen.test.ts`, `python3 scripts/check-nav-tracking-coverage.py`, `python3 scripts/check-nav-taxonomy-drift.py`, and the frontend test file; all pass. **Commit.** `feat(mobile): open quick note from a link and from quick actions`

### Task 10: check it for real, then the pull request

- [ ] **Step 1: Every automatic check, clean.** In `mobile`: `npm run typecheck`, `npm run lint`, `npm test`, `npx expo install --check`, `npx expo-doctor`. In `frontend`: `npm run lint`, `npm run build`, the test run. All with Node 22. Expected: no failure, no warning, no skipped suite that touches these files.
- [ ] **Step 2: iPhone simulator, against a local server** (a local test account; never production). Build and launch the dev build, then:
  - `xcrun simctl openurl booted "finora-dev://app/note"` with the app closed, in the background, and in front: the typing box opens each time, over the tab that was open.
  - With the app lock on: the same link shows the PIN pad first, with no keyboard over it; after the PIN the box has focus.
  - Signed out: the link opens sign-in; after signing in the box opens. Sign out before signing in: the link is forgotten.
  - Type `250 chai`, Return; `80 auto`, Cash, Save note; Undo the second; Done. The dashboard card shows ₹250 in 1 note; the dashboard's own money figures are the same as before the notes (note them down first).
  - Notes list: change the amount and date of the note, then remove it.
  - Kill the app with `12 te` typed; open the link: `12 te` is back.
  - Type three lines one after another without a pause (`45 samosa`, Return, `60 lassi`, Return, `15 pen`): two notes are saved whole and `15 pen` is in the box, nothing run together. Then stop the local server, save a line, and check the "Not saved" row: "Try again" with the server back saves it; "Edit" puts it back into an empty box. Save a line with the server stopped, kill the app, start the server, open the screen: the line saves itself.
  - Switch `QUICK_NOTES` off in the local database, reopen the app: no tile, no card, the link only opens the app.
  - Largest text size and the smallest iPhone in the simulator list: "Save note" is reachable above the keyboard, nothing is cut off. Dark look. VoiceOver labels read through the simulator's accessibility tree (each button has a name; the saved line is announced).
  - In the simulator's Shortcuts app, an "Open URLs" action with the copied link opens the typing screen. (Back Tap itself is not on a simulator.)
- [ ] **Step 3: Android emulator** (start it with `-gpu host`): the tile, the typing screen, Return saves, the back button closes the typing screen, `adb shell am start -a android.intent.action.VIEW -d "finora-dev://app/note"`, largest text (letters not cut at the curve of buttons), the lock.
  - Not established anywhere yet, and to be tried here and on a real phone (Step 6): on Android, whether a key pressed in the same instant as Return can leave the old line in the box at all, as it does on iPhone, and whether the screen then reads only the new letters; and on either phone, what a backspace does while the box is still reporting the old line (the screen then takes the report as it stands, so the old line shows in the box again, where it can be seen and deleted; nothing is saved by it). Both need keys faster than the simulator tools send them reliably.
- [ ] **Step 4: Fix everything found; rerun Steps 1 to 3 for what changed.** Reread the diff against the spec sections 2, 3, 5 and 6 and against this plan's "Calls made while planning".
- [ ] **Step 5: Check visibility, push, open the pull request.** The description lists: what a customer sees; that it needs a store build; that the website file `apple-app-site-association` changed and goes live at merge (older app versions opened by `/app/note` simply open); what was checked on simulators; and what was not checked: a real iPhone, a real Android phone, Back Tap itself, and the wording of the five steps. Attach pictures of the three screens taken with the simulator's own screenshot tool. If the screenshot block turns them black, say so in the description; do not change `ALLOW_SCREEN_CAPTURE`.
- As run (31 December 2026). Everything below was seen on simulators and an emulator against a local server with a local test account; nothing here was seen on a real phone.
  - **Found and fixed, each with a test written first:**
    1. *Four tiles took a row each.* The wrapping row asked of each tile a width worked out from the screen, a hair too wide once the sheet's edge line is counted. Four tiles are now two rows of two equal shares.
    2. *"Change note": the calendar opened under the number pad* (iPhone). The shared date field now puts the keyboard away when its iPhone calendar opens. This changes every screen that uses the date field.
    3. *Largest text: the part above the box stayed at its top* (iPhone). Asked to show its end while the keyboard was still rising, it did not move; it is asked again once the keyboard has risen.
    4. *The link arrived while a sheet was open.* A sheet is drawn above every screen, so the typing screen opened under it and typed letters went into a box nobody could see. The quick-actions sheet now closes when another screen comes over the tabs, and under any other sheet the typing screen behaves as it does under the lock (no keyboard, no typing) until the sheet is gone. The shared sheet component now counts how many sheets are up.
    5. *Step 2 of the Back Tap page did not match iOS 27.* A new shortcut there opens on a page with no "Add Action"; the list of actions is behind Edit and is searched. On iOS 27 and later step 2 reads "Open the Shortcuts app and tap +. If you see Edit, tap it. Then search for Open URLs and tap it."; earlier versions keep the old words, which were not looked at (only the iOS 27 simulator is installed). The first run of the shortcut asks whether it may open Fynora, so the page gained the line "If your iPhone asks whether the shortcut may open Fynora, tap Allow."
    6. *Android: the keyboard did not always come.* Three cases, each traced with the keyboard's own state read from the system: opened from the quick-actions tile, the box counted as focused and no keyboard came; after the back button had put the keyboard away, opening the screen again did nothing, because a box that already holds the focus is not given the keyboard by being asked; and after a lock that came down over the open screen with the keyboard up, asking as the lock lifted brought nothing. On Android the screen now lets go of the focus first when the box holds it with no keyboard, asks again when the screen has finished sliding in, and looks twice more (0.4 and 1 second after asking) and asks again if the keyboard has not come. Once the keyboard has come the looking stops, so a person who puts it away keeps it away. iPhone behaviour is unchanged.
  - **Seen working, iPhone (iPhone 18 Pro and iPhone 17e simulators, iOS 27.0):** every line of Step 2, and in addition: the link held under the lock is forgotten after "Forgot PIN?" and a new sign-in; the Shortcuts app's "Open URLs" action opens the typing screen after the lock; both sheet cases of finding 4.
  - **Seen working, Android (an emulator made for this check, Android 17, 1080 by 2424, host graphics, a debug build of this branch):** the tile; the typing screen with the keyboard; the keyboard's own action key saves; the save button with Cash saves a cash note (read back from the local database); Undo; the back button puts the keyboard away and a second press closes the screen; the link with the app in front, with the screen already open, with the quick-actions sheet open, and under the lock (no keyboard over the lock, then the typing screen with the keyboard); a lock after more than a minute in the background; the notes list and "Change note" with the number pad up and the system date picker over it; the largest text size (2.0) for the lock, the typing screen, the quick-actions sheet, the notes list and "Change note".
  - **Could not be seen:** Back Tap itself and the Settings path of step 4 (not on a simulator); iOS versions before 27; on Android, a start from nothing by the link (a development build shows its own launcher first) and the Step 3 questions about a key pressed in the same instant as Return and a backspace during the old line's report (the emulator's keys cannot be pressed that precisely).
  - **Seen and not explained:**
    - On Android, a link sent while the development build was still starting (before the lock was on screen) was not followed: after the PIN the app showed Home. With the lock visibly on screen first, it was followed every time. A store build has no such long start, and a link that starts the app arrives another way; whether a store build can lose a link in its first second was not established.
    - On the iPhone simulator, one machine-typed line at the tool's fastest key speed was saved with one character out of place. Fourteen further fast runs with a print on the typed text all arrived in order. The cause was not found; the app only ever shortens the text it is given.
    - On both iPhone simulators the first four taps on "Set a 4-digit PIN" right after signing in did not count; later taps did. Not part of this change and not traced.
  - **Checks, on the final code:** recorded in the pull request.
- [ ] **Step 6: For Sid, on a real iPhone with the store build or a dev build:** follow the five steps exactly as written; say which words do not match the phone. Try the web link `https://app.fynora.net/app/note` in a Shortcut too and say whether Safari opens first. The page's text is corrected from his answer before the store build is sent for review.
  - **As run, 1 January 2027.** Sid followed the steps on his own iPhone (iOS 27) and sent a picture of each screen; the phone could not be driven from the Mac (no Apple account in Xcode to sign the helper, and iPhone Mirroring was never set up).
    - Matched the page: + opens straight on a search box (no Edit there, so "If you see Edit" stays a maybe); the action is "Open URLs"; Settings, Accessibility, Touch, Back Tap; the iPhone asked for permission the first time; tapping the back twice opened Fynora.
    - Did not match, and changed for iOS 27 and later: step 3 did not say where the link goes (a faint word "URL" in the action's row) or how to name the shortcut (the menu under the name at the top, "Rename"); step 4 left out the "Shortcuts" row after Double Tap and the tick at the top of that page.
    - Not established: the words of the permission question; whether the shortcut is kept without the tick; the web link in a Shortcut (not tried, so whether Safari opens first is still open); the typing screen from Back Tap (the phone's store build is from before Quick note).

  - **Review of the phone change, 1 January 2027** (no agents; every fix had a test that failed first). Found and fixed:
    - A line still waiting its turn after the typing screen had gone was sent under whichever session the phone had by then (lines go one after another, and a request can take 30 seconds to give up). It is now sent only while it is still kept on the phone, which the end of a session clears. A sign-in also clears the half-typed line and every kept line before the session starts (`persist()` in `AuthContext`, the one function all seven ways of signing in go through).
    - A save answered after the screen has gone is no longer read out.
    - The day above the box said "Today" for a kept line from an earlier day that "Edit" gave back and that would be saved under its own day. It now shows that day. A line whose day is more than 365 days back is saved under today (`noteDayStillTaken`), since the server refuses the old day.
    - Words past 140 characters were cut off at the save without a word. The line now stays, Save is off, and the screen says "Use 140 characters or fewer." (`noteLineFits`).
    - A line "Edit" gave back and then changed went under a new key, so a first sending the server had kept (answer never arrived) left a second note. It now goes under the key it had, marked `edited`; if the server answers with an earlier note that differs, that note is changed (`notesApi.update`); if that note was removed since, the line is saved as a new note under a new key. The key and day are kept with the half-typed line (`given` in the draft), so this holds after the screen is closed and opened again. A key that a kept line still has is not used by the box as well.
    - A line could be taken in the instant before the kept lines had been read, so more than three could wait and, on several such visits in a row, more than the phone has places for. No line is taken now until the kept lines have been read.
    - Checked and left as built: the first number in a line is the amount ("2 chai 40" is ₹2, shown above the box before the save); a comma that is not a thousands or lakhs comma ("12,5") is refused, not read as 125, in the line and in the amount box of "Change note" (tests already there). That box therefore takes no decimals on a phone whose number pad has a comma and no point; the typing line does.
    - Checked by tests only. None of these fixes was looked at on a simulator or a phone.

### Task 11: after the store build is live

- [ ] **Step 1: Write down the date the build with Quick note reached both stores** (memory note and the pull request).
- [ ] **Step 2: Four weeks later, with Sid's yes for that one production read,** run this read-only count in the Railway query box:

```sql
WITH per AS (
  SELECT n.user_id,
         count(DISTINCT (n.created_at AT TIME ZONE 'Asia/Kolkata')::date) AS days,
         count(*) AS notes
  FROM quick_notes n JOIN users u ON u.id = n.user_id
  WHERE u.account_scope = 'USER' AND NOT u.internal_account
    AND u.email !~ '^[a-z]+\.[0-9]{5}@gmail\.com$'
  GROUP BY n.user_id)
SELECT count(*) AS customers_who_wrote,
       count(*) FILTER (WHERE days >= 2) AS wrote_on_two_or_more_days,
       coalesce(sum(notes), 0) AS notes_written
FROM per;
```

It counts removed notes too (the row stays for 90 days, so run this within 90 days of the store build), and misses customers who deleted their account in the four weeks. **Fewer than three in `wrote_on_two_or_more_days`: stop.** Switch `QUICK_NOTES` off or leave it, as Sid decides; step 2 is not built. Three or more: write the plan for step 2.

## Left for Sid to decide (nothing here blocks PR 1)

- **Privacy page.** Notes are a new kind of thing Fynora keeps. I recommend one sentence on the privacy page, in PR 2, with your wording: "Notes you type with Quick note (an amount, a few words, the date, and whether it was cash) are kept with your account until you remove them or delete your account. They are not sent to the AI." Whether a change to that page needs customers to accept the terms again is not established; I will read how the acceptance version works before touching the page.
- **App store review notes.** The next submission should say what Quick note is and that it moves no money.
