# People list Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A searchable People list, reached from More → Money on the phone and from a sidebar link on
the web. It shows everyone the apps treat as a person, with their tag, open balance and latest payment.

**Architecture:** A new `GET /people/all` builds on the collection behind `PeopleService.candidates()`,
moved into a shared helper and used with no cap. Both apps load the list once, search it on the device,
and open the existing person page on tap. A new `people` taxonomy entry keeps the navigation analytics
and their CI checks consistent.

**Tech Stack:** Spring Boot (Java 25), React + Vite (web), React Native / Expo (phone), Jest/Vitest,
JUnit + Testcontainers ITs.

**Spec:** `docs/superpowers/specs/2026-12-06-people-list-design.md`

## Global Constraints

- Additive only: no migration, no change to `GET /people` or `/split-candidates` responses.
- Joined ids show as one person; employers-only people and non-one-person keys never show.
- Copy:
  - "People", "Search by name", "Owes you ₹X" (success ink), "You owe ₹X" (danger ink),
    "Latest payment 3 Dec", "Typed in by you".
  - No match: "No one called 'xyz'."
  - Empty list: "People you pay or get money from show up here after you import a statement."
  - Load failure: "Couldn't load your people." with "Try again".
- Synthetic fixtures only.
- No AI trailer in commits.
- Tooling: `npx -y node@22`; mobile jest needs `NODE_OPTIONS=--experimental-vm-modules`; backend needs
  JAVA_HOME = Java 25.
- Commit scopes: `feat(backend)`, `feat(shared)`, `docs`.

## Review Focus

