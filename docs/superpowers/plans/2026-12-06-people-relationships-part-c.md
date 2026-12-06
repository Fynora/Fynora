# People relationships Part C: tags in Quick sort — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a Quick sort person question, add a "Who is X to you?" line. Tapping a service tag tags the person, files their payments and answers the question in one tap. Tapping Family or Friend tags the person only.

**Architecture:** Each `Question` gets one new optional field, `canTag`. A new endpoint, `POST /transactions/quick-sort/tag`, does all of the following:

- resolves the person from the anchor row on the server;
- reuses `PeopleService.setPersonSettings`, which is Part A's tag, filing and Undo, so there is no second filing path;
- files the question's waiting rows that Part A left alone;
- stamps them as quick-sorted;
- returns what the payoff line and Undo need.

Undo uses Part A's existing `POST /people/person/relationship-undo`. Web `QuickSortCard` and phone `QuickSortPanel` render the line in both the full and the Dashboard variants.

**Tech Stack:** Spring Boot / JPA (backend), React + TanStack Query (web), React Native + Expo (phone), OpenAPI-generated types in `frontend`, `mobile` and `admin-portal`.

**Spec:** `docs/superpowers/specs/2026-11-28-people-relationships-design.md` §2, §6 and §7 (Part C, which Sid chose 2026-11-28; Sid said "start part C" 2026-12-06 with no tag-use count first).

## Global Constraints

- **Chips, in this order:** `Cook`, `Maid`, `Driver`, `Landlord`, `Family`, `Friend`, `More…` (spec §6).
  - `Family` saves `RELATIVE`, the value the old Family switch saves (`PeopleService.setPersonSettings`).
  - `More…` opens the full grouped tag list, using the same groups as the person page (`RELATIONSHIP_GROUPS`).
- **Service tag:** tag + pin + re-file, and the question counts as answered with the tag's category. The payoff line says what was filed (spec §6).
- **Family, Friend, or any tag that names no category:** saves the tag, and the category question stays open (spec §6).
- **The category answers work as they do today** for customers who ignore the line.
- **Old store builds:** new fields are optional, and no existing enum gains a value (spec §6, anti-goals).
- **Where the line shows:** only when the anchor is money out, its key names one person (`PeopleService.personOf` succeeds), and the person has no tag yet.
  - Never on a `row:` question, a money-in question, or a weak key (anti-goal: a tag files payments for someone who shares a weak key).
- **Payments set by hand are never changed** (anti-goal). Part A already guarantees this. The extra filing in this endpoint only touches rows still waiting and not set by hand.
- **Privacy (§7):**
  - The tag never goes into metrics, logs or AI.
  - Metrics count only that a question was answered, with the existing `metrics.answered(kind, source)`.
  - No tag name goes into a metric tag or a log line.
- **Copy:**
  - Line label: `Who is {payee} to you?`
  - Payoff after a service tag: `{payee} saved as your {Tag}. Filed {n} payment(s) ({amount}) as {Category}.` with an `Undo` button.
  - After a tag that files nothing: `{payee} saved as your {Tag}.` The question stays.
  - After Undo: `Undone.`, or the person page's text `Nothing to undo: who they are was changed since.`
- **Tests:**
  - Synthetic names only (`Sample Cook`) and synthetic keys/UPI ids (see memory `synthetic-fixture-placeholder-forms`: `100000000001`).
- **Commits and PRs:**
  - No AI attribution trailer in commit messages.
  - Commitlint scopes: use `feat(shared)` / `feat(backend)` as the repo already does. There is no `people` scope.

## Review Focus

1. **A waiting row already in the tag's category** (e.g. a GUESS of Household help): Part A skips it because its category doesn't change, so it would stay waiting and the question would reappear. Expected: the endpoint files it too, and the question does not come back. Test in Task 1.
2. **The anchor set by hand to another category, with a later waiting row:** Part A keeps the hand-set row, but the waiting row is filed. Expected: the anchor is unchanged and stays out of the counts. Test in Task 1.
3. **Undo straight after a service tag from Quick sort:** every row Part A filed goes back, and the person has no tag again. Rows from item 1 keep the category they already had. Test in Task 1 (IT).
4. **Tapping a tag on a money-in anchor, or a weak key, through a stale or old client:** Expected: `422 PEOPLE_NOT_ONE_PAYEE` or `400 VALIDATION_ERROR`, nothing saved. Test in Task 1.
5. **A Family tag, then the customer picks a category:** the question files normally, and the tag stays Relative. Test in Task 2 (web) and Task 3 (phone).

