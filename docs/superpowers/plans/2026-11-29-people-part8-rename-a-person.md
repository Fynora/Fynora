# People Part 8: Rename a person — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the person page the user can give someone a name ("Rahul" instead of "RAHUL KUMAR S"). Every people label uses that name, and clearing it goes back to the bank's name.

**Architecture:**
- A nullable `display_name` column on `person_settings` (migration V344).
- A new `PUT /people/person/name` endpoint, kept separate from the family switch so an older app's settings call can't clear a name.
- One label rule on the server: the user's name, else the bank's (`PayeeLabel`). The balances list, person page, payment row, share chips and Insights questions all go through that rule.
- Both apps only render server labels, so older apps show the new name with no change. The person page adds Rename and shows the bank's name underneath while a name is set.

**Tech Stack:** Spring Boot + Flyway (backend), React + Vitest (web), React Native + Jest/RNTL (phone), openapi-typescript generated types.

**Spec:** `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md`, Part 8.

## Global Constraints

- Migration `V344__person_display_name.sql` (V343 is the latest on main as of 2026-11-29; check again before committing).
- `display_name` is at most 60 characters, trimmed. Blank or null clears it. Control characters are refused.
- Only a key that identifies one payee (`CounterpartyIdentity.identifiesOnePayee`) can be renamed; anything else gets `TXN_007`.
- The AI fact sheets carry no person labels today (checked: `AiInsightMonthSheetBuilder` and `AiInsightRowSheetBuilder` use totals and ids only). This part must not add any.
- Commit subjects are lowercase, with scope backend/web/mobile/docs, and no AI trailer. Use `npx node@22`; phone jest needs `NODE_OPTIONS=--experimental-vm-modules`.
- Regenerate `backend/openapi/openapi.json` and the three `generated-types.ts` files after the DTO changes.
- **Also in scope (Sid, 2026-11-29: "make this in scope"):**
  - **The Transactions list and payment details.** A payment to a renamed person shows the name: `TransactionDto.personName`, and both apps' `rowTitle` prefers it. The bank's narration stays in the payment details.
  - **Parts 5, 7 and 10 can't miss it.** One resolver, `PersonNames`, is the only place a person's label is made. `PersonLabelGuardTest` fails if code in `com.finora.people` (where the Split screen and summary will live) calls `PayeeLabel.of` anywhere else. The spec's Part 5, 7 and 10 sections gain a line saying a joined person, the Split screen and the summary read their labels from `PersonNames`. Part 5's "a joined person uses the target's name" becomes a single change in `PersonNames` when Part 5 lands.

- **Merchant names too (Sid, 2026-11-29: "add it"):** Insights' top-merchant sentence, Reports' biggest purchases, Reports' top merchants and Advanced Reports' merchant rows show the name when every payment in the group went to one renamed person (`PersonNames.givenName`). The admin view of a customer's merchants keeps the bank's names (`topMerchantsAsBankNames`). No merchant name reaches the AI story or Ask Fyn (checked: Fyn reads category totals only).

## Review Focus

1. **A whitespace-only name** clears it rather than saving "   ". A 61-character name is refused, and so are emoji-only names with control characters; the saved name is exactly what was typed, trimmed.
2. **One person, one label everywhere:** the balances list, person page title, payment row's person, a share chip, an Insights question, the Transactions list row, the Dashboard's recent payments and the payment details sheet all read the new name right after Rename. None of them keeps showing the bank's name.
3. **Rename for someone with no settings row yet** (most people) creates the row without changing `family`. Rename for a family person keeps them family.
4. **Clearing** goes back to the newest bank name (`PayeeLabel` of the newest payment). The person page then stops showing "Bank name: …".
5. **Data rights:** the name is in the user's data export (`PersonExport.displayName`) and is removed with the account (the existing `deleteByUserId`). It is never logged.

---

### Task 1: Server — store the name, and one label rule

