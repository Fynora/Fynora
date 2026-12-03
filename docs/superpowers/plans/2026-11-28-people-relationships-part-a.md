# Relationships in People, Part A: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer tags a person with a relationship on the person page; a service tag files that person's past and future money-out payments into its category, and family tags replace the Family switch.

**Architecture:** The tag lives on `person_settings`. Saving a service tag runs the payee memory that "apply to all similar" already uses (`learn` + `pin`) and re-files the payee's money-out rows not set by hand, recording each row's previous `CategoryChoice` and the previous pin so Undo can put them back. Family tags keep `person_settings.family` in step so every current reader works unchanged.

**Tech Stack:** Spring Boot / JPA / Flyway / Postgres (backend), React + Vite + Vitest (web `frontend/`), React Native + Expo + Jest (phone `mobile/`).

**Spec:** `docs/superpowers/specs/2026-11-28-people-relationships-design.md` (approved by Sid 2026-11-28). Part C (Quick sort) gets its own plan after this merges.

## Global Constraints

- Tags (exact enum values): `SPOUSE, PARENT, CHILD, SIBLING, RELATIVE, FRIEND, FLATMATE, COLLEAGUE, LANDLORD, TUTOR, DOCTOR, COOK, MAID, DRIVER, GARDENER, WATCHMAN, DHOBI, OTHER`.
- Groups: family = SPOUSE..RELATIVE; shared money = FRIEND, FLATMATE, COLLEAGUE; service = LANDLORD..DHOBI; other = OTHER.
- Service categories: LANDLORD → `Rent`; TUTOR → `Education`; DOCTOR → `Health`; COOK, MAID, DRIVER, GARDENER, WATCHMAN, DHOBI → `Household help`.
- New system category name exactly `Household help`, icon token `home`, colour `teal`.
- Only money out (`Transaction.Type.DEBIT`) is filed. Only keys where `CounterpartyIdentity.identifiesOnePayee(key)` is true.
- Rows with `categoryManuallySet = true` are never changed, except rows this feature itself filed (tracked in the filings table).
- `person_settings.family = true` exactly when the tag is in the family group.
- Old apps: `PUT /people/person/settings {personKey, family}` with no `relationship` keeps working (spec §5.3 rules).
- No tag data to shared corpus, AI prompts, analytics events or logs. Synthetic fixtures only (`100000000001`-style refs, invented names).
- Migration number V343 (V342 is held by PR #2666). Re-check `origin/main` and open branches right before writing it.
- Commit messages carry no AI attribution trailer (repo CLAUDE.md). Use the worktree's absolute path `/Users/sid/Downloads/finora-relationships` for every command.
- Phone: Node 22 (`npx node@22`) for jest, per memory rule.

## Review Focus

1. A person with both money in and money out: only the DEBIT rows move; credits keep their category and the pin is written for DEBIT only. Test in Task 4.
2. Old app sends `family: false` for a person tagged COOK: tag stays COOK, family stays false. Test in Task 3.
3. Customer recategorises a tag-filed row by hand after tagging, then presses Undo: that row keeps the customer's choice (restore guarded by "still in tag category"). Test in Task 5.
4. A customer who already owns a category named `household help` (any case): migration does not fail, their category is reused, tagging files into it. Test in Task 2 and Task 4.
5. Switching COOK → LANDLORD: rows COOK filed (now marked manual) move to Rent; rows the customer set by hand stay. Test in Task 4.

---

### Task 1: Measurement gate (spec §5.5) — no repo code

**Files:** throwaway probe under the session scratchpad only (never in the repo).

- [ ] **Step 1:** Read `CategorizationService.suggest` and `suggestReadOnly` and `FynCategorizationFallbackService.suggest/suggestReadOnly`. Confirm, with a citation, that a pinned (`chosenByUser`) saved category is returned without a model call and that it is checked before `ShopTradeCategory` and the `PersonToPersonTransferDetector` step.
- [ ] **Step 2:** Over the real corpus (`scripts/corpus-run.py` setup; corpus lives outside the repo), list every money-out row to a key that `identifiesOnePayee` and that `CounterpartyTyping` types as PERSON. For each, record today's category and `DecisionSource`.
- [ ] **Step 3:** For those payees, simulate "pin category X for (key, DEBIT)" + `learn`, re-run `suggest` on each row, and count rows that land in X versus rows where an earlier step wins (name the step).
- [ ] **Step 4:** Record counts (no real names or values) in the PR description draft. **Stop rule:** if an earlier step wins on more than a handful of rows, stop and bring Sid the counts and the winning steps before Task 4. Otherwise continue; the copy says "Payments to <name> file as …" for past rows and stays soft for future ones ("Fynora will remember this").

### Task 2: Migration V343, entity, Household help category

**Files:**
- Create: `backend/src/main/resources/db/migration/V343__person_relationships.sql`
- Modify: `backend/src/main/java/com/finora/entity/PersonSetting.java`, `backend/src/main/java/com/finora/repository/PersonSettingRepository.java`, `backend/src/main/java/com/finora/util/DefaultCategories.java`
- Create: `backend/src/main/java/com/finora/entity/PersonRelationshipFiling.java`, `backend/src/main/java/com/finora/repository/PersonRelationshipFilingRepository.java`
- Test: `backend/src/test/java/com/finora/people/PersonRelationshipMigrationIT.java`

**Interfaces — Produces:**
- `person_settings.relationship VARCHAR(20) NULL` with `CHECK (relationship IN (<the 18 values>))`; backfill `relationship = 'RELATIVE' WHERE family`.
- Table `person_relationship_filings(id UUID PK, user_id UUID NOT NULL REFERENCES users ON DELETE CASCADE, person_key VARCHAR(200) NOT NULL, relationship VARCHAR(20) NOT NULL, txn_id UUID NOT NULL REFERENCES transactions ON DELETE CASCADE, category_id UUID NOT NULL, previous_category_id UUID NULL, previous_manually_set BOOLEAN NOT NULL, previous_needs_review BOOLEAN NOT NULL, previous_decision_source VARCHAR(40) NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`, index `(user_id, person_key)`. Fields mirror `Transaction.CategoryChoice` exactly; add any field `CategoryChoice` has that this list misses.
- Table `person_relationship_pin_backups(user_id, person_key, previous_category_id NULL, previous_pinned BOOLEAN NULL, existed BOOLEAN NOT NULL, created_at)`, PK `(user_id, person_key)`, cascade on user. (One row per person: the pin state before the latest tag save.)
- `Household help` seeded for every user per V123's pattern (`lower(name)` NOT EXISTS guard, icon `home`, colour `teal`, `is_system = true`); `DefaultCategories.ICON_AND_COLOR.put("Household help", new String[]{"home", "teal"})` placed after `Rent`.
- `PersonSetting.getRelationship(): String` / `setRelationship(String)`; `PersonSettingRepository.upsertRelationship(UUID userId, String personKey, String relationship, boolean family): int`.

- [ ] **Step 1: Failing IT** `PersonRelationshipMigrationIT`: (a) a `family = true` row reads `relationship = RELATIVE`; (b) inserting `relationship = 'BOSS'` fails the CHECK; (c) a user who had `household help` before keeps exactly one category whose `lower(name) = 'household help'` with their casing and `is_system = false`; (d) a user without it gets `Household help`, `is_system = true`, icon `home`, colour `teal`. (For (a)/(c), seed via the Flyway test-callback pattern the other migration ITs use; if none fits, assert on the SQL's effect by running the migration's statements against seeded rows.)
- [ ] **Step 2:** Run `./mvnw -q verify -Dit.test=PersonRelationshipMigrationIT -Dtest=none -DfailIfNoTests=false` — FAIL.
- [ ] **Step 3:** Write V343, entities, repositories, `DefaultCategories` entry.
- [ ] **Step 4:** Re-run — PASS. Also run `DefaultCategories`' existing tests and `AccountPurgeSweepServiceIT` (new tables must purge).
- [ ] **Step 5:** Commit `feat(people): store a relationship per person (V343)`.

### Task 3: Tag model and settings endpoint (no filing yet)

**Files:**
- Create: `backend/src/main/java/com/finora/people/PersonRelationship.java`
- Modify: `PeopleDtos.java` (`PersonSettingsRequest`, `PersonDto`, `PersonDetailDto`), `PeopleService.java` (`setPersonSettings`, `balances`, `person`), `PeopleData.java` (`PersonExport`)
- Test: `backend/src/test/java/com/finora/people/PersonRelationshipTest.java`, `PeopleServiceIT.java` (add cases)

**Interfaces — Produces:**
- `enum PersonRelationship { …18 values…; Group group(); Optional<String> categoryName(); boolean family(); }` with `enum Group { FAMILY, SHARED_MONEY, SERVICE, OTHER }`.
- `record PersonSettingsRequest(@NotBlank @Size(max=200) String personKey, Boolean family, PersonRelationship relationship, Boolean clearRelationship)` — `family` becomes nullable `Boolean`; validation: at least one of `family`, `relationship`, `clearRelationship` present.
- `PersonDto` and `PersonDetailDto` gain `PersonRelationship relationship` (nullable), placed after `family`.
- `PersonExport(String personKey, boolean family, String relationship)`.

Rules for `setPersonSettings` (spec §5.3): `relationship` given → save it, `family = relationship.family()`; `clearRelationship = true` → tag null, family false; only `family` given → `true`: if current tag not family-group, set `RELATIVE`; `false`: if current tag family-group, clear it, else leave tag. Service tags do not file in this task.

- [ ] **Step 1: Failing tests.** `PersonRelationshipTest`: `COOK.categoryName() == Optional.of("Household help")`, `LANDLORD → "Rent"`, `TUTOR → "Education"`, `DOCTOR → "Health"`, `FRIEND.categoryName().isEmpty()`, `SPOUSE.family() == true`, `FLATMATE.family() == false`, every value has a group. `PeopleServiceIT`: `familyOnlyTrueSetsRelative`, `familyOnlyTrueKeepsSpouse`, `familyOnlyFalseClearsSibling`, `familyOnlyFalseLeavesCook` (Review Focus 2), `relationshipSetsFamilyFlag`, `clearRelationship`, `personDetailCarriesRelationship`, `exportCarriesRelationship`, `requestWithNothingIsRefused` (400).
- [ ] **Step 2:** Run them — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them, plus `PeopleSuggestionsTest`, `PeopleFiguresIT`, `PeopleAndRecurringBreaksIT` — PASS.
- [ ] **Step 5:** Commit `feat(people): relationship tags on person settings, family kept in step`.

### Task 4: Filing for service tags, with preview

**Files:**
- Create: `backend/src/main/java/com/finora/people/PersonRelationshipFilingService.java`
- Modify: `PeopleService.setPersonSettings` (delegate filing), `PeopleController.java` (preview endpoint), `TransactionService.java` (expose `samePayeeRows` or a payee-key variant as package-visible/public helper if needed; do not duplicate its query)
- Test: `backend/src/test/java/com/finora/people/PersonRelationshipFilingIT.java`

**Interfaces — Produces:**
- `GET /api/v1/people/person/relationship-preview?key=&relationship=` → `record RelationshipPreviewDto(String categoryName, int willFile, int keptAsSet)`; for a non-service tag `categoryName = null, willFile = 0, keptAsSet = 0`.
- `PersonRelationshipFilingService.file(UUID userId, String personKey, PersonRelationship tag): int` — called by `setPersonSettings` after saving a service tag; returns rows re-filed. Steps (one transaction): back up the current pin for `(key, DEBIT)` into `person_relationship_pin_backups` (upsert); resolve category via `categorizationService.resolveOrCreateCategory(userId, name)`; `learn` from the payee's latest DEBIT row; `pin(userId, key, DEBIT, categoryId)`; target rows = payee DEBIT rows with `!categoryManuallySet` **plus** rows in `person_relationship_filings` for this person still in their filing's `category_id`; for each, insert a filing row with its previous `CategoryChoice`, then mark chosen exactly as `TransactionService.markChosen` does (reuse it, do not copy); save all; `reconciliationService.reconcileIfInvestmentExclusionMayChange`; audit `PERSON_RELATIONSHIP_SET` with `{relationship, previousRelationship, filed}` (no names, no amounts). Delete this person's older filing rows once superseded.
- Refuses (`PEOPLE_*` error, 400) a key that does not `identifiesOnePayee`. No `sharedCorpusService.recordObservation` call.
- `PersonSettingsResponse(int filed)` returned by `PUT /person/settings` instead of `Void` (additive: old apps ignore `data`).

- [ ] **Step 1: Failing IT** `PersonRelationshipFilingIT` (synthetic data): `cookFilesDebitRowsIntoHouseholdHelp`; `creditsUntouched` (Review Focus 1); `manualRowsUntouched`; `pinWrittenForDebitOnly`; `nextImportedRowLandsInHouseholdHelp` (run `categorizationService.suggest` on a fresh row for the key); `weakKeyRefused`; `friendTagFilesNothing`; `previewCountsMatchFiling`; `existingLowercaseCategoryReused` (Review Focus 4); `cookThenLandlordMovesTagFiledRows` (Review Focus 5); `noCorpusObservation`; `auditCarriesNoName`.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run, plus `TransactionServiceIT`/category-change ITs that cover `applyChosenCategory` — PASS.
- [ ] **Step 5:** Commit `feat(people): a service tag files the person's payments into its category`.

### Task 5: Undo

**Files:**
- Modify: `PersonRelationshipFilingService.java`, `PeopleController.java`, `UserMerchantCategoryResolutionService.java` + its repository (pin restore)
- Test: `PersonRelationshipFilingIT.java` (add cases)

**Interfaces — Produces:**
- `POST /api/v1/people/person/relationship-undo { personKey, undoId (nullable), relationship (the tag that save set, required), previousRelationship (nullable) }` (relationship added in the 2026-12-03 review: Tasks 7 and 9 pass it) → `record RelationshipUndoDto(int restored)`.
- `UserMerchantCategoryResolutionService.restorePin(UUID userId, String key, Transaction.Type direction, UUID previousCategoryId, Boolean previousPinned, boolean existed): void` — puts back the backed-up row, or deletes the row if it did not exist.
- Undo: restore each filing row via `TransactionService.restoreCategoryChoice(userId, txnId, previousChoice, filing.categoryId)`; restore the pin from the backup; set the tag back to `previousRelationship` (family kept in step) without filing; delete the filings and backup; audit `PERSON_RELATIONSHIP_UNDONE`. The learned confirmation from `learn` stays (spec §5.4 gap); note it in the code comment and PR.

- [ ] **Step 1: Failing tests:** `undoRestoresEveryRow`; `undoKeepsRowChangedByHandSince` (Review Focus 3); `undoRestoresPreviousPin`; `undoRemovesPinThatDidNotExist`; `undoPutsBackPreviousTag`; `undoTwiceIsHarmless`.
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement. **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit `feat(people): undo a relationship tag`.

### Task 6: Backend wrap-up: OpenAPI and full verify

- [ ] **Step 1:** Regenerate OpenAPI and both clients' `generated-types.ts` with the repo's existing script; confirm the diff only adds (no removed or narrowed fields; `family` now optional in the request is a widening).
- [ ] **Step 2:** `cd /Users/sid/Downloads/finora-relationships/backend && ./mvnw verify` in the background — 0 failures. Do not commit while it runs (memory rule).
- [ ] **Step 3:** Commit `chore(api): regenerate OpenAPI for relationships`. Push, open PR 1 (repo is public), label nothing until ready.

### Task 7: Web person page

**Files:**
- Modify: `frontend/src/api/endpoints.ts` (`peopleApi.setRelationship(personKey, relationship | null): Promise<{filed:number}>`, `peopleApi.relationshipPreview(personKey, relationship)`, `peopleApi.undoRelationship(personKey, previous)`), `frontend/src/pages/Person.tsx` (replace Family switch at line ~125)
- Create: `frontend/src/lib/relationships.ts` (labels, groups, category name per tag; mirrors `PersonRelationship`)
- Test: `frontend/src/pages/Person.test.tsx`, `frontend/src/lib/relationships.test.ts`

Copy (spec §5.1): heading "Who is {name} to you?"; picker grouped Family / Shared money / Service / Other plus "None"; helper for service tags "Payments to {name} file as {category}."; for family tags "Money with family is never asked about as a loan."; confirm "File {n} payments to {name} as {category}?" + "{k} you set yourself stay as they are." (omit line when k = 0; skip the confirm when n = 0); snackbar "Saved" with Undo.

- [ ] **Step 1: Failing tests:** picker shows current tag; choosing COOK calls preview then shows the confirm text with n/k; confirming calls `setRelationship` and shows Undo; Undo calls `undoRelationship` with the previous tag; choosing SPOUSE saves without confirm and shows the family helper; "None" sends `clearRelationship`; an old `family: true` person with no tag shows Relative.
- [ ] **Step 2:** `npx vitest run src/pages/Person.test.tsx src/lib/relationships.test.ts` — FAIL. **Step 3:** Implement. **Step 4:** PASS, then `npm run lint && npm run typecheck && npx vitest run`.
- [ ] **Step 5:** Commit `feat(web): pick a relationship on the person page`.

### Task 8: Web drift question

**Files:** the web category-change flow that sends `CategoryScope.SIMILAR` (find via `similarSummary` usage in `frontend/src`), `peopleApi.person`.

- [ ] **Step 1: Failing test:** changing the category of a payment whose person has a service tag (to a category other than the tag's) asks "Is {name} still your {tag}?"; No sends `clearRelationship` and applies the change as chosen (all similar included); Yes keeps the tag and changes only that payment (spec §5.6, Sid 2026-12-03 "Offer to remove tag").
- [ ] **Step 2–4:** FAIL → implement → PASS (+ lint/typecheck/full vitest).
- [ ] **Step 5:** Commit `feat(web): ask whether a tag still holds after re-filing its person`. Push, open PR 2.

### Task 9: Phone person page and drift question

**Files:** `mobile/src/api/endpoints.ts`, `mobile/src/screens/PersonScreen.tsx` (Family switch at ~158), `mobile/src/lib/relationships.ts`, the phone category-change sheet; tests beside them.

Same behaviour and copy as Tasks 7–8. Use the existing picker/sheet components; no nested native modals over the person screen's sheet (memory: stacked native modals freeze iOS).

- [ ] **Step 1:** Failing jest tests mirroring Task 7 and Task 8 cases.
- [ ] **Step 2–4:** `cd mobile && npx node@22 node_modules/.bin/jest <files>` FAIL → implement → PASS, then lint, `tsc --noEmit`, full jest.
- [ ] **Step 5:** Commit `feat(mobile): relationship picker and drift question`. Push, open PR 3 (ships with next store build).

### Task 10: End-to-end verification

- [ ] **Step 1:** Local backend (worktree env pointing at localhost, not prod — memory rule) + web in Chrome: tag a synthetic person COOK, see rows move to Household help, Undo, see them return; check DB rows for filings/backup cleared.
- [ ] **Step 2:** Phone on simulator against local backend: same flow; Family-only old path checked by sending the old request shape with curl.
- [ ] **Step 3:** Corpus value-level re-run of Task 1's measurement on the built code; before/after counts in PR 1.
- [ ] **Step 4:** Report what was and was not verified, with the commands' output.