1. A person with joined ids: one row, keyed by the main id, and a tap opens the right page.
2. More than 50 people: all of them are listed (the picker's cap must not leak in).
3. A typed-in person with no payment: listed, last in order, reading "Typed in by you".
4. Someone who is both an employer and a split friend: listed. Employer only: left out. This mirrors
   `employersOnly`.
5. Rupee amounts: paise are rounded the same way as the existing balance lines (`rupees()` helper),
   and a 0 balance never shows "Owes you ₹0".

---

### Task 1: Backend `GET /people/all`

**Files:**
- Modify: `backend/src/main/java/com/finora/people/PeopleService.java`
  - Extract the body of `candidates()` up to the label step into
    `private Map<String, LocalDate> everyonePeople(UUID userId, PayeeJoins joins)`, returning person
    key → latest date (null when there is no payment).
  - `candidates()` keeps its name filter, sort and 50 cap on top of it.
  - Add `public List<PeopleDtos.PeopleListItem> everyone(UUID userId)`.
- Modify: `PeopleDtos.java`: add
  `record PeopleListItem(String personKey, String label, LocalDate latest, boolean typed,
  PersonRelationship relationship, boolean family, BigDecimal owedToUser)`.
- Modify: `PeopleController.java`: `@GetMapping("/all") peopleAll()`.
- Test: new `backend/src/test/java/com/finora/people/PeopleListIT.java`.

**Interfaces:**
- Produces: JSON array items `{personKey, label, latest, typed, relationship, family, owedToUser}`.

Steps:
- [ ] **Step 1: Write the failing ITs** in `PeopleListIT`:
  - `all_listsPeopleWithAndWithoutBalances_newestFirst`: three person payees on dates 1, 3 and 2 Nov,
    one lent ₹700. Expect order 3, 2, 1 Nov, `owedToUser` 700.00 on the lent one and 0 elsewhere.
  - `all_joinedIdsShowOnce`: two keys joined. One row, with the main key.
  - `all_skipsShopsAndEmployersOnly`: a BUSINESS payee and a reimburse-only split part are absent. A
    person who is both an employer and a split friend is present.
  - `all_includesTypedInPerson_last`: a typed-in person (via "Whose payment" `newName` on an unclear
    payment) is `typed=true`. A typed person with no payment of their own has `latest=null` and comes
    last.
  - `all_hasNoCap`: 55 person payees, 55 rows.
  - `all_carriesTagAndFamily`: tag COOK becomes `relationship=COOK`. A legacy family flag becomes
    `family=true`.
  - `all_onlyOwnPeople`: another user's payees are absent.
- [ ] **Step 2: Run, expect FAIL (404 / missing method).**
  `cd backend && JAVA_HOME=$(/usr/libexec/java_home -v 25) ./mvnw -q verify -Dit.test=PeopleListIT -Dtest=none -Dsurefire.failIfNoSpecifiedTests=false`
- [ ] **Step 3: Implement.**
  - Labels come from `labels(userId, keys)`. A key with no label is skipped.
  - Balances come from `ledgers.forUser(userId, joins).balances()`.
  - Tags come from `relationships(userId)`, family from `familyKeys(userId)`.
  - Sort: latest descending (nulls last), then label, then key.
- [ ] **Step 4: Run `PeopleListIT`, `PeopleServiceIT`, `PaymentPeopleIT` and `BillSplitIT`
  (candidates' users). Expect PASS.**
- [ ] **Step 5: Regenerate the OpenAPI spec and all three `generated-types.ts`**: frontend, mobile,
  and admin-portal (`npm run generate:types`).
- [ ] **Step 6: Commit**
  `feat(backend): list everyone in People, with tag, balance and latest payment`.

### Task 2: Taxonomy entry and coverage map

**Files:**
- Modify both taxonomy files (`frontend/src/navigation/taxonomy.ts` and
  `mobile/src/navigation/taxonomy.ts`): add `{ id: 'people', group: 'money', label: 'People' }` after
  transactions.
- Modify `scripts/check-nav-tracking-coverage.py`: `WEB_ROUTES["/app/people"] = "people"` and
  `MOBILE_SCREENS["People"] = "people"`.
- Modify `docs/superpowers/specs/2026-09-23-shared-nav-taxonomy-design.md`: add a dated amendment
  line.
- If `scripts/build-nav-dashboard.py` reads the taxonomy, regenerate
  `ops/monitoring/grafana/dashboards/navigation-usage.json`.

Steps:
- [ ] **Step 1:** Run the drift script, the coverage script with `--self-test`, and the coverage script
  itself. Expect a failure now only if a destination has no screen. Tasks 3 and 4 add the screens, so
  commit this task together with them.

### Task 3: Web People page and sidebar link

**Files:**
- Create: `frontend/src/pages/People.tsx` and `People.test.tsx`.
- Modify:
  - `frontend/src/App.tsx`: route `/app/people`.
  - `frontend/src/components/Sidebar.tsx`: link after Transactions, id `people`.
  - `frontend/src/api/endpoints.ts`: `people.all()`.
  - `frontend/src/lib/people.ts`: `peopleSubLine(item)` and a `filterPeople(items, q)` helper.

Steps:
- [ ] **Step 1: Write failing tests.**
  - `filterPeople` ignores case and returns all items for a blank query.
  - `peopleSubLine`:
    - 700 gives "Owes you ₹700";
    - -1200 gives "You owe ₹1,200";
    - 0 with a date gives "Latest payment 3 Dec";
    - typed with no date gives "Typed in by you".
  - The page:
    - renders rows in server order with tag chips (legacy family with no tag shows "Family");
    - search narrows the rows and shows "No one called 'zz'.";
    - shows the empty-state copy;
    - on failure shows "Couldn't load your people." and retries;
    - a row links to `/app/people/<encoded key>`.
  - Sidebar shows People after Transactions and calls `trackNavigation`.
- [ ] **Step 2: Run vitest on those files, expect FAIL.**
- [ ] **Step 3: Implement**, using existing card and row styling from `Ledger.tsx` and
  `relationshipLabel`.
- [ ] **Step 4: Run the full vitest, tsc and eslint, expect PASS.**

### Task 4: Phone People screen and More row

**Files:**
- Create: `mobile/src/screens/PeopleScreen.tsx` and `PeopleScreen.test.tsx`.
- Modify:
  - `mobile/src/navigation/AppTabs.tsx`: `MoreStack.Screen name="People"`, plus its param list.
  - `mobile/src/screens/MoreScreen.tsx`: `people: { screen: 'People', icon: 'people-outline' }`.
  - `mobile/src/api/endpoints.ts`: `peopleAll`.
  - `mobile/src/lib/people.ts`: the same two helpers as web.

Steps:
- [ ] **Step 1: Write failing tests.**
  - The same helper cases as web.
  - The screen: rows, search, empty state, error and Try again, and a tap that navigates to `Person`
    with the key.
  - `MoreScreen.test` sees the People row in Money.
- [ ] **Step 2: Run jest on those files, expect FAIL.**
- [ ] **Step 3: Implement**, using a `FlatList` so long lists stay smooth, plus the existing
  `MenuRow` and person-row styles.
- [ ] **Step 4: Run the full jest, tsc and eslint. Run the nav drift and coverage scripts. Expect
  PASS.**
- [ ] **Step 5: Commit** Tasks 2–4: `feat(shared): People list on web and phone, from More and the
  sidebar`.

### Task 5: Verify and PR

- [ ] Full backend verify (in the background, one heavy job at a time).
- [ ] Tap-through on a local backend with synthetic data, on web (Chrome), the iPhone simulator and
  the Android emulator. Data:
  - a joined person;
  - a tagged cook;
  - a lent friend and a borrowed friend;
  - a typed-in person;
  - a shop;
  - an employer.
  For each person, check the rows against a database query of their balance and latest date.
- [ ] Open the PR with the tap-through values. Merge only on Sid's yes.