**Files:**
- Create: `backend/src/main/resources/db/migration/V344__person_display_name.sql` (`ALTER TABLE person_settings ADD COLUMN display_name VARCHAR(60)`)
- Modify: `entity/PersonSetting.java` (+ `displayName`), `repository/PersonSettingRepository.java` (+ `upsertDisplayName(userId, key, name)`: insert with `family=false` or update only `display_name`)
- Modify: `people/PeopleDtos.java` (+ `PersonNameRequest(@NotBlank @Size(max=200) String personKey, @Size(max=60) String displayName)`; `PersonDetailDto` + `String bankLabel`)
- Modify: `people/PeopleController.java` (+ `PUT /person/name`)
- Modify: `people/PeopleService.java` (`rename(...)`; `labels(...)` prefers display names; the share DTOs' labels go through the same rule; `person(...)` fills `bankLabel` when a name is set, else null; suggestions get the names)
- Modify: `people/PeopleSuggestions.java` (`Input` + `Map<String, String> names`, with the old constructors defaulting to an empty map; `label(t)` prefers `names.get(key)`)
- Modify: `people/PeopleData.java` (`PersonExport` + `displayName`)
- Test: `backend/src/test/java/com/finora/people/PeopleServiceIT.java`, `backend/src/test/java/com/finora/controller/PeopleControllerIT.java`, `backend/src/test/java/com/finora/people/PeopleSuggestionsTest.java`

**Interfaces:**
- Produces: `PUT /api/v1/people/person/name` body `{personKey, displayName}`, returning `ApiResponse<PersonRefDto>` (the key and the label now in force). `PersonDetailDto.bankLabel` (string or null).

- [ ] **Step 1: Failing tests (PeopleServiceIT)**
  - `renameShowsEverywhere`: a lent payment to `vpa:rahul.k` (merchant "RAHUL KUMAR S"); rename to "Rahul" →
    - `people()` label is "Rahul";
    - `person(...)` label is "Rahul" and `bankLabel` is "RAHUL KUMAR S";
    - `payment(...)`'s `person.label` is "Rahul";
    - a share from him (`link`) has `label` "Rahul";
    - `suggestions(...)` items for him have `label` "Rahul".
  - `clearingGoesBackToTheBankName`: rename, then rename to `"   "` → label "RAHUL KUMAR S", `bankLabel` null, and the row's `display_name` is NULL.
  - `renameKeepsFamily`: `setFamily(true)`, then rename → still family. Rename with no row yet → a row with `family=false`.
  - `renameRefusesAKeyThatIsNotOnePerson`: `cut:abc` → `TXN_007`.
  - `renameRefusesControlCharacters`: `"Ra\u0007hul"` → `ApiException` (`VALIDATION_FAILED`, 400).
  - `exportCarriesTheName`: `PeopleData` export → `PersonExport.displayName` is "Rahul".
- [ ] **Step 2: Run** `./mvnw -q verify -Dit.test='PeopleServiceIT#rename*+clearing*+export*' -Dtest=NoSuchTest -Dsurefire.failIfNoSpecifiedTests=false`. Expected: FAIL.
- [ ] **Step 3: Implement.** `rename` trims the name; blank becomes null. Over 60 characters (after trimming) or any control character (`Character.isISOControl`) is refused with `VALIDATION_FAILED`. Then upsert. `labels(...)`: bank labels as today, then overwrite with the user's names for those keys.
- [ ] **Step 4: Controller IT** `renameOverHttp`: PUT → 200, `data.label` "Rahul". 61 characters → 400. Blank → 200 with the bank label.
- [ ] **Step 5: `PeopleSuggestionsTest`**: an `Input` with `names = {key: "Rahul"}` → the item's label is "Rahul". Without names, unchanged.
- [ ] **Step 6: Run** the people ITs, `PeopleSuggestionsTest`, `PeopleLedgerTest`. Expected: PASS. Regenerate the spec and types. Commit `feat(backend): rename a person, and every people label uses the name`.

### Task 1b: Server — one resolver, the Transactions list, and the guard

**Files:**
- Create: `people/PersonNames.java` (`@Service`). Methods:
  - `Map<String, String> namesFor(UUID userId)`: the user's names by key;
  - `String label(Transaction t, Map<String, String> names)`: the name, else `PayeeLabel.of(t, "Unknown")`.

  `PeopleService.labels`, the share DTOs and `PeopleSuggestions.label` all go through it.
- Modify: `transactions/TransactionDto.java` (+ `String personName`, null unless the payee has a name), `TransactionService` (the list page, the single-payment read and search fill it from one `namesFor` call per request), and the Dashboard's recent transactions if they use `TransactionDto` (check while building).
- Create test: `backend/src/test/java/com/finora/people/PersonLabelGuardTest.java`. It scans `src/main/java/com/finora/people/**/*.java` and fails on any `PayeeLabel.of(` outside `PersonNames.java`, the same way `ReportRowsGuardTest` works.
- Modify: the spec, Parts 5, 7 and 10, adding one line each on reading labels from `PersonNames`.

- [ ] **Step 1: Failing tests:**
  - `TransactionServiceIT` (or `PeopleServiceIT`) `renamedPersonNamesTheirPayments`: a rename, then the transactions list item for his payment has `personName` "Rahul", and someone else's payment has null.
  - `PersonLabelGuardTest`, red against today's `PeopleService` and `PeopleSuggestions`.
- [ ] **Step 2: Implement.** Run the people ITs, the transaction ITs and the guard. Expected: PASS. Regenerate the spec. Commit `feat(backend): renamed people name their payments, through one label rule`.

### Task 2: Web — Rename on the person page

**Files:**
- Modify: `frontend/src/api/endpoints.ts` (`peopleApi.renamePerson(personKey, displayName | null)`, `PersonDetail.bankLabel?: string | null`, the `FieldsOf` check)
- Modify: `frontend/src/pages/Person.tsx`
- Test: `frontend/src/pages/Person.test.tsx`

- [ ] **Step 1: Failing tests:**
  - `Rename saves the name and shows it`: click "Rename" → an input prefilled with the current label (max length 60) → type "Rahul" → Save → `renamePerson('vpa:rahul.k', 'Rahul')`, then the page refreshes.
  - `while renamed, it shows the bank's name and offers it back`: `bankLabel: 'RAHUL KUMAR S'` → the text "Bank name: RAHUL KUMAR S" and a "Use the bank's name" button → `renamePerson(key, null)`.
  - `Cancel leaves it unchanged`: no call.
  - `a refused save shows the server's sentence`.
- [ ] **Step 2: Run** `npx node@22 node_modules/.bin/vitest run src/pages/Person.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the edit next to the title. Enter saves and Escape cancels. The input has a visible label "Name".
- [ ] **Step 4: `rowTitle` prefers `personName`:** a test in `rowTitle.test.ts` ("a renamed person's payment shows the name, not the narration"), plus `Transaction.personName?: string | null` in `src/types/index.ts`. Run vitest, `tsc -b` and eslint. Commit `feat(web): rename a person on their page, and their payments show it`.

### Task 3: Phone — the same

**Files:** `mobile/src/api/endpoints.ts`, `mobile/src/screens/PersonScreen.tsx`, `mobile/src/screens/PersonScreen.test.tsx`

- [ ] **Step 1:** The same four tests in RNTL. The edit is a `TextInput` with `maxLength={60}` and `accessibilityLabel="Name"`, plus Save and Cancel. The result is announced (`AccessibilityInfo.announceForAccessibility`), as other saves on this screen are.
- [ ] **Step 2: Run** `NODE_OPTIONS=--experimental-vm-modules npx node@22 node_modules/.bin/jest src/screens/PersonScreen.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** `ledgerRows.rowTitle` prefers `personName`, with a test in `ledgerRows.test.ts`, and the `Transaction` type gains `personName`. Then run jest, `tsc --noEmit` and eslint. Commit `feat(mobile): rename a person on their page, and their payments show it`.

### Task 4: Whole-branch checks

- [ ] Backend `./mvnw verify`, web vitest + tsc + eslint, admin tsc, phone jest + tsc + eslint. PII scan (`bash scripts/check-fixture-hygiene.sh --each origin/main HEAD`).
- [ ] Bug-and-gap pass against the Review Focus list. Fix anything found, test first.
- [ ] Ask Sid before pushing or opening a PR.
