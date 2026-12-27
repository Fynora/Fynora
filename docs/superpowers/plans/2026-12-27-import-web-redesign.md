# Import Statement Page (Web) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The owner does not want subagents or delegated review on this repository.

**Goal:** Replace the web Import page with the approved design: one clear next step, questions first, months per account, and answers that are still there when the person comes back.

**Architecture:** The server stores a person's unfinished answers, encrypted, on the import they belong to, and never uses them to decide anything. The web page keeps every account in a file as one entry in one list, so a file with one account and a file with several share the same code. What is sent on Add is built by functions that are pinned by tests before the page changes and not touched afterwards.

**Tech Stack:** Spring Boot, Flyway, Maven, Testcontainers; React, TypeScript, Vite, Tailwind, react-query, vitest.

**Spec:** [design](../specs/2026-12-27-import-web-redesign-design.md). Section numbers below refer to it. Mock-up: https://claude.ai/artifact/7ULqWAAU1BWE8FJgYMtquE

## Global Constraints

- Nothing is added until the person presses Add. No question is answered for them.
- Saved answers decide nothing. Adding uses only what the page sends with Add (section 8.1).
- Saving does not extend the 48 hours.
- Money out is red, money in is green, and amounts show paise.
- Green is used only for a check the server marked as done and agreeing.
- `/app/import` uses the shared classes `glass-panel`, `glass-bar`, `glass-menu`, `flow-hero`. No colour, blur or shadow is defined for this page alone.
- Text reaches 4.5 to 1 in both themes. Buttons are at least 44 px tall.
- Every new server field is added, none removed or renamed. Installed phone apps keep working.
- The phone app, Statement History and how statements are read are not changed.
- Test statements are made up. No real name, number or payment in tests, comments or pictures.
- Commit messages carry no AI attribution (CLAUDE.md).
- Never edit an existing migration. V396 was the highest on 2026-12-27; take the next free number when writing it.
- Run web commands with Node 22: `npx -y node@22`. Run the server's full suite before each server pull request.

## Review Focus

1. **The same unfinished file is uploaded again.** The person sees their earlier answers, not a warning about another tab. (Task 10)
2. **The chosen account was deleted before they came back.** The page matches again and says the account is gone. It never silently picks another. (Task 9)
3. **A category they chose was removed before they came back.** The row goes back to its suggested category. (Task 9)
4. **Add is pressed while a save is on its way.** The late save fails quietly. No error appears on Done. (Task 9)
5. **Two files are dropped together.** Neither is uploaded, and the page says one at a time. (Task 10)

## Pull requests

| PR | Tasks | Branch | Can ship alone |
|---|---|---|---|
| 1. Server | 1 to 3 | `feature/import-answers-api` | Yes. Nothing uses it yet |
| 2. Split, no visible change | 4 and 5 | `feature/import-page-split` | Yes |
| 3. New page | 6 to 15 | `feature/import-page-new` | Needs PR 1 and 2 merged |

Each branch starts fresh from `origin/main` in its own worktree, after the one before it is merged. This plan and the design go in PR 1.

## Files

Server, under `backend/src/main/java/com/finora/`:

| File | Job |
|---|---|
| `dto/ReviewAnswersDto.java` (new) | The shape of saved answers |
| `imports/ImportAnswersService.java` (new) | Check, save, read and count answers |
| `entity/ImportSession.java`, `repository/ImportSessionRepository.java` | Two columns, one guarded update |
| `controller/ImportController.java`, `dto/ImportDto.java` | The new address and fields |
| `imports/jobs/ImportJobDto.java` | `holdDueAt` |
| `service/DataExportService.java` | Answers in Download My Data |

Web, under `frontend/src/`:

| File | Job |
|---|---|
| `pages/import/importSection.ts` | One account in the file: its rows, ticks, answers, account choice |
| `pages/import/confirmRequest.ts` | What is sent on Add |
| `pages/import/importState.ts` | The page's state and every change to it |
| `pages/import/savedAnswers.ts`, `useSavedAnswers.ts` | To and from the server's shape; saving |
| `pages/import/useStatementUpload.ts` | Choosing, uploading, locked files, following a read |
| `pages/import/UploadHero.tsx`, `StatementMonths.tsx`, `BankSteps.tsx`, `UploadBelow.tsx` | Upload screen |
| `pages/import/CheckStep.tsx`, `DuplicateQuestions.tsx`, `PaymentList.tsx`, `CheckSummary.tsx`, `AccountPart.tsx`, `AmountsPart.tsx` | Check screen |
| `pages/import/DoneStep.tsx` | Done screen |
| `lib/statementMonths.ts`, `lib/statementSteps.ts` | Month rule; bank steps shared with the public pages |
| `pages/Import.tsx` | Puts the parts together. Target under 300 lines |

---

## PR 1: server

### Task 1: Save and return answers

**Files:**
- Create: `backend/src/main/resources/db/migration/V<next>__import_session_answers.sql`, `dto/ReviewAnswersDto.java`, `imports/ImportAnswersService.java`
- Modify: `entity/ImportSession.java`, `repository/ImportSessionRepository.java` (new update, and `claimForConfirmation`), `controller/ImportController.java`, `dto/ImportDto.java` (`StagingSessionResponse`), `exception/ErrorCode.java`
- Test: `backend/src/test/java/com/finora/imports/ImportAnswersServiceTest.java`, `backend/src/test/java/com/finora/controller/ImportAnswersIT.java`

