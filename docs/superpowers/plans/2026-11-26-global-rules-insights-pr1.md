# Global Rules insights, PR 1: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. (Sid's standing rule: native execution, no agents.)

**Goal:** The admin Global Rules page shows what each rule does today, a summary, the merchant names that need a rule, and search, filters and sort.

**Architecture:**
- A new read-only endpoint `GET /api/v1/admin/rules/overview` (RULE_MANAGE). It returns the summary and one page of rules with live numbers.
- Global rules number in the dozens, so filtering, sorting and paging happen in memory over all of them.
- The live numbers come from one grouped SQL query over `transactions.decision_rule_id` (`RuleStatsQuery`).
- The "Needs a rule" panel reuses the existing Merchant Intelligence endpoint and shows only to admins who also hold MERCHANT_MANAGE, so no permission is widened.

**Tech Stack:** Spring Boot + JdbcTemplate (NamedParameterJdbcTemplate), React + React Query + Tailwind, Vitest, JUnit ITs.

**Spec:** `docs/superpowers/specs/2026-11-26-global-rules-insights-design.md`

## Global Constraints

- Counts only. No customer names, emails or transactions on this page.
- Customers per rule: 1 or 2 shows as "fewer than 3" (`MIN_CUSTOMERS = 3`).
- A customer transaction counts when all of these hold:
  - the user has `account_scope = 'USER'` and `deleted_at IS NULL`;
  - `t.deleted_at IS NULL` and the account is not deleted;
  - `is_duplicate_of IS NULL` and `reconciliation_status <> 'SUPERSEDED'`;
  - `txn_date <= today` (ReportingDay).
- "Last 30 days" = `txn_date` in `[today - 29, today]`.
- Rules tracked per transaction: ASSIGN_CATEGORY and MARK_INVESTMENT only. Others: `tracked = false`, live fields null.
- Commit messages carry no AI attribution. Lowercase header, at most 100 chars, scope `admin-portal`.

## Review Focus

1. A rule deleted since it set a category: its transactions have `decision_rule_id` NULL (ON DELETE SET NULL), so they count in no row. Expect no crash and no phantom row.
2. A staff (non-USER) or deleted user's rows: never counted. IT covers it.
3. A page past the end after a filter shrinks the list: the page moves to the last page (same effect as Merchant Intelligence).
4. A search with `%` or `_` is plain text. It is in-memory `contains`, so no LIKE.
5. The admin holds RULE_MANAGE without MERCHANT_MANAGE: no Needs-a-rule panel, and no 403 shown.

---

### Task 1: RuleStatsQuery (live numbers)

**Files:** Create `backend/src/main/java/com/finora/service/RuleStatsQuery.java`. Test: `backend/src/test/java/com/finora/service/RuleStatsQueryIT.java`.

**Produces:**
- `record RuleStats(long transactions, long customers, long last30)`
- `record Totals(long setByGlobalRulesLast30, long allLast30)`
- `Map<UUID, RuleStats> perRule(LocalDate today, LocalDate since)`, counting only `decision_source = 'GLOBAL_RULE'`
- `Totals totals(LocalDate today, LocalDate since)`

- [ ] IT `countsOnlyLiveCustomerTransactionsPerRule`: one rule; 3 customers with 2, 1, 1 rows. Assert `transactions=4, customers=3`. These do not count: a deleted row, a duplicate, a SUPERSEDED row, a future-dated row, a row on a deleted account, a staff user's row, a deleted user's row, and a USER_RULE row with the same id.
- [ ] IT `lastThirtyDaysAndTotals`: rows at today, today-29 and today-30. Assert `last30=2`; `totals` gives `setByGlobalRulesLast30=2` and `allLast30` includes a MANUAL row too.
- [ ] Implement, run the IT, commit.

### Task 2: overview service and endpoint

**Files:**
- Modify `AdminDtos.java` (or `rules/RuleDto.java` neighbours) to add DTOs.
- Create `backend/src/main/java/com/finora/service/AdminRuleOverviewService.java`.
- Modify `AdminRuleController.java`.
- Tests: `AdminRuleOverviewServiceTest.java` (unit, mocked query) and `AdminRuleControllerIT` (endpoint, 403).

