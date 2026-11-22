# Admin Dashboard Redesign — PR 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan
> task-by-task (Sid's rule: native execution, no subagents). Steps use checkbox (`- [ ]`) syntax.

**Goal:** The admin home's last bands: Growth gets this-week-vs-last-week figures, a 7/30-day switch
for the band and the chart, and release markers on the chart; a new spending snapshot; feedback this
week by type; and the last 8 admin actions.

**Architecture:** Four small backend reads (activity trend by range with grouped queries, weekly
growth figures, release markers between two dates, feedback since a date) and one staff-only audit
read. The frontend adds a range switch shared by the Growth band and the chart, and three new
panels, each its own permission-gated query that says "Couldn't load" on failure.

**Tech Stack:** Spring Boot 3 / Java, JdbcTemplate native SQL, Postgres ITs (`*IT`, run by
`verify`); React 18 + Vite + React Query + Tailwind + Recharts, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-22-admin-dashboard-redesign-design.md` (PR 3 of the three:
band 3 Growth, band 4 spending, band 6 team and voice; "Rules"; "Backend changes needed").

## Global Constraints

- Customer = `DashboardCustomerCounts.CUSTOMER`; every new people/import count uses it.
- "Today", "this week", "last week" use `app.platform.reporting-zone` (Asia/Kolkata). A period of N
  days is the last N days including today, compared with the N days before it. Windows are
  half-open `[from, to)` on instants; days are reporting-zone days.
- Range is 7 or 30 days, default 7. Any other value is a 400, never silently clamped.
- "First-ever import" counts a customer in the period of their earliest import, deleted imports
  included (the funnel's "ever" rule).
- No customer name, email, file name or free text on home. Spending rows come from
  `GET /admin/analytics/platform`, which already applies the 3-customer floor.
- Every new admin GET route gets a row in `AdminReadAuditPolicy` (the policy test fails otherwise).
- A panel the admin lacks permission for makes no request and renders nothing; a failed one says
  "Couldn't load …" only when it has no data; a link shows only to an admin who can open its page.
- Commit header lowercase, ≤ 100 chars, scope from the enum; no `Co-Authored-By` or AI line.
- Admin tests on Node 22: `npx --yes node@22 node_modules/.bin/vitest run`. Backend ITs only under
  `./mvnw verify`; never commit while `verify` runs. At most 2 heavy builds at once.

## Review Focus

1. **Day boundaries in grouped queries.** Grouping by `created_at` without the reporting zone puts
   00:00–05:30 IST rows on the wrong day. A row at exactly IST midnight belongs to the new day.
   Pinned in Task 1.
2. **Days with nothing.** A grouped query returns no row for an empty day; the chart must still get
   every day, at zero. Pinned in Task 1.
3. **First import counted twice or in the wrong period.** A customer with three imports across both
   periods counts once, in the period of the earliest. Pinned in Task 2.
4. **Admin actions leaking customers.** The list shows staff names only, never a customer name or
   email, and does not flood with sign-ins or data views. Pinned in Task 5.
5. **Range switch drift.** The band figures and the chart must use the same range and refetch
   together. Pinned in Task 7.

---

### Task 1: Activity trend for 7 or 30 days, grouped by day

**Files:**
- Modify: `backend/src/main/java/com/finora/service/DashboardCustomerCounts.java`,
  `backend/src/main/java/com/finora/service/AdminOperationalDashboardService.java`,
  `backend/src/main/java/com/finora/controller/AdminOperationalDashboardController.java`
- Test: `DashboardCustomerCountsIT`, `AdminOperationalDashboardServiceTest`,
  `AdminOperationalDashboardControllerIT`

**Interfaces:**
- Produces: `DashboardCustomerCounts.customersCreatedByDay(Instant from, Instant to, ZoneId zone)`,
  `customerImportsByDay(...)`, `customerTransactionsByDay(...)` → `Map<LocalDate, Long>` (only days
  with rows); `AdminOperationalDashboardService.activityTrend(int days)`;
  `GET /admin/dashboard/activity-trend?days=7|30` (default 7).

- [ ] **Step 1: Failing IT** `byDay_groupsByReportingZoneDay`: zone Asia/Kolkata; rows at
  `2001-03-04T18:29:59Z` (23:59:59 IST on the 4th) and `2001-03-04T18:30:00Z` (00:00 IST on the 5th)
  for each of the three counts → `{2001-03-04: 1, 2001-03-05: 1}`; staff rows not counted; a
  soft-deleted import/transaction not counted.
- [ ] **Step 2:** Run the single IT. Expected: compile failure.
- [ ] **Step 3:** Implement with `GROUP BY (x.created_at AT TIME ZONE ?)::date` (imports:
  `imported_at`), same CUSTOMER and `deleted_at IS NULL` rules as the per-window counts.
- [ ] **Step 4:** Failing unit test: `activityTrend(30)` returns 30 points oldest first, today last,
  zero on a day the maps lack; `activityTrend(7)` keeps today's 7. Then service: three grouped calls
  over `[startOfDay(today − (days − 1)), startOfDay(today + 1))`, filled per day.
- [ ] **Step 5:** Failing controller IT: `?days=30` → 30 points; `?days=14` → 400; no param → 7.
  Then controller `@RequestParam(defaultValue = "7") int days`, 400 unless 7 or 30.
- [ ] **Step 6:** Run all three test classes. Expected: PASS.
- [ ] **Step 7: Commit** `feat(backend): activity trend for 7 or 30 days, three grouped queries`.

### Task 2: Weekly growth figures

**Files:**
- Modify: `DashboardCustomerCounts.java`, `AdminOperationalDashboardService.java`,
  `AdminOperationalDashboardController.java`, `backend/src/main/java/com/finora/dto/AdminDtos.java`,
  `backend/src/main/java/com/finora/security/AdminReadAuditPolicy.java`
- Test: `DashboardCustomerCountsIT`, `AdminOperationalDashboardServiceTest`,
  `AdminOperationalDashboardControllerIT`

**Interfaces:**
- Produces: `DashboardCustomerCounts.customersFirstImportedBetween(Instant from, Instant to): long`;
  `GrowthPeriodDto(LocalDate from, LocalDate to, long signups, long firstImports, long imports)`
  (`to` inclusive day); `GrowthDto(int days, GrowthPeriodDto current, GrowthPeriodDto previous)`;
  `GET /admin/dashboard/growth?days=7|30` (`PLATFORM_STATS_VIEW`, policy `Rule.none()`).

- [ ] **Step 1: Failing IT** `customersFirstImportedBetween_countsEachCustomerOnceInTheirFirstPeriod`:
  customer A imports on day 1, 5 and 12 (one of them later soft-deleted); window [day 0, day 7) →
  +1, window [day 7, day 14) → +0; staff customer importing in both windows → +0.
- [ ] **Step 2:** Run. Expected: compile failure. Implement with
  `SELECT COUNT(*) FROM (SELECT s.user_id, MIN(s.imported_at) AS first FROM statement_imports s JOIN
  users u … WHERE CUSTOMER GROUP BY s.user_id) f WHERE f.first >= ? AND f.first < ?`. Run. PASS.
- [ ] **Step 3:** Failing unit test: `growth(7)` asks the counts for current
  `[startOfDay(today − 6), startOfDay(today + 1))` and previous `[startOfDay(today − 13),
  startOfDay(today − 6))`, and reports `from`/`to` days accordingly. Implement. PASS.
- [ ] **Step 4:** Failing controller IT: `?days=7` shape; `?days=10` → 400; 403 without
  `PLATFORM_STATS_VIEW`. Implement endpoint and policy row. PASS (`AdminReadAuditIT` too).
- [ ] **Step 5: Commit** `feat(backend): this week vs last week growth figures for the admin home`.

### Task 3: Release markers between two dates

**Files:**
- Modify: `backend/src/main/java/com/finora/activation/ReleaseMarkerService.java`,
  `backend/src/main/java/com/finora/activation/AdminActivationController.java`,
  `AdminReadAuditPolicy.java`
- Test: the activation controller IT that covers markers (find with `grep -l "markers" *IT.java`)

**Interfaces:**
- Produces: `ReleaseMarkerService.between(LocalDate from, LocalDate to): List<Saved>` (both ends
  inclusive, oldest first); `GET /admin/analytics/activation/markers?from=&to=`
  (`PLATFORM_ANALYTICS_VIEW`, policy `Rule.none()`), body `[{id, date, label}]`; 400 when `from` is
  after `to` or the span is over 366 days.

- [ ] **Step 1: Failing IT:** markers on the 1st, 10th and 20th; `from=1st&to=10th` → the first two;
  `from=11th&to=12th` → `[]`; `from` after `to` → 400; without `PLATFORM_ANALYTICS_VIEW` → 403.
- [ ] **Step 2:** Run, see it fail; implement; run, PASS.
- [ ] **Step 3: Commit** `feat(backend): release markers between two dates for the admin home chart`.

### Task 4: Feedback counts since a date

**Files:**
- Modify: `backend/src/main/java/com/finora/repository/FeedbackEntryRepository.java`,
  `.../support/FeedbackService.java`, `.../support/AdminFeedbackController.java`
- Test: the feedback controller IT (find with `grep -l "breakdown" *IT.java`)

**Interfaces:**
- Produces: `FeedbackEntryRepository.countGroupedSince(Instant since)`;
  `FeedbackService.breakdown(Instant since)` (null = all time, today's behaviour);
  `GET /admin/feedback/breakdown?since=<ISO instant>`.

- [ ] **Step 1: Failing IT:** two entries, one created 10 days ago (set with JDBC), one now;
  `?since=<7 days ago>` → total 1; no param → total 2.
- [ ] **Step 2:** Run, fail; implement a second query (not `:since IS NULL`, which Postgres cannot
  type); run, PASS.
- [ ] **Step 3: Commit** `feat(backend): feedback breakdown since a date`.

### Task 5: Recent admin actions

**Files:**
- Modify: `backend/src/main/java/com/finora/repository/AuditLogRepository.java`,
  `backend/src/main/java/com/finora/service/AdminAuditLogService.java`,
  `backend/src/main/java/com/finora/controller/AdminController.java`, `dto/` (new record),
  `AdminReadAuditPolicy.java`
- Test: `AdminAuditLogServiceTest` or a new `RecentStaffActionsIT`, plus `AdminReadAuditIT`

**Interfaces:**
- Produces: `RecentAdminActionDto(UUID id, String actorName, String action, String entityType,
  Instant at)`; `AdminAuditLogService.recentStaffActions(int limit)`;
  `GET /admin/audit-logs/recent-staff-actions` (class gate `AUDIT_VIEW`, policy `Rule.none()`),
  at most 8 rows, newest first.

- [ ] **Step 1: Failing IT** (fresh rows, newest-first assertions only on this test's rows): an
  admin marks a customer internal (row with `setBy`) → listed with the admin's name; the customer's
  own `USER_LOGIN` → not listed; the admin's own `USER_LOGIN` → not listed; an
  `ADMIN_USER_DATA_VIEWED` row → not listed; response body never contains the customer's email or
  name; 403 without `AUDIT_VIEW`.
- [ ] **Step 2:** Run, fail. Implement: a native query for the newest 50 rows whose account is
  ADMIN-scope or whose metadata holds any `ADMIN_ACTOR_KEYS` key, excluding `ADMIN_USER_DATA_VIEWED`
  and the account's own sign-in events (`USER_LOGIN`, `LOGIN_FAILED`, `LOGIN_OTP_REQUESTED`,
  `ACCOUNT_LOCKED`, `SUSPENDED_ACCOUNT_SIGN_IN`, `PASSWORD_RESET`, `EMAIL_VERIFIED`,
  `PHONE_VERIFIED`); resolve the actor with the existing `actorOf`/staff rule; keep rows whose actor
  is a staff account; take `limit`. Run, PASS.
- [ ] **Step 3:** `AdminReadAuditPolicy`: `/dashboard/overview` becomes `Rule.none()` (it has served
  no audit rows since PR 1; the stale comment says it does). Run `AdminReadAuditIT`. PASS.
- [ ] **Step 4: Commit** `feat(backend): last staff actions for the admin home, no customer named`.

### Task 6: Regenerate the API spec and client types

- [ ] **Step 1:** Own throwaway Postgres on 5440, `./mvnw -DskipTests package`,
  `./scripts/generate-openapi-spec.sh`, `npm run generate:types` in `admin-portal`, `frontend`,
  `mobile`; stop the container.
- [ ] **Step 2:** `git diff --stat` shows only the new params, endpoints and records. Add the
  hand-written types (`GrowthDto`, `GrowthPeriodDto`, `ReleaseMarker`, `RecentAdminAction`) and
  `endpoints.ts` calls: `adminDashboardApi.activityTrend(days)`, `adminDashboardApi.growth(days)`,
  `adminActivationApi.markers(from, to)`,
  `adminFeedbackApi.breakdown(since?)`, `adminAuditApi.recentStaffActions()`. `npx tsc -b` clean.
- [ ] **Step 3: Commit** `chore(admin-portal): regenerate api types for growth, markers and admin actions`.

### Task 7: Growth band: range switch, weekly figures, markers on the chart

**Files:**
- Create: `admin-portal/src/components/dashboard/GrowthFigures.tsx`
- Modify: `admin-portal/src/hooks/useActivityTrend.ts` (takes `days`),
  `admin-portal/src/components/PlatformActivityChart.tsx` (optional `markers` prop, Recharts
  `ReferenceLine` per marker with its label), `admin-portal/src/pages/Dashboard.tsx`
- Test: `GrowthFigures.test.tsx`, `PlatformActivityChart.test.tsx`, `Dashboard.test.tsx`

- [ ] **Step 1: Failing tests:**
  - Switch: buttons "7 days" (pressed by default) and "30 days"; choosing 30 refetches both the
    trend (`activityTrend(30)`) and growth (`growth(30)`).
  - Figures: "New sign-ups 12 (last week 8)", "First imports 5 (last week 5)", "Imports 40 (last
    week 30)" with the period word following the range ("last 30 days"); a "Paying 9" tile only with
    `SUBSCRIPTION_MANAGEMENT_VIEW`, no comparison.
  - Markers: requested for the chart's first and last day only with `PLATFORM_ANALYTICS_VIEW`; a
    marker inside the range draws a reference line labelled with its text; a failed markers request
    leaves the chart drawn without lines.
  - Growth figures failing → "Couldn't load growth figures."
- [ ] **Step 2:** Run. Expected: FAIL. Implement. Run. Expected: PASS.
- [ ] **Step 3: Commit** `feat(admin-portal): growth band with 7 or 30 days, weekly figures and release markers`.

### Task 8: Spending snapshot, feedback this week, recent admin actions

**Files:**
- Create: `admin-portal/src/components/dashboard/SpendingSnapshot.tsx`,
  `admin-portal/src/components/dashboard/TeamAndVoice.tsx`
- Modify: `admin-portal/src/pages/Dashboard.tsx`
- Test: `SpendingSnapshot.test.tsx`, `TeamAndVoice.test.tsx`, `Dashboard.test.tsx`

- [ ] **Step 1: Failing tests:**
  - Spending: requests `periodChoices(new Date())[0].period` (the last full month); shows the top 5
    categories and top 5 merchants by name with their customer counts; heading names the month;
    links "Platform Analytics" (`PLATFORM_ANALYTICS_VIEW`) and "Merchant Intelligence"
    (`MERCHANT_MANAGE`, link only); whole band hidden without `PLATFORM_ANALYTICS_VIEW`; empty →
    "Not enough customers spent last month to show." ; failure → "Couldn't load spending."
  - Feedback: `breakdown(istStartOfDayIso(6))`; "Bug 3 · Feature request 1 · …" for non-zero types
    in a fixed order; none → "No feedback this week."; → Feedback; only with `SUPPORT_MANAGE`.
  - Admin actions: up to 8 rows "actor · action · time"; action shown as readable words
    (`USER_INTERNAL_ACCOUNT_SET` → "User internal account set"); → Audit Log; only with `AUDIT_VIEW`;
    none → "No admin actions yet."
  - Band order on home: … Growth, What customers spend on, Imports and system, Team and voice,
    then lifetime totals and quick actions.
- [ ] **Step 2:** Run. Expected: FAIL. Implement. Run. Expected: PASS.
- [ ] **Step 3: Commit** `feat(admin-portal): spending snapshot, feedback this week and recent admin actions on home`.

### Task 9: Whole-branch check and PR

- [ ] **Step 1:** Admin full vitest, `npm run lint`, `npx tsc -b`. Expected: clean.
- [ ] **Step 2:** Backend `./mvnw -B verify` in the background. Expected: BUILD SUCCESS.
- [ ] **Step 3:** Local stack with synthetic data (signups and imports across 30 days, one marker,
  feedback, an admin action) in Sid's Chrome: switch 7 ↔ 30, markers drawn, panels filled, no customer
  name anywhere on home. Screenshots to Sid.
- [ ] **Step 4:** Self-review against Review Focus; fix anything test-first.
- [ ] **Step 5:** Push, open the PR, bind it, report.

## Calls made in this plan (Sid can change them)

- The range switch covers the Growth band and its chart only; "Today vs yesterday" stays daily.
- "Recent admin actions" leaves out staff sign-ins and "opened a customer's data" reads, which would
  fill the list; the Audit Log page still has them.
- Spending shows names and customer counts, not money: the counts say what is popular without
  reading as one person's spend.
- `/dashboard/overview` stops being logged as a read of many customers' data, since it no longer
  carries any (PR 1 removed the audit rows).