**Interfaces:**
- Produces:

```java
public final class ReviewAnswersDto {
    public record ReviewAnswers(int revision, boolean latestMonthOnly, boolean claimHolder,
                                List<SectionAnswers> sections) {}
    /** rows: only those that differ from how the page starts. position: index in the section's staged rows. */
    public record SectionAnswers(List<RowAnswer> rows, String accountChoice, UUID selectedAccountId,
                                 UUID differentAccountAccepted, NewAccountAnswers newAccount,
                                 String amountOwed, boolean amountOwedSkipped) {}
    public record RowAnswer(int position, Boolean include, String decision, String category) {}
    public record NewAccountAnswers(String name, String type, String openingBalance, String creditLimit,
                                    String dueDate, String bankId, boolean nameEdited) {}
    public record SavedAnswers(int revision) {}
}
// ImportAnswersService
int save(UUID userId, UUID sessionId, ReviewAnswers answers);   // returns the new revision
ReviewAnswers read(ImportSession session);                      // null when none or not readable
```

- `PUT /api/v1/import/sessions/{id}/answers`, body `ReviewAnswers` whose `revision` is the last one the page saw (0 at first), answer `SavedAnswers`.
- `GET /import/sessions/{id}` gains `answers` (null when none), for one account and for several.
- `ErrorCode.IMPORT_ANSWERS_CHANGED("IMPORT_028", CONFLICT, "You changed this in another tab.")`. The page reads the current answers with GET after it. IMPORT_028 was free on 2026-12-27; check again.

- [ ] **Step 1: Write the failing integration test** `ImportAnswersIT`, set up as `ImportControllerSessionsIT` does (`createSession`, `createMultiSection`, `bearerFor`):

```java
@Test void answersComeBackAsTheyWereSaved()            // save revision 0 -> 1; GET returns the same rows, choice, form, amount
@Test void severalAccountsKeepTheirOwnAnswers()        // two sections, different answers each
@Test void anOldRevisionIsRefusedAndChangesNothing()   // 409 IMPORT_028; GET still returns the newer answers
@Test void twoSavesAtOnceKeepExactlyOne()              // two threads, same revision: one 200, one 409
@Test void anotherPersonsImportCannotBeSavedOrRead()   // same status as opening another person's import today
@Test void expiredAddedAndHeldImportsRefuse()          // 400; IMPORT_012; 409 IMPORT_016
@Test void savingDoesNotMoveTheExpiry()                // expires_at unchanged
@Test void theStoredTextIsNotReadable()                // JdbcTemplate: column starts "r1:", does not contain the category or account name
@Test void addingClearsTheAnswers()                    // after confirm: encrypted_review_answers is null
@Test void anotherSaveOfTheSameRowDoesNotUndoAnswers() // load entity, save answers, then renewExpiry: answers still there
@Test void answersDoNotChangeWhatIsAdded()             // saved answers skip row 0; confirm sends row 0 ticked: row 0 is added
@Test void unreadableAnswersDoNotBlockOpening()        // column overwritten with "r1:1:AAAA": GET is 200 with answers null
```

- [ ] **Step 2: Write the failing unit test** `ImportAnswersServiceTest` for what is refused with 400: a section count that differs from the import; a position below 0, past the end, or given twice; a `decision` other than `import` or `skip`; a `decision` on a row with no `duplicateMatch`; an `accountChoice` other than `existing` or `new`; any text over 200 characters; the whole written as JSON over 2,000,000 characters. Nulls in `include`, `decision` and `category` are allowed and mean "as it started".

- [ ] **Step 3: Run both and see them fail**

Run: `cd backend && ./mvnw -q test -Dtest=ImportAnswersServiceTest`
Expected: does not compile, `ImportAnswersService` missing.

- [ ] **Step 4: Migration**

```sql
ALTER TABLE import_sessions ADD COLUMN encrypted_review_answers TEXT;
ALTER TABLE import_sessions ADD COLUMN review_answers_revision INTEGER NOT NULL DEFAULT 0;
COMMENT ON COLUMN import_sessions.encrypted_review_answers IS
    'The person''s unfinished answers, encrypted with their own key. No readable copy is kept. Cleared when the import is added.';
```

- [ ] **Step 5: Implement.** Decisions that the tests do not make plain:
  - Encrypt with `RowEncryptor` directly, context `"import_sessions.encrypted_review_answers:" + sessionId`. Do not use `@EncryptedCopyOf`: it always keeps a readable copy beside it.
  - Map both columns `insertable = false, updatable = false`. `ImportSession` has no version field and other code saves the whole row, so a mapped, writable column could be overwritten with an old value.
  - Save with one guarded update, no row lock:

```java
@Modifying(clearAutomatically = true, flushAutomatically = true)
@Query(value = """
       UPDATE import_sessions
          SET encrypted_review_answers = :answers, review_answers_revision = review_answers_revision + 1
        WHERE id = :id AND user_id = :userId AND status = 'STAGED' AND expires_at > now()
          AND review_answers_revision = :revision
       """, nativeQuery = true)
int saveAnswers(UUID id, UUID userId, String answers, int revision);
```

  - Before it: `getOwnedSession`, then `sessionsBlockedByTrustReview`. When it updates 0 rows, call `getOwnedSession` again (it names expired and already added) and otherwise throw `IMPORT_ANSWERS_CHANGED`.
  - `claimForConfirmation` also sets `encrypted_review_answers = NULL`.
  - `read` catches `EncryptionException` and a JSON error, logs the session id without any value, and returns null.
  - The stored JSON leaves `revision` out; `read` fills it from the column.

