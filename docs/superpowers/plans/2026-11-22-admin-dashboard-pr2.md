# Admin Dashboard Redesign — PR 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan
> task-by-task (Sid's rule: native execution, no subagents). Steps use checkbox (`- [ ]`) syntax.

**Goal:** "Waiting on us" shows everything a person is waiting on (new tickets, failing payments,
store-review robots with one-click marking, what is on me, the work queues), every row's link shows
only to admins who can open it, and "Imports and system" warns about failure reasons and changed
bank formats.

**Architecture:** Three small backend additions: one shared store-review-robot rule (count on the
overview, a Users-list filter, a bulk mark-internal endpoint that re-checks the rule), and a `mine`
flag on decision-queue rows. Everything else reads endpoints that already exist; each new home panel
is its own permission-gated React Query call. Overview-sourced rows stay in `needsAttentionItems` so
the notification bell keeps the same list.

**Tech Stack:** Spring Boot 3 / Java, JdbcTemplate native SQL, Postgres ITs (`*IT`, run by
`verify`); React 18 + Vite + React Query + Tailwind, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-22-admin-dashboard-redesign-design.md` (PR 2 of the three
in "Calls Claude made"; band 1 and band 5, "Store-review robot accounts", "Rules", "Backend changes
needed").

## Global Constraints

- Customer = `DashboardCustomerCounts.CUSTOMER` (Activation's rule plus the bootstrap guard). Do not
  write a second copy of it.
- Suspected robot = customer AND `u.sign_in_method = 'GOOGLE'` AND `u.phone_verified = false` AND no
  `statement_imports` row at all (deleted ones included: an account that ever imported is a person)
  AND `u.email ~* '^[a-z]+\.[0-9]{5}@gmail\.com$'`. One SQL fragment, used by all three callers.
- Marking is the existing `AdminUserService.setInternal(acting, id, true)`: one
  `USER_INTERNAL_ACCOUNT_SET` audit row per changed account, nothing for an unchanged one.
- No customer name, email, file name, or free text on home. Home shows robot counts only.
- "This week" = the last 7 days including today in `Asia/Kolkata`: from IST midnight 6 days ago.
- A panel whose request fails says "Couldn't load …" only when it has no data; a panel the admin
  lacks permission for makes no request and renders nothing.
- A link renders only when the admin holds the permission its page needs (the Sidebar's own gates).
- Commit header: lowercase, ≤ 100 chars, scope from the enum (`admin-portal`, `backend`). No
  `Co-Authored-By` or any AI line.
- Admin tests on Node 22: `npx --yes node@22 node_modules/.bin/vitest run`. Backend ITs only run under
  `./mvnw verify`; never commit while `verify` runs. At most 2 heavy builds at once.

## Review Focus

1. **The bulk mark trusts the client.** The endpoint gets ids from the browser; a stale list or a
   crafted request could name a real customer, an admin, or an already-internal account. Each id is
   re-checked against the robot rule server-side; anything else is skipped and counted, never marked.
   Pinned in Task 2.
2. **Link to a page the admin can't open.** Today every waiting row links regardless of permission.
   Pinned in Task 5 for overview rows and Task 7 for the new ones.
3. **"On you: N tickets" counts closed tickets.** A claim is never cleared when a ticket is resolved,
   so `claim=MINE` alone counts finished work. Count `OPEN` + `IN_PROGRESS` only. Pinned in Task 7.
4. **A real customer with a robot-shaped address.** The rule is a suggestion; a person confirms on
   Users. A customer who verifies a phone or imports drops out by itself. Pinned in Task 1.
5. **Bell drift.** The bell must show the same overview rows as home, robots row included, and hide
   the same links. Pinned in Task 5.

---

### Task 1: Store-review robot rule and its overview count

**Files:**
- Create: `backend/src/main/java/com/finora/service/StoreReviewRobotRule.java`
- Modify: `backend/src/main/java/com/finora/service/DashboardCustomerCounts.java`,
  `backend/src/main/java/com/finora/dto/AdminDtos.java` (`NeedsAttentionDto`),
  `backend/src/main/java/com/finora/service/AdminOperationalDashboardService.java`
- Test: `backend/src/test/java/com/finora/service/DashboardCustomerCountsIT.java`,
  `backend/src/test/java/com/finora/service/AdminOperationalDashboardServiceTest.java`

**Interfaces:**
- Produces: `StoreReviewRobotRule.PREDICATE` (`static final String`, SQL over alias `u`, includes
  `DashboardCustomerCounts.CUSTOMER`); `DashboardCustomerCounts.suspectedStoreReviewRobots(): long`;
  `NeedsAttentionDto` appended field `long suspectedStoreReviewRobots`.

- [ ] **Step 1: Write the failing IT** `suspectedStoreReviewRobots_countsOnlyTheRobotShape` in
  `DashboardCustomerCountsIT`. Build addresses in the test from random letters and five random
  digits as `letters + "." + digits + "@" + "gmail.com"` (assembled at runtime so the repository's
  data guard sees no literal address). Matching: one such account (GOOGLE, phone unverified, no
  import), and the same shape in upper case. Not matching: same with phone verified; same with one
  import that is then soft-deleted; PASSWORD sign-in; `internal_account = true`; ADMIN scope; no dot
  between letters and digits; four digits; another mail domain. Assert `before + 2`.
- [ ] **Step 2:** `./mvnw -B verify -Dit.test=DashboardCustomerCountsIT -Dtest=NoSuchTest
  -Dsurefire.failIfNoSpecifiedTests=false`. Expected: compile failure (method missing).
- [ ] **Step 3:** Implement the rule and the count (`SELECT COUNT(*) FROM users u WHERE ` + PREDICATE).
  Class doc: Sid 2026-11-22, why a person confirms (spec "Store-review robot accounts").
- [ ] **Step 4:** Re-run. Expected: PASS.
- [ ] **Step 5:** Failing unit test in `AdminOperationalDashboardServiceTest`: mocked count 3 shows as
  `needsAttention().suspectedStoreReviewRobots() == 3`. Run, see it fail, wire it, see it pass.
- [ ] **Step 6: Commit** `feat(backend): count suspected store-review robot accounts for the admin home`.

### Task 2: Users-list robot filter and bulk mark internal

**Files:**
- Modify: `backend/src/main/java/com/finora/service/adminusers/UserListFilter.java` (append
  `Boolean storeReviewRobots`), `.../adminusers/AdminUserListQuery.java` (clause),
  `backend/src/main/java/com/finora/controller/AdminUserController.java`,
  `backend/src/main/java/com/finora/service/AdminUserService.java`, `backend/src/main/java/com/finora/dto/`
  (request/response records)
- Test: `backend/src/test/java/com/finora/controller/AdminUserControllerIT.java`,
  `backend/src/test/java/com/finora/service/adminusers/UserListFilterTest.java`, and update every
  `UserListFilter.of(...)` / `new UserListFilter(...)` caller (`PagedListSortEndsOnIdIT`,
  `AdminUserListQueryPlanIT`).

**Interfaces:**
- Consumes: `StoreReviewRobotRule.PREDICATE`.
- Produces: `GET /admin/users?storeReviewRobots=true` (`USER_VIEW`);
  `POST /admin/users/store-review-robots/mark-internal` body `{ "userIds": [uuid…] }` (1–100 ids,
  `USER_UPDATE`) → `StoreReviewRobotMarkResultDto(int marked, int skipped)`;
  `AdminUserService.markStoreReviewRobotsInternal(UUID actingAdminId, List<UUID> ids)`.

- [ ] **Step 1: Failing ITs** in `AdminUserControllerIT`:
  - `list_storeReviewRobotsFilter_returnsOnlyRobotShapedAccounts` (one robot, one look-alike with a
    verified phone: only the robot's id comes back).
  - `markStoreReviewRobotsInternal_marksRobots_skipsEveryoneElse`: ids = [robot, real customer,
    ADMIN-scope account, already-internal robot, random unknown uuid] → `marked 1, skipped 4`; robot now
    internal; exactly one `USER_INTERNAL_ACCOUNT_SET` audit row for the robot and none for the others.
  - `markStoreReviewRobotsInternal_needsUserUpdate` → 403 with only `USER_VIEW`.
  - `markStoreReviewRobotsInternal_rejectsEmptyOrOver100Ids` → 400.
- [ ] **Step 2:** Run (single-IT command as in Task 1). Expected: FAIL (404 / unknown param).
- [ ] **Step 3:** Implement. The service selects `SELECT u.id FROM users u WHERE u.id IN (:ids) AND `
  + PREDICATE, calls `setInternal(acting, id, true)` for each match in one transaction, and returns
  `marked = matches.size()`, `skipped = distinct ids − marked`. The filter clause is
  `AND (` + PREDICATE + `)` when `storeReviewRobots` is true; `isUnfiltered()` includes it.
- [ ] **Step 4:** Re-run. Expected: PASS. Run `UserListFilterTest` and the two touched ITs too.
- [ ] **Step 5: Commit** `feat(backend): list suspected store-review robots and mark them internal in one go`.

### Task 3: Decision-queue rows say which are mine

**Files:**
- Modify: `backend/src/main/java/com/finora/dto/DecisionQueueRowDto.java` (append `boolean mine`),
  `backend/src/main/java/com/finora/service/DecisionQueueService.java` (`list(boolean, boolean, UUID callerId)`),
  `backend/src/main/java/com/finora/controller/AdminDecisionQueueController.java`
- Test: `backend/src/test/java/com/finora/service/DecisionQueueServiceTest.java`,
  `backend/src/test/java/com/finora/controller/AdminDecisionQueueControllerIT.java`

**Interfaces:**
- Produces: `DecisionQueueRowDto.mine` — true only when the row's review is assigned to `callerId`.

- [ ] **Step 1: Failing unit test** `rowIsMineOnlyWhenAssignedToTheCaller`: two statement holds,
  one assigned to the caller, one to another admin, plus an unassigned held import → `mine` is
  `true, false, false`.
- [ ] **Step 2:** Run `./mvnw -B test -Dtest=DecisionQueueServiceTest`. Expected: compile failure.
- [ ] **Step 3:** Implement; the controller passes `currentUser.id()`. Update other `list(...)`
  callers and `new DecisionQueueRowDto(...)` uses in tests.
- [ ] **Step 4:** Re-run plus `AdminDecisionQueueControllerIT`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): decision queue rows say whether the signed-in admin holds them`.

### Task 4: Regenerate the API spec and client types

- [ ] **Step 1:** Own throwaway Postgres (`docker run -d --rm --name bose-openapi-db -e POSTGRES_DB=finora
  -e POSTGRES_USER=finora -e POSTGRES_PASSWORD=finora -p 5440:5432 postgres:16-alpine`), then
  `./mvnw -DskipTests package` and `DB_HOST=localhost DB_PORT=5440 DB_NAME=finora DB_USER=finora
  DB_PASSWORD=finora ./scripts/generate-openapi-spec.sh`; `npm run generate:types` in `admin-portal`,
  `frontend`, `mobile`. Stop the container.
- [ ] **Step 2:** `git diff --stat` shows only the new fields, param and endpoint. Add
  `suspectedStoreReviewRobots` to `NeedsAttentionDto`, `mine` to `DecisionQueueRow`, and
  `storeReviewRobots?` to `UserListFilters` in `admin-portal/src/types/index.ts`; add
  `adminUsersApi.markStoreReviewRobotsInternal(userIds)` to `endpoints.ts`. Fix test fixtures
  `tsc -b` flags.
- [ ] **Step 3: Commit** `chore(admin-portal): regenerate api types for robots, mark internal and my holds`.

### Task 5: Overview rows: robots row, links only for admins who can open them

**Files:**
- Modify: `admin-portal/src/lib/needsAttentionItems.ts`, `admin-portal/src/pages/Dashboard.tsx`
  (`NeedsAttentionSection`), `admin-portal/src/components/NotificationBell.tsx`
- Test: `admin-portal/src/lib/needsAttentionItems.test.ts`, `admin-portal/src/pages/Dashboard.test.tsx`,
  `admin-portal/src/components/NotificationBell.test.tsx`

**Interfaces:**
- Produces: `NeedsAttentionItem.linkPermission: string | readonly string[] | null`;
  `canOpenLink(item, hasPermission): boolean` exported from `needsAttentionItems.ts`.
  Permissions: Needs a decision `['IMPORT_TRIAGE_MANAGE', 'TRUST_REVIEW_MANAGE']` (any), Background
  jobs and Diagnostics `PLATFORM_DIAGNOSTICS_VIEW`, Users `USER_VIEW`.

- [ ] **Step 1: Failing tests:**
  - items: `suspectedStoreReviewRobots: 3` → row "3 new accounts look like store-review robots"
    (1 → "account looks like a store-review robot"), last in the list, `to: '/users?storeReviewRobots=true'`,
    link label "Review on Users".
  - Dashboard: an admin with only `PLATFORM_STATS_VIEW` sees the held-statement row but no
    "Open Needs a decision" link; with `TRUST_REVIEW_MANAGE` the link shows.
  - Bell: same two cases.
- [ ] **Step 2:** Run the three files. Expected: FAIL.
- [ ] **Step 3:** Implement; both renderers call `canOpenLink`.
- [ ] **Step 4:** Re-run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin-portal): robots row on home and the bell, links only for admins who can open them`.

### Task 6: Users and Support Tickets open pre-filtered from a link

**Files:**
- Modify: `admin-portal/src/pages/Users.tsx`, `admin-portal/src/pages/SupportTickets.tsx`
- Test: `admin-portal/src/pages/Users.test.tsx`, `admin-portal/src/pages/SupportTickets.test.tsx`

**Interfaces:**
- Consumes: `adminUsersApi.list({ storeReviewRobots: 'true', … })`,
  `adminUsersApi.markStoreReviewRobotsInternal(ids)`.
- Produces: `/users?storeReviewRobots=true`; `/support-tickets?status=OPEN`,
  `/support-tickets?claim=MINE`.

- [ ] **Step 1: Failing tests:**
  - Users at `/users?storeReviewRobots=true` requests `storeReviewRobots: 'true'` and shows a
    "Looks like a store-review robot" filter set; with `USER_UPDATE` a "Mark these N internal" button
    asks for confirmation, then posts exactly the listed ids, then shows "Marked N, skipped M" and
    refetches. Without `USER_UPDATE` no button. With no rows, no button.
  - Support Tickets at `/support-tickets?claim=MINE` requests `claim: 'MINE'`; at `?status=OPEN`
    requests `status: 'OPEN'`. An unknown value is ignored.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement: initial filter state from `useSearchParams` (validated against the
  allowed values); the robots filter is a select in the existing FilterBar so saved views keep it.
- [ ] **Step 4:** Re-run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin-portal): users and support tickets open filtered from a home link`.