---

### Task 1: Backend: `canTag` on questions and `POST /quick-sort/tag`

**Files:**
- Modify: `backend/src/main/java/com/finora/transactions/QuickSortDto.java`: add `canTag` to `Question`; add `TagRequest` and `TagResult`.
- Modify: `backend/src/main/java/com/finora/transactions/QuickSortService.java`: compute `canTag` in `question(...)`; add `tag(...)`.
- Modify: `backend/src/main/java/com/finora/transactions/QuickSortController.java`: `@PostMapping("/tag")`.
- Modify: OpenAPI snapshot plus generated types: `npm run generate:types` in `frontend`, `mobile` and `admin-portal` (the drift check covers all three).
- Test: `backend/src/test/java/com/finora/transactions/QuickSortServiceTest.java`, `backend/src/test/java/com/finora/transactions/QuickSortIT.java`

**Interfaces:**
- Produces:
  - `Question.canTag: boolean`, the last record component. JSON `canTag`.
  - `record TagRequest(@NotNull UUID anchorTransactionId, @NotNull PersonRelationship relationship, Source source, CounterpartyType who)`. `who` is the "Who is this?" answer, saved first exactly as `answer()` does.
  - `record TagResult(int filed, BigDecimal amount, String categoryName, UUID undoId, String personKey, boolean answered)`
    - `categoryName` is null for a tag that files nothing.
    - `answered` is true when the question is done (a service tag).
    - `personKey` and `undoId` feed the existing `relationship-undo` request.
  - `POST /api/v1/transactions/quick-sort/tag` → `ApiResponse<TagResult>`.

- [ ] **Step 1: Write failing tests**

  `QuickSortServiceTest`, using its existing mocks:
  - `canTag_isTrueForAPersonPaidQuestionWhoseKeyNamesOnePersonWithNoTag`
  - `canTag_isFalseForMoneyIn_rowQuestions_andAPersonAlreadyTagged`

  `QuickSortIT`, real DB, synthetic person `Sample Cook` with key `upi:samplecook@okaxis`:
  - `tag_serviceTag_filesPastAndWaitingRowsAnswersTheQuestionAndStampsThem`. Assert:
    - every money-out row not set by hand is in `Household help`;
    - `needs_category_review=false`;
    - `quick_sorted_at` is set on the rows that were waiting;
    - `filed` and `amount` equal those rows;
    - `answered=true` and `undoId != null`;
    - the next `GET /quick-sort` has no question for the payee.
  - `tag_waitingRowAlreadyInTheTagsCategory_isFiledToo` (Review Focus 1).
  - `tag_keepsARowSetByHand` (Review Focus 2).
  - `tag_thenRelationshipUndo_putsPartAsRowsBackAndClearsTheTag` (Review Focus 3).
  - `tag_familyTagFilesNothingAndLeavesTheQuestion`: `relationship=RELATIVE`. Assert `answered=false`, `filed=0`, `categoryName=null`, the question is still in the next batch with `canTag=false`, and the person setting's `family=true`.
  - `tag_moneyInAnchor_isRejected` (400 `VALIDATION_ERROR`) and `tag_weakKeyAnchor_isRejected` (422 `PEOPLE_NOT_ONE_PAYEE`). Assert nothing is saved (Review Focus 4).
  - `tag_withWho_savesTheWhoAnswerFirst`: anchor counterparty `UNKNOWN`, `who=PERSON`.

- [ ] **Step 2: Run, expect failures**
  - Run: `cd backend && ./mvnw -q test -Dtest=QuickSortServiceTest`, then `./mvnw -q verify -Dit.test=QuickSortIT -Dtest=none -Dsurefire.failIfNoSpecifiedTests=false`
  - Expected: compile errors or FAIL on the new tests only.

