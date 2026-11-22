# Admin Dashboard Redesign — PR 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan
> task-by-task (Sid's rule: native execution, no subagents). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Home counts customers only, shows no customer email or file name, stops serving audit rows,
and is laid out in the spec's bands with links to the deeper pages.

**Architecture:** One new read-only backend component, `DashboardCustomerCounts`, holds every
customer-only count in native SQL behind one shared predicate; the dashboard and stats services call
it instead of the platform-wide repository counts (which stay for their other callers). The
frontend reorders `Dashboard.tsx` into bands, gates each panel and link on the permission its source
needs, and gives `RecentImportsPanel` a customer-free mode.

**Tech Stack:** Spring Boot 3 / Java, `NamedParameterJdbcTemplate`, Postgres ITs (`*IT`, run by
`verify`); React 18 + Vite + React Query + Tailwind, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-22-admin-dashboard-redesign-design.md` (PR 1 of the three
in "Calls Claude made").

## Global Constraints

- Customer = `u.account_scope = 'USER' AND u.internal_account = false AND u.status NOT IN
  ('PENDING_DELETION', 'DELETED') AND u.email <> BootstrapService.BOOTSTRAP_IDENTIFIER` — Activation's
  rule (`ActivationFunnelService`), plus the bootstrap guard the sign-ups-by-source query uses.
- "Today" / "yesterday" use `app.platform.reporting-zone` (Asia/Kolkata); every window is half-open
  `[from, to)`.
- No customer name, email, or file name on home.
- No new data sources; every count is a query over existing tables.
- Commit header: lowercase, ≤ 100 chars, scope from the enum (`admin-portal`, `backend`, …). No
  `Co-Authored-By` or any AI line.
- Admin tests run on Node 22: `npx --yes node@22 node_modules/.bin/vitest run`.
- Backend ITs only run under `./mvnw verify` (not `test`). Never commit while `verify` runs.
- At most 2 heavy builds at once.

## Review Focus

1. **Soft-deleted rows.** JPA counts skip `deleted_at IS NOT NULL` rows via `@SQLRestriction`; native
   SQL does not. Today/yesterday/lifetime counts must add `deleted_at IS NULL` for `transactions`,
   `statement_imports`, `accounts`; the "ever reached" funnel counts must not (a milestone survives a
   later delete — existing rule). Pinned in Task 1.
2. **Midnight boundary.** A row at exactly 00:00 IST belongs to today, not yesterday. The old code mixed
   `>=` and `<=`; the half-open window fixes it. Pinned in Task 1.
3. **Admin without diagnostics permission.** `GET /admin/system/recent-imports` and `/admin/system/health`
   need `PLATFORM_DIAGNOSTICS_VIEW`; today the recent-imports panel renders anyway and, on the 403,
   says "No statement imports recorded yet" — a false statement. Pinned in Tasks 4 and 5.
4. **A failed request reads as an empty platform.** Funnel, lifetime totals and sign-ups by source
   vanish silently on error. Each must say it couldn't load, only when it has no data. Pinned in Task 5.
5. **Bell drift.** `NotificationBell` shares the overview query; removing `recentActivity` must not
   change its rows. Pinned in Task 5 (existing `NotificationBell` tests stay green).

---

### Task 1: `DashboardCustomerCounts`

**Files:**
- Create: `backend/src/main/java/com/finora/service/DashboardCustomerCounts.java`
- Test: `backend/src/test/java/com/finora/service/DashboardCustomerCountsIT.java`

**Interfaces:**
- Produces (all `long`, all `@Transactional(readOnly = true)`, `Instant to` exclusive):
  - `customers()`
  - `customersCreatedBetween(Instant from, Instant to)`
  - `activeCustomersOn(LocalDate day)` — `user_activity_days` joined to customers
  - `customersInactiveSince(LocalDate sinceDay, Instant createdBefore)` — same shape as
    `UserRepository.countCustomersWithNoActivitySince`, with the customer predicate
  - `customersWithStatus(String status)`
  - `customersLockedOutAt(Instant now)` — `locked_until > :now`
  - `customerTransactionsCreatedBetween(Instant from, Instant to)`
  - `customerImportsBetween(Instant from, Instant to)`
  - `customerImportsWithSkippedRowsBetween(Instant from, Instant to)` — `transactions_skipped > 0`
  - `customerTransactionsNeedingCategoryReview()`, `customerTransactionsFlaggedDuplicate()`
    (`is_duplicate_of IS NOT NULL`)
  - `customersEverImported()`, `customersEverBudgeted()`, `customersEverSetGoal()` — include deleted rows
  - `customerAccounts()`, `customerTransactions()`, `customerImports()` — lifetime, live rows only
- One `private static final String CUSTOMER` holding the Global Constraints predicate over alias `u`.

- [ ] **Step 1: Write the failing IT.** Pattern: `AdminOperationalDashboardControllerIT` fixtures (unique
  emails, `ReflectionTestUtils` for `createdAt`) and delta assertions (`before` / `after`), because the IT
  suite shares global tables. Tests:
  - `customers_countsAUserScopeAccount_andLeavesOutAdminInternalPendingDeletionAndDeleted` — create one of
    each; delta of `customers()` is exactly 1.
  - `customersCreatedBetween_isHalfOpen` — accounts at `from` and at `to`; window `[from, to)` counts only
    the one at `from`.
  - `todayCounts_leaveOutSoftDeletedRows_butEverImportedKeepsThem` — a customer import and transaction,
    then set `deleted_at`; `customerImportsBetween` and `customerTransactionsCreatedBetween` drop by 1,
    `customersEverImported()` does not.
  - `staffImportsAndTransactions_areNotCounted` — an ADMIN and an internal USER each with an import, a
    skipped-rows import, a transaction flagged for review, a duplicate; every customer count's delta is 0.
  - `activeCustomersOn_countsOnlyCustomersWithAnActivityDay`.
- [ ] **Step 2: Run, expect FAIL** (class missing):
  `cd backend && ./mvnw -B verify -Dit.test=DashboardCustomerCountsIT -Dtest=NoSuchTest -Dsurefire.failIfNoSpecifiedTests=false`
- [ ] **Step 3: Implement** `@Component public class DashboardCustomerCounts(NamedParameterJdbcTemplate jdbc)`.
  Each method is one `SELECT COUNT(…)` joining `users u` and appending `CUSTOMER`; pass the bootstrap
  email as `:bootstrap`. A class doc comment says why it exists (staff were in home's figures; Activation's
  rule) and the soft-delete rule above.
- [ ] **Step 4: Run, expect PASS** (same command).
- [ ] **Step 5: Commit** — `feat(backend): customer-only counts for the admin home, leaving staff and internal accounts out`

### Task 2: Dashboard and stats services use customer counts; audit rows leave the overview

**Files:**
- Modify: `backend/src/main/java/com/finora/service/AdminOperationalDashboardService.java`
- Modify: `backend/src/main/java/com/finora/service/AdminStatsService.java` (`overview()` only)
- Modify: `backend/src/main/java/com/finora/dto/AdminDtos.java` (`OperationalDashboardDto` loses
  `recentActivity`)
- Test: `backend/src/test/java/com/finora/service/AdminOperationalDashboardServiceTest.java`,
  `AdminStatsServiceTest.java`, `backend/src/test/java/com/finora/controller/AdminOperationalDashboardControllerIT.java`,
  `AdminStatsControllerIT.java`

**Interfaces:**
- Consumes: Task 1's `DashboardCustomerCounts`.
- Produces: unchanged endpoint paths and DTO fields except `OperationalDashboardDto.recentActivity` removed.
  `AuditLogRepository` and `UserRepository`/`TransactionRepository`/`BudgetRepository`/`GoalRepository`
  drop out of `AdminOperationalDashboardService`'s constructor where no longer used.

Mapping (old → new):
- `totalUsers` → `customers()`; `activeUsersToday` / previous → `activeCustomersOn(today / today-1)`
- `transactionsToday`, `importsToday`, `importsWithSkippedRowsToday` and their previous-day values →
  the `…Between` methods over `[startOfToday, startOfTomorrow)` and `[startOfYesterday, startOfToday)`
- `needsAttention.importsWithSkippedRowsToday` → same value as the tile (one query, reused)
- `lockedAccounts`, `transactionsNeedingCategoryReview`, `transactionsFlaggedAsDuplicates` → customer methods
- held-statement, import-hold, overdue and background-job counts: unchanged (not people counts)
- `inactiveUsersLast7Days` → `customersInactiveSince`
- `activationFunnel()` → `customers()`, `customersEverImported/Budgeted/SetGoal()`
- `activityTrend()` per day → `customersCreatedBetween`, `customerImportsBetween`,
  `customerTransactionsCreatedBetween`
- `AdminStatsService.overview()` → `customers()`, `customersWithStatus("ACTIVE"/"SUSPENDED")`,
  `customersCreatedBetween(now-7d/now-30d, now)`, `customerAccounts()`, `customerTransactions()`,
  `customerImports()`

- [ ] **Step 1: Write failing ITs** in `AdminOperationalDashboardControllerIT`:
  - `overview_leavesStaffAndInternalAccountsOutOfTotalUsers` — create ADMIN + internal USER: `totalUsers`
    delta 0; create a customer: delta 1.
  - `activationFunnel_signedUpMatchesOverviewTotalUsers` — both read in one test, equal.
  - `overview_noLongerCarriesAuditRows` — response `data` has no `recentActivity` field.
  - In `AdminStatsControllerIT`: `overview_leavesInternalAccountsOutOfTotals`.
- [ ] **Step 2: Run, expect FAIL:**
  `./mvnw -B verify -Dit.test='AdminOperationalDashboardControllerIT,AdminStatsControllerIT' -Dtest=NoSuchTest -Dsurefire.failIfNoSpecifiedTests=false`
- [ ] **Step 3: Implement the mapping above.** Delete `overview_mapsRecentAuditLogEntriesIntoDtos`; rewrite the
  other unit tests to mock `DashboardCustomerCounts` and keep each test's intent (previous-day uses the
  previous window; inactive comes from its own query; trend is 7 contiguous windows oldest first). Replace
  the bootstrap-by-email unit tests with one asserting the services call `DashboardCustomerCounts` (the
  predicate itself is proved in Task 1). Fix backend doc comments that now lie (search the touched classes for
  `countByEmailNot` and `recentActivity`).
- [ ] **Step 4: Run, expect PASS:** the Step 2 command, then
  `./mvnw -B test -Dtest='AdminOperationalDashboardServiceTest,AdminStatsServiceTest'`.
- [ ] **Step 5: Commit** — `fix(backend): admin home counts customers only and no longer serves audit rows`

### Task 3: Recent imports carry bank and format; regenerate API types

**Files:**
- Modify: `backend/src/main/java/com/finora/dto/AdminDtos.java` (`RecentImportDto` gains
  `String bankId` (nullable) and `String sourceFormat`, after `fileName`)
- Modify: `backend/src/main/java/com/finora/service/AdminSystemService.java` (`recentImports()`: look up
  accounts by id in one `findAllById`, like the email lookup; an import whose account is gone gets `null`)
- Test: the existing recent-imports IT/unit test for `AdminSystemService` (find with
  `grep -rln recentImports backend/src/test`)
- Regenerate: `backend/openapi/openapi.json`, `admin-portal/src/api/generated-types.ts`,
  `frontend/src/api/generated-types.ts`, `mobile/src/api/generated-types.ts`
- Modify: `admin-portal/src/types/index.ts` (`RecentImportDto` gains `bankId: string | null;
  sourceFormat: string;`, `OperationalDashboardDto` loses `recentActivity`)

- [ ] **Step 1: Failing test** `recentImports_carriesTheBankAndFormat_andNullBankWhenTheAccountIsGone`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Regenerate** per `docs/engineering/openapi-contracts.md`: `./mvnw -DskipTests package`,
  `./scripts/generate-openapi-spec.sh` against a local Postgres, then `npm run generate:types` in
  `admin-portal/`, `frontend/`, `mobile/`. Expected diff: the two DTO changes only.
- [ ] **Step 6: Commit** — `feat(backend): recent imports say which bank and format, for a customer-free home panel`

### Task 4: `RecentImportsPanel` customer-free mode and honest error

**Files:**
- Modify: `admin-portal/src/components/RecentImportsPanel.tsx`
- Test: `admin-portal/src/components/RecentImportsPanel.test.tsx`

**Interfaces:**
- Produces: `RecentImportsPanel({ limit?, viewAllTo?, viewAllLabel?, hideCustomer? }: …)`.
  `hideCustomer` (default `false`) replaces the file-name line with `bankId ?? 'Unknown bank'` and the
  `userEmail` with `sourceFormat`. `viewAllLabel` defaults to `'View all'`.

- [ ] **Step 1: Failing tests:**
  - `hideCustomer shows bank and format and never the email or file name` — row data with a distinctive
    email and file name; `queryByText` for each is null; bank and format are shown.
  - `says it couldn't load, not that there are no imports, when the request fails` — rejected
    `recentImports`; text `Couldn't load recent imports.` present; `No statement imports recorded yet.` absent.
- [ ] **Step 2: Run, expect FAIL:** `cd admin-portal && npx --yes node@22 node_modules/.bin/vitest run src/components/RecentImportsPanel.test.tsx`
- [ ] **Step 3: Implement.** Error line only when `isError && !data`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(admin-portal): recent imports panel can hide the customer and says when it couldn't load`

### Task 5: Dashboard in bands, with permission-gated panels and links

**Files:**
- Modify: `admin-portal/src/pages/Dashboard.tsx`
- Test: `admin-portal/src/pages/Dashboard.test.tsx`

**Interfaces:**
- Consumes: Task 4's `RecentImportsPanel` props; `useAdminAuth().hasPermission`.
- Produces (local to the file): `BandHeading({ title, link? }: { title: string; link?: { to: string;
  label: string; permission: string } })` — renders the link only when `hasPermission(link.permission)`.

Order, top to bottom (headings exactly as written):
0. Health banner, plus link `System Health →` (`/health`, `PLATFORM_DIAGNOSTICS_VIEW`).
1. `Waiting on us` — today's `NeedsAttentionSection`, unchanged rows.
2. `Today vs yesterday` — the five tiles.
3. `Growth` — chart with link `Platform Analytics →` (`/analytics`, `PLATFORM_ANALYTICS_VIEW`); then funnel
   and sign-ups by source side by side, each with `Activation →` (`/analytics/activation`,
   `PLATFORM_ANALYTICS_VIEW`).
4. (Spending: PR 3.)
5. `Imports and system` — `RecentImportsPanel limit={5} hideCustomer viewAllTo="/import-health"
   viewAllLabel="Import Health"`, rendered only with `PLATFORM_DIAGNOSTICS_VIEW`; system status list
   (existing `/health` link); import success rate and inactive 7+ days.
6. Lifetime totals and quick actions (as today).

Each of funnel, lifetime totals and sign-ups by source shows `Couldn't load <section name>.` when its
query `isError && !data`.

- [ ] **Step 1: Failing tests** (extend the `vi.mock('../api/endpoints')` with `adminSystemApi.recentImports`):
  - `lays the bands out in order` — headings `Waiting on us`, `Today vs yesterday`, `Growth`,
    `Imports and system` appear in that DOM order (`compareDocumentPosition`).
  - `shows no customer email or file name anywhere on home` — recent-imports fixture with a distinctive
    email/file name; neither is in the document.
  - `hides the recent imports panel and the System Health link without PLATFORM_DIAGNOSTICS_VIEW` —
    `recentImports` is never called.
  - `shows Activation and Platform Analytics links only with PLATFORM_ANALYTICS_VIEW`.
  - `says the funnel couldn't load instead of hiding it when its request fails`.
  - Existing tests: update `Needs attention` heading text to `Waiting on us`; all others unchanged.
- [ ] **Step 2: Run, expect FAIL:** `npx --yes node@22 node_modules/.bin/vitest run src/pages/Dashboard.test.tsx`
- [ ] **Step 3: Implement** the order and gates. Update the page's doc comment (say staff and internal accounts are left
  out), and `ImportSuccessRateCard`'s clamp comment: the two counts now share one half-open window.