### Task 7: New waiting rows, "On you", work queues strip

**Files:**
- Create: `admin-portal/src/components/dashboard/WaitingOnUsExtras.tsx` (hooks + "On you" line +
  work-queues strip)
- Modify: `admin-portal/src/lib/needsAttentionItems.ts` (optional `extras` argument),
  `admin-portal/src/pages/Dashboard.tsx`
- Test: `admin-portal/src/components/dashboard/WaitingOnUsExtras.test.tsx`,
  `admin-portal/src/pages/Dashboard.test.tsx`, `admin-portal/src/lib/needsAttentionItems.test.ts`

**Interfaces:**
- Consumes: `adminSupportTicketApi.list`, `adminSubscriptionsApi.health`, `adminDecisionQueueApi.list`
  (`mine`), `adminMerchantReviewApi.count`, `adminLearningQueueApi.summary`,
  `adminLayoutRegistryApi.reviewQueue`, `adminHeldImportApi.summary`, `adminImportHealthApi.refresh`.
- Produces: `needsAttentionItems(data, now?, extras?: { openTickets?: number; paymentsFailing?: number })`
  placing tickets then payments right after background jobs (spec order). The bell passes no extras.

- [ ] **Step 1: Failing tests:**
  - Open tickets: `list({ status: 'OPEN', size: 1 })` total 2 → "2 support tickets not picked up yet"
    → `/support-tickets?status=OPEN`; only with `SUPPORT_MANAGE` (no request otherwise).
  - Payments: `paymentFailedCount 1 + pastDueCount 2` → "3 payments failed or past due" →
    `/subscriptions`; only with `SUBSCRIPTION_MANAGEMENT_VIEW`.
  - Order: overdue holds, background jobs, tickets, payments, held statements…
  - "On you": decision rows with `mine` (2) and tickets `claim=MINE` with status `OPEN` (1) plus
    `IN_PROGRESS` (1) → "On you: 2 holds, 2 tickets", each part a link; a resolved claimed ticket is not
    counted; hidden when both are 0; each part only with its permission.
  - Work queues strip: merchant review 4 → `/merchant-review`; learning queue pending 3 + failed 1
    → "4 learning" `/learning-queue`; layout review queue length 2 → `/layout-intelligence`; held imports
    `reprocessing` 1 → `/held-imports`; refresh `NEEDS_REVIEW` statements 5 → `/import-health`. Each only
    with its permission, each hidden at 0, whole strip hidden when all are 0.
  - Each failed source shows one "Couldn't load …" line (e.g. "Couldn't load support tickets.").
  - The calm "Nothing needs attention right now." shows only when overview and extras rows are all 0
    and no extra source failed.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Re-run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin-portal): home shows new tickets, failing payments, my work and the work queues`.

### Task 8: Import warnings in "Imports and system"

**Files:**
- Create: `admin-portal/src/components/dashboard/ImportWarnings.tsx`
- Modify: `admin-portal/src/lib/istTime.ts` (`istStartOfDayIso(daysAgo: number, now?: Date): string`),
  `admin-portal/src/pages/Dashboard.tsx`
- Test: `admin-portal/src/components/dashboard/ImportWarnings.test.tsx`, `admin-portal/src/lib/istTime.test.ts`

**Interfaces:**
- Consumes: `adminImportHealthApi.failures(since)`, `adminLayoutsApi.drifting()`,
  `adminLayoutsApi.unknownHeaders()`, `describeFailure` from `pages/layoutStudioTerms`.

- [ ] **Step 1: Failing tests:**
  - `istStartOfDayIso(6, new Date('2026-11-22T20:00:00Z'))` → `'2026-11-17T00:00:00+05:30'`
    (01:30 IST on the 23rd, minus 6 days); `istStartOfDayIso(6, new Date('2026-11-22T18:00:00Z'))` →
    `'2026-11-16T00:00:00+05:30'` (23:30 IST on the 22nd).
  - Failure reasons: requested with that `since`; top 3 by count shown as described failure, bank
    (or "Unknown bank"), count; none → "No failed imports this week."; → Import Health.
  - Changed formats: "2 layouts drifting · 1 unknown header in several layouts" (headers with
    `layoutCount > 1` only); both 0 → panel hidden; → Layout Intelligence.
  - Both panels only with `PLATFORM_DIAGNOSTICS_VIEW`; each failed request says it couldn't load.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Re-run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin-portal): home warns about import failure reasons and changed bank formats`.