**Produces:**
- `enum RuleOverviewFilter { ALL, ON, OFF, SETS_NOTHING }`
- `enum RuleOverviewSort { ORDER, TRANSACTIONS, LAST_MATCHED }`
- `RuleOverviewRowDto(RuleDto rule, boolean tracked, Long transactions, Long customers, boolean fewCustomers, Long last30)`
- `RuleOverviewSummaryDto(int on, int off, long setByRulesLast30, long allLast30, int setsNothing)`
- `RuleTextDto(String field, String operator, String value)`: enabled ASSIGN_CATEGORY rules on DESCRIPTION or MERCHANT, for "a rule mentions this name".
- `RuleOverviewDto(RuleOverviewSummaryDto summary, PagedResponse<RuleOverviewRowDto> rows, List<RuleTextDto> categoryRuleTexts, int minCustomers)`
- `GET /api/v1/admin/rules/overview?q&filter=ALL&sort=ORDER&page=0&size=20`. Returns 400 when page < 0 or size is outside 1..100.

Rules:
- **SETS_NOTHING:** enabled && tracked && transactions == 0.
- **q:** trimmed, case-insensitive `contains` on comparisonValue, actionValue or actionType.
- **ORDER:** the engine's order (priority, comparisonValue, id).
- **TRANSACTIONS:** desc; untracked rows last; ties break in engine order.
- **LAST_MATCHED:** lastMatchedAt desc, nulls last; ties break in engine order.

Tests:
- [ ] Unit: filters, q, each sort with ties, floor (2 → `customers` null, `fewCustomers` true; 0 → 0; 3 → 3), untracked → nulls, paging and the 400s, summary.
- [ ] IT: an admin with RULE_MANAGE gets 200 with live numbers; a plain user gets 403.
- [ ] Commit.

### Task 3: API types

- [ ] Run `backend/scripts/generate-openapi-spec.sh`, then `generate:types` in admin-portal, frontend and mobile.
- [ ] Commit the regenerated files.

### Task 4: admin page

**Files:**
- Modify `admin-portal/src/pages/GlobalRules.tsx`, `src/api/endpoints.ts` (`adminRulesApi.overview`) and `src/types/index.ts`.
- Create `admin-portal/src/lib/ruleOverview.ts`: `ruleMentionsName(texts: RuleTextDto[], name: string): boolean`, case-insensitive, CONTAINS / EQUALS / STARTS_WITH on the name.
- Tests: `GlobalRules.test.tsx` and `ruleOverview.test.ts`.

The page:
- **Summary cards:** rules on/off; set by global rules in the last 30 days, with the share `floor(set*100/all)`%; rules that set nothing.
- **Table columns:** Rule, Action, Order, Sets now, Customers, Last 30 days, Last matched, Lifetime, Status, Actions.
  - An untracked rule shows "—" with the title "This kind of rule doesn't record which transactions it changed".
  - 1–2 customers shows "fewer than 3".
- **Controls:** search with a 300 ms pause, resetting to page 1 only when the text changes; filter buttons with `aria-pressed`; sort select; a page past the end moves to the last page.
- **"How rules work":** a toggle, closed by default, holding the existing paragraph.
- **Needs a rule:** shown only when `hasPermission('MERCHANT_MANAGE')`. Calls `adminMerchantsApi.catalog({filter:'NEEDS_SORTING', sort:'CUSTOMERS', page:0, size:10})`.
  - Each row: name, customers, share to sort, and "A rule mentions this name" when `ruleMentionsName`.
  - **Create rule** opens RuleForm with `{field:'DESCRIPTION', operator:'CONTAINS', comparisonValue:name, actionType:'ASSIGN_CATEGORY'}`.
  - A link to Merchant Intelligence filtered to Needs sorting.

Tests:
- [ ] Each of the above, the panel hidden without MERCHANT_MANAGE, and a refresh failure keeping the list on screen.
- [ ] `vitest`, `tsc -b` and lint clean on Node 22. Commit.

### Task 5: verify and open PR
- [ ] Run the backend unit suite and the rule ITs.
- [ ] Check in Chrome on a local stack with seeded data.
- [ ] Push, then open the PR.