- [ ] **Step 4: Run, expect PASS**, then the whole admin suite (bell included):
  `npx --yes node@22 node_modules/.bin/vitest run`
- [ ] **Step 5: Commit** — `feat(admin-portal): home in bands, links to the deeper pages, panels only for admins who can see them`

### Task 6: Verify end to end

- [ ] **Step 1:** `cd admin-portal && npm run lint && npx tsc --noEmit` (or the package's `typecheck`
  script), and the full Vitest run on Node 22. Expected: clean.
- [ ] **Step 2:** `cd backend && ./mvnw -B verify` in the background (heavy; nothing else heavy alongside).
  Expected: BUILD SUCCESS. Read any failure before changing anything.
- [ ] **Step 3: Value-level check on a local stack** (never production for writes): start backend and
  admin portal locally; first confirm the admin portal's first API request goes to localhost, not prod.
  Create one customer, one internal USER, one ADMIN, each with an import. Expect: home's `Total users`
  equals Activation's signed-up count; `Imports today` counts only the customer's import; recent imports
  show bank and format, no email. Screenshot in Sid's Chrome.
- [ ] **Step 4:** `git log --format=%B origin/main..HEAD | grep -i co-authored` returns nothing.
- [ ] **Step 5:** Fix anything found, re-run Steps 1–3, then report what was measured vs expected.