- [ ] **Step 6: Run and pass**

Run: `./mvnw -q test -Dtest=ImportAnswersServiceTest && ./mvnw -q verify -Dit.test='ImportAnswersIT,ImportControllerSessionsIT,EncryptedCopyWriterIT' -DfailIfNoSpecifiedTests=false`
Expected: BUILD SUCCESS

- [ ] **Step 7: Commit** `feat(backend): keep a person's unfinished import answers`

### Task 2: What an unfinished import says about itself

**Files:**
- Modify: `dto/ImportDto.java` (`ImportSessionSummaryDto`, `StagingResponse`, `StagedAccountSection`), `controller/ImportController.java` (`toSummary`, `getSession`, `multiAccountSession`), `imports/ImportAnswersService.java`, `imports/ImportSessionService.java`, `service/DataExportService.java`
- Test: `ImportControllerSessionsIT.java`, `ImportAnswersServiceTest.java`, `backend/src/test/java/com/finora/service/DataExportServiceIT.java`

**Interfaces:**
- Consumes: `ImportAnswersService.read`.
- Produces: `ImportSessionSummaryDto` gains, at the end, `String bankName, String accountType, LocalDate periodStart, LocalDate periodEnd, int openQuestions`. `int openQuestions(ImportSession, ReviewAnswers)`. `StagingSessionResponse` gains `Integer unreadLines`, null when unknown.

- [ ] **Step 1: Failing tests**

```java
@Test void theListNamesTheBankTheDatesAndTheQuestionsLeft()   // 3 duplicates, 1 answered -> openQuestions 2
@Test void anUnknownBankIsNullNotOther()                      // bank id OTHER -> bankName null
@Test void severalAccountsCountAllTheirQuestions()            // bankName null when the sections' banks differ; dates are the widest
@Test void onlyTheLatestMonthCountsOnlyThatMonth()            // duplicates in two months, latestMonthOnly -> the last month's only
@Test void unreadLinesSurviveReopening()                      // stored summary total 3 -> unreadLines 3; none stored -> null
@Test void downloadMyDataHoldsTheUnfinishedAnswers()          // import_sessions.json contains the chosen category
```

- [ ] **Step 2: Run, see them fail. Step 3: Implement.** The latest month comes from `importService.freePlanLimitNotice(userId, staging, sections)`, the form that does not record the notice as shown, called only when `latestMonthOnly` is saved. `unreadLines` is `UnparseableRowSummary.total` from `unparseableSummaryJson`. The export wraps the summary: `record ImportSessionExport(@JsonUnwrapped ImportSessionSummaryDto session, ReviewAnswers answers)`, so existing keys keep their names.
- [ ] **Step 4: Run and pass**, as Task 1 step 6 with `ImportControllerSessionsIT,DataExportServiceIT`.
- [ ] **Step 5: Commit** `feat(backend): say what an unfinished import still needs`

### Task 3: When a held statement will be done, and the pull request

**Files:**
- Modify: `imports/jobs/ImportJobDto.java`, `backend/openapi/openapi.json` (by script)
- Test: the existing `ImportJobDto` test, or `backend/src/test/java/com/finora/imports/jobs/ImportJobHoldDueTest.java`

**Interfaces:**
- Produces: `Progress` gains, at the end, `Instant holdDueAt`.

- [ ] **Step 1: Failing tests**

```java
@Test void aHeldJobIsDueFortyEightHoursAfterTheHoldBegan()   // finishedAt + 48 h
@Test void aLockedHoldIsDueWhenItsReviewIs()                 // lockedHold.reviewDueAt
@Test void aLockedHoldWaitingForItsPasswordHasNoTime()       // reviewDueAt null -> null
@Test void aJobNotHeldHasNoTime()
@Test void overdueAndDueAgree()                              // one second past holdDueAt: holdOverdue is true; at it: false
```

- [ ] **Step 2: Run, fail. Step 3: Implement** in `Progress.of`: work out `holdDueAt` first, then `holdOverdue = holdDueAt != null && now.isAfter(holdDueAt)`, so the two cannot disagree.
- [ ] **Step 4: Regenerate the API description:** `./mvnw -q -DskipTests package && scripts/generate-openapi-spec.sh`. Expected: `git diff --stat openapi/openapi.json` shows additions for the new address and fields only.
- [ ] **Step 5: Full suite:** `./mvnw -B verify`. Expected: BUILD SUCCESS. Also `cd ../mobile && npx tsc --noEmit && npx jest --silent`: the phone app is unaffected.
- [ ] **Step 6: Commit** `feat(backend): say when a held statement will be done`, then follow CLAUDE.md for the push and the pull request.

---

## PR 2: split the page, no visible change

### Task 4: Move the parts out