- [ ] **Step 3: Implement**

  `question(...)` sets `canTag = kind != MONEY_IN && anchor.getTxnType() == EXPENSE && !g.id.startsWith("row:") && personKeyOf(userId, anchor).isPresent() && untagged`.
  - Get the person key from `PeopleService.personOf`, catching `PEOPLE_NOT_ONE_PAYEE` as empty. Resolve it once per batch: build `PersonKeys` once, mirroring `personOf`, to avoid N queries.
  - "Untagged" means `PersonRelationship.ofStored(...)` is null over the person's spellings. Load all of the user's settings once per batch.
  - `askWho` questions get `canTag` the same way. The client shows the line only after "Person" is picked.

  `tag(UUID userId, TagRequest req)`, `@Transactional`, in this order:
  1. Save `who` exactly as `answer()` does.
  2. Re-read the anchor. Reject it if it isn't money out (`VALIDATION_ERROR`).
  3. Resolve `personKey` with `people.personOf`; it throws 422 for a weak key.
  4. Collect the payee's waiting rows: the same query as `answer()`, plus the anchor, keeping `needsCategoryReview && !categoryManuallySet`.
  5. `people.setPersonSettings(userId, new PersonSettingsRequest(personKey, null, req.relationship(), null))`.
  6. If `relationship.categoryName()` is present:
     - `transactionService.fileWithChosenCategory(userId, stillWaitingIds, name)` for the rows from step 4 that are still waiting.
     - `stampQuickSorted` on every step-4 row now out of review.
     - `metrics.answered(Kind.PERSON_PAID.name(), source)`.
  7. Return a `TagResult`:
     - `filed = response.filed() + stillWaitingIds.size()`;
     - `amount` = the sum of `|amount|` over those rows;
     - `categoryName`, `undoId`, `personKey`;
     - `answered` = whether the tag has a category.

  Do not call `answer()`: its `updateCategory` would re-pin over Part A's pin for no gain.

- [ ] **Step 4: Run, expect PASS**
  - Run the two commands from Step 2.
  - Then run the full unit suite: `./mvnw -q test`. Expected: all green, including `IncomeSingleEntryPointTest` (no `Type.INCOME` literal; use `== EXPENSE`).
  - Run `npm run generate:types` in all three apps, then `python3 scripts/check-openapi-drift.py`, or whichever drift script CI runs (grep `.github/workflows`). Expected: no drift.

- [ ] **Step 5: Commit** `feat(backend): quick sort can tag a person, filing their payments in one tap`

### Task 2: Web: tag line in `QuickSortCard`

**Files:**
- Modify: `frontend/src/components/QuickSortCard.tsx`
- Modify: `frontend/src/api/endpoints.ts`: `quickSortTag(req) => api.post<QuickSortTagResult>('/transactions/quick-sort/tag', req)`. Undo reuses `peopleApi.undoRelationship`.
- Modify: `frontend/src/lib/quickSortPayoff.ts`: `tagPayoffLine(result: QuickSortTagResult, tagLabel: string, payee: string, fmt): string`.
- Test: `frontend/src/components/QuickSortCard.test.tsx`, `frontend/src/lib/quickSortPayoff.test.ts`

**Interfaces:**
- Consumes:
  - Task 1's `canTag`, `POST /quick-sort/tag` and `TagResult`;
  - `RELATIONSHIP_GROUPS` and `relationshipLabel` from `frontend/src/lib/relationships.ts`;
  - `peopleApi.undoRelationship({ personKey, undoId, relationship, previousRelationship: null })`.

- [ ] **Step 1: Failing tests**
  - `shows "Who is Sample Cook to you?" with Cook, Maid, Driver, Landlord, Family, Friend, More… only when canTag`.
  - `hides the tag line when canTag is false`.
  - `hides the tag line on an askWho question until Person is picked`.
  - `Cook tap posts {anchorTransactionId, relationship: 'COOK', source, who}, shows the tag payoff and moves to the next question`.
  - `Family tap posts RELATIVE, shows "Sample Cook saved as your Relative." and keeps the same question with its category answers` (Review Focus 5). Then tapping `Personal Transfer` answers it as today.
  - `More… opens the grouped list and a pick posts that tag`.
  - `Undo on the tag payoff calls relationship-undo and shows "Undone."`
  - `a failed tag shows the card's existing error and leaves the question`.
  - `tagPayoffLine` gets exact-copy unit tests for 1 payment and for n payments.