### Task 9: Whole-branch check and PR

- [ ] **Step 1:** Admin: full vitest, `npm run lint`, `npx tsc -b`. Expected: all clean.
- [ ] **Step 2:** Backend: `./mvnw -B verify` in the background, log to a file. Expected: BUILD SUCCESS.
- [ ] **Step 3:** Local stack (own Postgres, backend on 8094, vite on 5194), seed synthetic accounts
  (two robot-shaped, one look-alike with a verified phone, one open ticket, one held statement assigned
  to the admin). In Sid's Chrome: robots row shows 2, link opens Users filtered to exactly those 2,
  "Mark these 2 internal" marks them and the row disappears on home; "On you" and the strip show;
  an admin without diagnostics sees no diagnostics links or panels. Screenshots to Sid.
- [ ] **Step 4:** Self-review the diff against this plan's Review Focus. Fix anything found test-first.
- [ ] **Step 5:** Push, open the PR, bind it, report.

## Calls made in this plan (Sid can change them)

- Robots row links to Users; the **Mark** button lives on Users, not home, so a person sees the
  accounts before marking them.
- "No statement import" counts deleted imports too: an account that ever imported is a person.
- The robot row and links on the bell follow home exactly (same rows, same link gates).
- Import failure reasons and changed formats count every import, staff included: they measure the
  statement reader, and a staff test import that fails shows a real reader bug.
- The calm "nothing needs attention" line depends on the waiting rows only; the "On you" line and the
  work-queues strip show on their own when non-zero.
- "Held imports reprocessing" in the strip uses `HeldImportSummary.reprocessing`; held imports waiting
  for a decision are already a waiting row.