**Files:**
- Create in `frontend/src/pages/import/`: `importSection.ts` (`SectionState`, `initialSectionState`, `sectionAsksAmountOwed`, `amountOwedBlocks`, `sectionLabel`), `AccountPart.tsx` (`AccountChoiceFields`, `ProductDetectionNotice`), `FreePlanLimitBanner.tsx`, `StatementWarnings.tsx`, `ImportSummaryScreen.tsx` (both summary screens, `SummaryStat`, `formatProductsCreated`), `TransactionPreviewTable.tsx`
- Modify: `frontend/src/pages/Import.tsx`

- [ ] **Step 1: Before touching anything**, run `npx vitest run src/pages/Import.test.tsx` and note the number that pass.
- [ ] **Step 2: Move the code unchanged.** `Import.tsx` keeps re-exporting `UPLOAD_COMPLETE_DWELL_MS`, `HELD_PASSWORD_BACKGROUND_MS` and `setUploadCompleteDwellForTests`.
- [ ] **Step 3: Run again.** Expected: the same number pass and `git diff origin/main -- src/pages/Import.test.tsx` is empty. `npx tsc -b` and `npm run lint` are clean.
- [ ] **Step 4: Commit** `refactor(frontend): split the import page into parts`

### Task 5: Pin what is sent on Add

**Files:**
- Create: `frontend/src/pages/import/confirmRequest.ts`, `frontend/src/pages/import/confirmRequest.test.ts`
- Modify: `frontend/src/pages/Import.tsx` (`confirmImport`, `confirmMultiImport`)

**Interfaces:**
- Produces:

```ts
export interface AddContext { existingAccounts: Account[]; ownershipAcknowledged: boolean; holderIsMine: boolean }
export function buildConfirm(sessionId: string, s: SectionState, ctx: AddContext): ConfirmPayload
export function buildReimportConfirm(s: SectionState, ctx: AddContext, password: string | undefined, idempotencyKey: string): ReimportConfirmPayload
export function buildMultiConfirm(sessionId: string, sections: SectionState[], ctx: Pick<AddContext, 'existingAccounts'>): MultiAccountConfirmPayload
```

`ReimportConfirmPayload` is the parameter type `statementImportsApi.confirmReimport` already takes.

- [ ] **Step 1: Write the tests with whole expected objects written out**, not snapshots, in `confirmRequest.test.ts`:

```ts
it('one account, existing: two duplicates answered differently, one row unticked, one category changed')
it('one account, new: typed opening balance, credit limit, due date and bank')
it('a card with the amount owed typed; the same card with it skipped sends no amount')
it('the name question answered with keep the statement name, and with this is mine')
it('importing again: no session, the password and the key are sent, the amount owed is not')
it('two accounts: each has its own rows, account and figures')
it('only the latest month: rows outside it are sent unticked')
```

  To get the expected objects, first run today's page in `Import.test.tsx` style with the same made-up input and read what `importApi.confirm` was called with. Paste those values. Note in the test file that they came from the page before the split.
- [ ] **Step 2: Run, fail. Step 3: Implement** by moving the object-building code. `Import.tsx` builds a `SectionState` from its separate values and calls these.
- [ ] **Step 4: Run** `npx vitest run src/pages/import src/pages/Import.test.tsx`, `npx tsc -b`, `npm run lint`, `npm run build`. Expected: all pass, `Import.test.tsx` unchanged.
- [ ] **Step 5: Commit** `refactor(frontend): build the import request in one tested place`, then the pull request.

**From here on `confirmRequest.ts` and its expected objects do not change.** If a later task needs to change one, stop and find out why.

---

## PR 3: the new page

### Task 6: Months for each account

**Files:**
- Create: `frontend/src/lib/statementMonths.ts`, `statementMonths.test.ts`, `frontend/src/pages/import/StatementMonths.tsx`, `StatementMonths.test.tsx`
- Modify: `frontend/src/api/endpoints.ts` (`accountsApi.coverage`, type `AccountCoverage` as in `mobile/src/api/endpoints.ts:197` plus `approximate: boolean` on a segment)

**Interfaces:**
- Produces:

```ts
export type MonthState = 'added' | 'partly' | 'missing' | 'next'
export interface MonthChip { month: string; state: MonthState }            // month: 'YYYY-MM'
export interface AccountMonths { chips: MonthChip[]; missing: string[]; next: string | null; addedUpTo: string | null }
export function accountMonths(segments: { periodStart: string; periodEnd: string; approximate: boolean }[], today: string): AccountMonths
export function monthsLine(m: AccountMonths): string
export function localDateIso(d?: Date): string                             // the person's own day, not UTC
export function qualifiesForMonths(a: Pick<Account, 'primarySource' | 'statementsCount'>): boolean
```

- [ ] **Step 1: Failing tests**, `today` = `2026-12-27` unless said:

```ts
// exact periods
['2026-11-01','2026-11-30']                          -> Nov added, Dec next is absent (not due until 30 Dec)
['2026-11-15','2026-12-14']                          -> Nov partly, Dec partly, no next
  + ['2026-12-15','2027-01-14'], today 2027-01-20    -> Nov partly, Dec added, Jan partly
['2026-09-01','2026-09-30'] + ['2026-11-01','2026-11-30'] -> Sep added, Oct missing, Nov added; missing ['2026-10']
['2026-10-01','2026-10-30'] + ['2026-11-01','2026-11-30'] -> Oct partly (one day), Nov added
['2026-10-01','2026-10-31'], today 2026-11-29 -> no next; today 2026-11-30 -> next '2026-11'
// approximate
['2026-11-02','2026-11-26', approximate]             -> Nov added
['2026-10-20','2026-11-18', approximate]             -> Oct partly, Nov added
// others
[]                                                   -> no chips, addedUpTo null
eight months in a row                                -> the newest six chips only; missing still lists all
overlapping and repeated periods                     -> each month once
monthsLine: missing one  -> "October's statement is missing. Added up to 30 November."
            missing two  -> "2 statements are missing. Added up to 30 November."
            next         -> "Next: November's statement. Added up to 31 October."
            neither      -> "Added up to 14 December."
```