- [ ] **Step 2: Run, expect FAIL:** `cd frontend && npx node@22 node_modules/.bin/vitest run src/components/QuickSortCard.test.tsx src/lib/quickSortPayoff.test.ts`

- [ ] **Step 3: Implement**
  - Put the line under the category answers. Chips use the card's existing secondary chip style; `More…` uses the existing menu/listbox pattern from the card.
  - After an answered tag, follow the same path as a category answer: invalidate `['quick-sort']` and the ledger queries the card already invalidates.

- [ ] **Step 4: Run, expect PASS**
  - Then run the full web suite (`npx node@22 node_modules/.bin/vitest run`), `npm run lint` and `npm run typecheck` (or `tsc --noEmit`, whichever `package.json` defines).

- [ ] **Step 5: Commit** `feat(shared): web quick sort asks who a person is and files by the tag`

### Task 3: Phone: tag line in `QuickSortPanel` (full and Dashboard variants)

**Files:**
- Modify: `mobile/src/components/QuickSortPanel.tsx`
- Create: `mobile/src/components/QuickSortTagLine.tsx`. It has its own file because the panel is 462 lines and renders the line in two variants.
- Modify: `mobile/src/api/endpoints.ts`, `mobile/src/lib/quickSortPayoff.ts`: same names as on web.
- Test: `mobile/src/components/QuickSortPanel.test.tsx`, `mobile/src/components/QuickSortTagLine.test.tsx`, `mobile/src/lib/quickSortPayoff.test.ts`

**Interfaces:**
- Consumes: as Task 2, plus `mobile/src/lib/relationships.ts` and `OptionPickerModal` for `More…`, laid out like `PersonScreen`.
- Produces: `QuickSortTagLine({ payee, disabled, onPick: (tag: Relationship) => void })`.

- [ ] **Step 1: Failing tests:** the Task 2 list, run against both `variant="full"` and `variant="compact"` (the Dashboard). Use `not.toBeOnTheScreen()`, not `waitFor(toBeNull)` (memory `waitfor-tobenull-fiber-format-blocks-timers`).

- [ ] **Step 2: Run, expect FAIL:** `cd mobile && npx node@22 node_modules/.bin/jest src/components/QuickSortPanel.test.tsx src/components/QuickSortTagLine.test.tsx src/lib/quickSortPayoff.test.ts`

- [ ] **Step 3: Implement**
  - Wire it into both variants beside the category answers.
  - Never nest `OptionPickerModal` inside another modal: the panel sits under `CategoryReviewScreen` sheets, and stacked native modals freeze iOS (memory `stacked-native-modals-freeze-ios`). Open it as a sibling.
  - Undo is a text button beside the payoff, as the person page has it.

- [ ] **Step 4: Run, expect PASS**
  - Then run the full phone suite, `npm run lint` and `npx tsc --noEmit`.

- [ ] **Step 5: Commit** `feat(shared): phone quick sort asks who a person is and files by the tag`

### Task 4: Verify end to end and open the PR

- [ ] **Step 1: Run every suite**
  - `cd backend && ./mvnw -q verify`. Run it in the background; never commit while it runs. Re-run any "too many clients" failure on its own (memory `local-full-it-run-context-and-migration-gotchas`).
  - The web and phone full suites.

- [ ] **Step 2: Local tap-through**
  - Set up the stack with the local recipe in memory `people-feature-fixes-design`: own Postgres, dev profile, synthetic user, one money-out person row and one weak-key row. Never the prod API.
  - Web in Chrome: Dashboard and full Quick sort. Tap Cook → payoff → Undo → Family → category.
  - iPhone sim and the Fynora_LowEnd Android emulator (dev build, Metro pointed at local): the same path.
  - Check the first request URL is localhost (memory `worktree-mobile-env-local-points-at-prod`).

- [ ] **Step 3: Value check on the local DB.** For the synthetic user, print each row's `category`, `category_manually_set`, `needs_category_review` and `quick_sorted_at`:
  - before the tag;
  - after the tag;
  - after Undo.

  Confirm against the Review Focus expectations.

- [ ] **Step 4: Open the PR.** The repo is public, so a PR may be opened. Body: what, why, the spec link, the test evidence, and what was not run. Merge only on Sid's explicit yes.