- [ ] **Step 2: Run, fail. Step 3: Implement.** For each month from the first period's start to the last period's end, count its days covered by any period: all is `added`, some `partly`, none `missing`. A month an `approximate` period ends in is `added` whatever its day count. `next` is the month after the last end, once one month after that end has come (as `oneMonthAfter` in the phone's file).
- [ ] **Step 4: Failing component tests** for `StatementMonths({ accounts, onAdd })`: only accounts that qualify; four, then "Show all 6"; the year shown when chips are from two years; each chip's state is in its accessible name ("October, not added"); while loading a skeleton; on a coverage error the account shows with no chips and no "missing"; nothing at all when no account qualifies. One `useQueries` call, key `['account-coverage', id]`.
- [ ] **Step 5: Implement, run, pass. Step 6: Commit** `feat(frontend): show which months each account has`

### Task 7: Steps to get the statement

**Files:**
- Create: `frontend/src/lib/statementSteps.ts` (`DownloadSteps`, `StepSource`, `BankSteps`, `BANK_STEPS`, `stepsForBank(officialName, product)`, `GENERAL_STEPS`), `statementSteps.test.ts`, `frontend/src/pages/import/BankSteps.tsx`, `BankSteps.test.tsx`
- Modify: `frontend/src/pages/bankPages.ts` (takes `steps` and `sources` from the new file)

- [ ] **Step 1: Failing tests:** `BANK_PAGES` steps and sources are the same objects as before the move (compare with a copy pasted from `origin/main`); a savings account with officialName "HDFC Bank" gets the savings steps and a `CREDIT_CARD` one the card steps; a bank with no page, or only the other product's page, gets `GENERAL_STEPS`; `statementSteps.ts` does not import from `pages/`. The component offers the person's own banks first, then "Another bank".
- [ ] **Step 2: Run, fail. Step 3: Implement.** `GENERAL_STEPS`, one group headed "In your bank's app or website": "Sign in and open the account or card." / "Look for Statements, or Download statement." / "Choose last month, from the first day to the last." / "Download it as PDF. CSV also works."
- [ ] **Step 4: Run** these tests with `src/pages/bankPages.test.tsx` and `src/pages/BankPage.test.tsx`. **Step 5: Commit** `feat(frontend): share the bank download steps with the import page`

### Task 8: The page's state

**Files:**
- Create: `frontend/src/pages/import/importState.ts`, `importState.test.ts`
- Modify: `frontend/src/lib/accountMatch.ts`, `accountMatch.test.ts`, `frontend/src/pages/import/importSection.ts`

**Interfaces:**
- Consumes: `SectionState`, `RowReview` and the functions in `lib/importReview.ts`.
- Produces:

```ts
// accountMatch.ts
export type AccountConflict = { on: 'bank' | 'number' }
export function accountConflict(detected: DetectedAccountInfo, chosen: Account): AccountConflict | null

// importSection.ts: SectionState gains
differentAccountAccepted: string | null   // the account id the person said yes to; choosing another asks again

// importState.ts
export interface CheckState {
  sections: SectionState[]
  month: { from: string; to: string } | null      // "Only November"; a filter, never a change to ticks or answers
  limit: FreePlanLimitNotice | null; limitOverridden: boolean
  claimHolder: boolean
  reimport: ReimportNavState | null
}
export type CheckAction = …one per change the page makes, each with `section: number` where it applies
export function checkReducer(state: CheckState, action: CheckAction): CheckState
export function sectionToSend(state: CheckState, i: number): SectionState      // ticks outside the month turned off; answers left alone
export function shownRows(state: CheckState, i: number): number[]              // positions
export function openQuestions(state: CheckState, i: number): number            // unanswered duplicates among shownRows
export function toAdd(state: CheckState, i?: number): { count: number; out: number; in: number }
export type Blocker = { kind: 'month' | 'duplicates' | 'account' | 'bank' | 'amount-owed' | 'nothing'; section: number; count?: number }
export function firstBlocker(state: CheckState, accounts: Account[] | null): Blocker | null
```

`accounts` null means they could not be loaded, which is an `account` blocker (section 9).

- [ ] **Step 1: Failing tests for `accountConflict`:** same bank and last four agree, null; different known banks, `bank`; same bank, last four differ, `number`; either side `OTHER` or missing, no bank conflict; either number missing or under four digits, no number conflict; `bankSource: 'PROFILE'`, no bank conflict.
- [ ] **Step 2: Failing tests for the state:**

```ts
it('an unanswered duplicate is not counted in toAdd')
it('ticking a duplicate answers "different, add it"; unticking it answers "same, leave it out"')
it('only November: October duplicates are not asked, not counted, and sent unticked')
it('a duplicate answered "add" in October before the choice is still added after Undo')   // the fault in section 1
it('a duplicate answered in November after the choice keeps its answer after Undo')
it('choosing an account that conflicts blocks until accepted, and choosing another asks again')
it('importing again never has month, bank, or account blockers')
it('blockers come in this order: month, duplicates, account, bank, amount-owed, nothing')
it('with two accounts the blocker names the section, and one empty section does not block')
it('a limit with no month to offer blocks until limitOverridden')
it('toAdd adds paise exactly')   // 0.1 + 0.2 -> 0.3: add in whole paise
```

- [ ] **Step 3: Run, fail. Step 4: Implement** with the functions in `importReview.ts`; do not write a second set of rules. **Step 5: Run, pass**, and `confirmRequest.test.ts` still passes with `differentAccountAccepted` added to its inputs only.
- [ ] **Step 6: Commit** `feat(frontend): one state for every account in a statement`

### Task 9: Saving answers

**Files:**
- Create: `frontend/src/pages/import/savedAnswers.ts`, `useSavedAnswers.ts`, and a test for each
- Modify: `frontend/src/api/endpoints.ts` (`importApi.saveAnswers(id, answers): Promise<{ revision: number }>`; `answers` and `unreadLines` on `getSession`; the new fields on `ImportSessionSummary`, all optional; `holdDueAt?: string | null` on `ImportJobProgress`)

**Interfaces:**
- Consumes: `CheckState`, and the server's shape in Task 1.
- Produces:

```ts
export function toSavedAnswers(state: CheckState, revision: number): ReviewAnswers
export function withSavedAnswers(fresh: CheckState, saved: ReviewAnswers, accounts: Account[], categories: string[]):
  { state: CheckState; lostAccount: boolean }
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed' | 'changed-elsewhere'
export function useSavedAnswers(o: { sessionId: string | null; state: CheckState | null; revision: number;
  onChangedElsewhere: () => void }): { status: SaveStatus; stop: () => void }
```

- [ ] **Step 1: Failing tests for the mapping:** an untouched state gives empty `rows`; to and back again equals the original for one account, two accounts, only the latest month, and a filled new-account form; a saved account that no longer exists gives a fresh match and `lostAccount: true`; a saved category no longer in the list goes back to the suggestion, except one the file itself named; a position past the end is ignored.
- [ ] **Step 2: Failing tests for the hook** (fake timers): the first render saves nothing; two changes within a second send one save, with the second's answers; a change during a save is sent after it, with the new revision; a failure shows `failed` and tries again after 5, 15 and then every 60 seconds, and at once on the next change; after a failure with no reply, the same answers and revision are sent again first, and changes made since are sent after that succeeds (the server accepts a repeat of the last save, so a lost reply is not taken for another tab); 409 `IMPORT_028` shows `changed-elsewhere`, calls `onChangedElsewhere` once and sends nothing more until the revision changes; 404 or 405 (a server without it) stays `idle` for good; the tab being hidden sends at once; after `stop()` a late failure changes nothing; no session means no saves.
- [ ] **Step 3: Run, fail. Step 4: Implement. Step 5: Run, pass. Step 6: Commit** `feat(frontend): keep import answers as they are made`

### Task 10: Upload screen

**Files:**
- Create: `frontend/src/pages/import/useStatementUpload.ts`, `UploadHero.tsx`, `UploadBelow.tsx`, and a test for each

**Interfaces:**
- Consumes: `StatementMonths`, `BankSteps`, `importApi`, `importJobsApi`, `ImportProgress`, `importFailureMessage`.
- Produces:

```ts
export type UploadState =
  | { kind: 'choose' }
  | { kind: 'uploading'; fileName: string; percent: number }
  | { kind: 'job'; jobId: string }                                   // reading or held; ImportProgress decides which
  | { kind: 'locked'; file: File; wrong: boolean; busy: boolean }
  | { kind: 'review-offer'; file: File }                             // "Keep password and send for review"
  | { kind: 'refused'; message: string; amber: boolean; upgrade: boolean; ask: ActivationMoment | null; again: File | null }
export function useStatementUpload(o: { onReady: (sessionId: string) => void; followOnOpen: boolean }): {
  state: UploadState; choose(files: File[]): void; submitPassword(password: string, keep: boolean): void;
  canKeepPassword: boolean; reset(): void; heldPassword: string | null; forgetHeldPassword(): void }
```

- [ ] **Step 1: Failing tests for the hook:**

```ts
it('a PDF is sent at once, with no password question')
it('IMPORT_008 opens the password question with the same file, on the queue and on the direct path')
it('a wrong password keeps the file and says wrong; the right one goes on')
it('an unticked keep box sends the password on the direct path only')
it('10 MB exactly is sent; one byte more is refused before any request, with its size')
it('an empty file and a .jpg are refused before any request')
it('two files: neither is sent; "One statement at a time. Choose one file."')
it('a file dropped while uploading is ignored')
it('a direct upload opens through getSession, so an earlier upload of the same file brings its answers')
it('after a refresh it follows the newest job not settled, but not when the page was opened to retry, continue or import again')
it('the held password is forgotten after 5 minutes in the background')
it('no connection: the existing message, and again holds the same file')
it('sends FILE_CHOSEN once')
```

- [ ] **Step 2: Run, fail. Step 3: Implement** by moving `upload()` and its error handling from `Import.tsx`, keeping each branch's words. Both paths end in `onReady(sessionId)`; the page then calls `getSession`, so there is one way in.
- [ ] **Step 4: Failing tests for `UploadHero`**, one for each row of the table in section 4.1, in that order of priority, with these words: "Your November statement is ready to check" / "HDFC Bank, 42 payments, 2 need an answer. Removed on 29 Dec, 11:30 am." / "Finish checking"; without bank and dates it uses the file's name; "See where your money went last month" with no statements; "Add a statement" otherwise; the Free line only on Free. Held: the time from `holdDueAt`, the apology when `holdOverdue`, no time when both are absent. Also: Enter and Space open the picker; the hero's title takes focus when the kind changes; discard asks first, with `DiscardReasonPicker`.
- [ ] **Step 5: Implement `UploadHero` and `UploadBelow`** (three closed questions, the held line, "Recently added" with three rows), run, pass.
- [ ] **Step 6: Commit** `feat(frontend): new upload screen for statements`

### Task 11: Check: questions and payments

**Files:**
- Create: `frontend/src/pages/import/DuplicateQuestions.tsx`, `PaymentList.tsx`, and a test for each

**Interfaces:**
- Consumes: `CheckState`, `checkReducer`, `shownRows`, `flaggedRows`.
- Produces: `DuplicateQuestions({ state, section, dispatch })`, `PaymentList({ state, section, categories, unreadLines, dispatch })`.

- [ ] **Step 1: Failing tests for duplicates:** both payments, dates and the account are shown; the reason is the server's `reason`; "Same payment, leave it out" and "Different payment, add it" have the same style; answering shows one line with Undo and moves focus to the next question, or to the list's title after the last; `matchCount: 3` says 3 match; "Leave out all" and "Add all" only from two open questions; "Apply to 2 similar" after an answer; the number left is announced; nothing is rendered with no duplicates in `shownRows`.
- [ ] **Step 2: Failing tests for payments:** ten, then forty more; a filter with nothing in it is not shown; "To look at" appears only when `flaggedRows` names rows, and shows their row numbers; a row number is the position in the whole statement, also in "Only November"; "Check category" for a guess; "(new category)"; foreign amounts; red out and green in; an unanswered duplicate's box is off and disabled with "Answer the question above", and an answered one's tick changes its answer (today a payment answered "skip" can be ticked again and is then sent as added but not confirmed); "3 lines weren't read as payments" from `unreadLines`, nothing for null or 0.
- [ ] **Step 3: Run, fail. Step 4: Implement, run, pass. Step 5: Commit** `feat(frontend): duplicate questions and payment list`

### Task 12: Check: account, amounts and the button

**Files:**
- Create: `frontend/src/pages/import/AmountsPart.tsx`, `CheckSummary.tsx`, `CheckStep.tsx`, and a test for each
- Modify: `frontend/src/pages/import/AccountPart.tsx`, `frontend/src/components/VerificationPanel.tsx` (gains `bare?: boolean`: its details without its own box and heading)

**Interfaces:**
- Consumes: everything in Task 8, `SaveStatus`.
- Produces: `type AmountsResult = 'agrees' | 'agrees-with-notes' | 'look' | 'not-checked' | 'none'`, `amountsResult(v: VerificationReport | null): AmountsResult`, `CheckStep({ state, accounts, banks, categories, session, saveStatus, adding, error, dispatch, onAdd, onLeave, onDiscard })`.

- [ ] **Step 1: Failing tests for `amountsResult`:**

```ts
// "money checks" are STATEMENT_TOTALS, BALANCE_CHAIN and SUMMARY_TOTALS. A BALANCE_CHAIN warning
// that isSameDayOrderOnly() says is only about order counts as agreeing, with a note.
null, or no findings                                              -> 'none'
NEEDS_ATTENTION, or any finding FAILED                            -> 'look'
any money check WARNING (not same-day order)                      -> 'look', even when another is VERIFIED
CLEAN, a money check VERIFIED, no notes                           -> 'agrees'
CLEAN, no money check VERIFIED                                    -> 'not-checked'   // CLEAN alone is never green
a money check VERIFIED, and OCR or another finding WARNING        -> 'agrees-with-notes'
only the same-day-order warning                                   -> 'agrees-with-notes'
REVIEW_RECOMMENDED, no money check VERIFIED                       -> 'not-checked'
no reliabilityStatus (null), a money check VERIFIED, no notes     -> 'agrees'
a reliabilityStatus this page does not know                       -> 'not-checked'
```

- [ ] **Step 2: Failing tests for the parts:** the four figures do not change when a row is unticked and "You're adding" does; a missing figure is left out; a card shows spent, paid back, total due and pay by; `look` and damaged pages open the details; the account part opens itself when the bank is needed; a conflict names both ("This statement is from HDFC Bank ending 4821. You chose ICICI Bank ending 9034.") with "Use HDFC Savings" or the tick "Add it anyway", and without the first when no account matches; "New account" beside a match says so and does not block; every field, the product notice, the deposit details and the same-bank offer are still there.
- [ ] **Step 3: Failing tests for the button and notices:** "Add 40 payments"; "Add 62 payments to 2 accounts"; each blocker's words, for example "Answer 2 questions first", and pressing it moves focus there, changing account when needed; the Free notice with "Add only November", See Plus and "I've already upgraded", and no "only" for several accounts; the name question after Add with its three answers; "Saved", "Not saved yet. We'll keep trying." and "Your answers are saved as you go" only after a save; importing again says answers are not saved; an error from Add appears beside the button and is announced, with See Plus for the account limit and the one-month limit.
- [ ] **Step 4: Run, fail. Step 5: Implement, run, pass. Step 6: Commit** `feat(frontend): account, amounts and the add button`

### Task 13: Done

**Files:**
- Create: `frontend/src/pages/import/DoneStep.tsx`, `DoneStep.test.tsx`
- Modify: `frontend/src/pages/import/ImportSummaryScreen.tsx` (becomes "What was added")

**Interfaces:**
- Produces: `DoneStep({ summaries, leftOut, missingMonth, onAddAnother, onSeeMonth })` with `leftOut: { alreadyThere: number; byYou: number }`.

- [ ] **Step 1: Failing tests:** the counts and totals are the server's; "2 left out because they were already there. 1 left out by you." and each half alone; neither when both are 0; `alreadyThere + byYou` equals `skipped`, and when it does not (the server skipped more) only "3 left out" is shown; the six cards of section 7 in that order, each only when it applies; no invite card under a warning; replace still calls `supersede` with the two ids; one block for each of two accounts; `AnswerFirst` still wraps the screen; time taken is not shown.
- [ ] **Step 2: Run, fail. Step 3: Implement, run, pass. Step 4: Commit** `feat(frontend): new done screen after an import`

### Task 14: Put it together and move the tests

**Files:**
- Modify: `frontend/src/pages/Import.tsx`, `frontend/src/pages/Import.test.tsx`, `frontend/src/App.tsx:95`, `frontend/src/App.glass.test.tsx`
- Delete: `TransactionPreviewTable.tsx`, the picture and slogan parts, and whatever nothing imports any more

- [ ] **Step 1: Failing tests in `Import.test.tsx`:**

```ts
it('leaves and comes back: answers, account and category are as they were, and focus is on the first open question')
it('the same for a file with two accounts')
it('answers changed in another tab: says so and shows the newer ones')
it('already added elsewhere: says so and links to Statement History')
it('expired while open: "This import was removed after 48 hours. Nothing was added."')
it('accounts fail to load: Add waits, Try again loads them, and nothing turns into a new account')
it('the saved account is gone: says so and asks')
it('Add during a save: one request, and no error on Done')
it('a server without answers: the page works and never says Saved')
it('retry, continue and import again each open as they do today')
it('a file can be dropped anywhere on the page while one can be chosen, and not on Check or Done')
it('IMPORT_SCREEN_OPENED, FILE_CHOSEN and REVIEW_OPENED are each sent once, at the same moments as before')
```

  and in `App.glass.test.tsx`: `/app/import`, `/app/import/` and `/App/Import` are glass; `/app/imports/abc` is not.

- [ ] **Step 2: Assemble.** The route pattern becomes `/^\/app(\/insights|\/fyn|\/import)?\/?$/i`, plus whatever the Transactions work has added by then.
- [ ] **Step 3: Go through the 248 old tests one by one.** Write a table: test, kept, moved to which file, or removed and why. "Removed" is only for something section 10 lists. The table goes in the pull request.
- [ ] **Step 4: Run everything:** `npx tsc -b`, `npm run lint`, `npx vitest run`, `npm run build`. Expected: all pass, and `git diff origin/main -- src/pages/import/confirmRequest.ts` is empty.
- [ ] **Step 5: Break it on purpose, one at a time, and see a test fail each time:** green for `not-checked`; the month filter clearing answers; the conflict not blocking; Add sent twice; a save after `stop()`. Undo each.
- [ ] **Step 6: Commit** `feat(frontend): the new import page`

### Task 15: Look at it for real

- [ ] **Step 1: Run the server and the page locally** with made-up statements. Check the web address points at the local server, not production, before uploading anything.
- [ ] **Step 2: Go through, in a real browser:** first statement; a locked PDF, wrong password then right, with the queue on and off; a CSV; a card; two accounts; a Free account with two months, then Undo; duplicates; a different bank; a held statement; a refused one; import again from Statement History; close the tab halfway and return; the same import in two tabs. For each import compare the payments, the account's balance and the dates in the database with the statement, row by row.
- [ ] **Step 3: Pictures** at 1440, 1100, 820, 390 and 360 wide, light and dark, beside the approved mock-up. Nothing cut off, no sideways scrolling.
- [ ] **Step 4: Keyboard only, once through. Then with less motion, and with less transparency.** Run `npx vitest run src/lib/glassContrast.test.ts` and measure contrast on the hero, the month chips and the amber text in both themes.
- [ ] **Step 5: 1,000 payments** with the browser slowed four times: scrolling and ticking stay smooth. Write down what was measured.
- [ ] **Step 6: Show the owner the pictures**, fix what they say, then follow CLAUDE.md for the pull request. Merging needs the owner's yes.

## Not in this plan

The phone app taking the month rule, the different-account question and the saved answers. Each is its own piece of work.
