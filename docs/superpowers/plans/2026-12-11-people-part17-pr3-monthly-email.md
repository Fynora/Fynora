# People Part 17 PR 3: monthly "With people" email Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An opt-in monthly email, to the user's own verified address, with last month's money with people and what is still open, by name and amount.

**Architecture:** A new `PEOPLE:EMAIL` switch (off unless set). An hourly job on days 1–3 queues one `PEOPLE_MONTHLY` outbox row per opted-in user per month, carrying only the month. At send time `EmailNotificationProvider` asks People to build the summary and sends branded HTML; nothing personal is stored in the outbox.

**Tech Stack:** Spring Boot / JdbcTemplate / Flyway, notification outbox, `EmailLayout`; React (web), React Native (phone).

**Spec:** `docs/superpowers/specs/2026-12-11-people-part17-pr3-monthly-email-design.md`

## Global Constraints

- Family left out of both sections; old balances shown; contents built at send time; only `{month}` in params.
- Unset `PEOPLE:EMAIL` is off (list and resolver). Listed only when the user's email is verified.
- Switch copy (web and phone): label "Monthly email"; description "A summary of money with people at the start of each month, with names and amounts, sent to your email address. Off unless you turn it on."
- Outbox key `PEOPLE_MONTHLY_<userId>_<yyyy-MM>` (V125: keys are global). Type `PEOPLE_MONTHLY`, category PEOPLE, channel EMAIL, priority NORMAL.
- Job: hourly, 10:00–20:00 `UserZone.DEFAULT`, days 1–3 of the month; "last month" = the calendar month before today's IST month.
- Lists: at most 10 rows each, then "and N more". Empty section omitted; both empty → nothing sent.
- Subject: "Your month with people: <Month yyyy>" (e.g. "Your month with people: May 2026"). Button "Open People" → `<base>/app/people`.
- No names, amounts or addresses in logs or send-result details. java.time only. Invented test names/amounts. No digit runs that trip the data guard.
- Commit scopes from the commitlint list (`shared`, `backend`, `mobile`, `web`, `docs`); lower-case subjects; no Co-Authored-By.

## Review Focus

1. A user who turned the email on, then lost email verification (changed address, not yet verified) → nothing sent; pinned in Task 3 (`unverifiedAtSendTimeIsRefused`).
2. Everything settled between queueing and sending → no email, not retried; pinned in Task 3 (`emptyAtSendTimeSendsNothing`).
3. A joined person (two spellings) → one row with the combined amount, same as People; pinned in Task 2 (`joinedSpellingsAreOneRow`).
4. A person who became family after last month's activity → absent from both sections; pinned in Task 2 (`familyLeftOut`).
5. Names with HTML characters (`<`, `&`) → escaped in the email; pinned in Task 3 (`namesAreEscaped`).

---

### Task 1: The switch

**Files:**
- Modify: `backend/src/main/java/com/finora/notification/api/NotificationPreferenceService.java`
- Modify: `frontend/src/pages/settings/NotificationsPane.tsx`, `mobile/src/screens/settings/NotificationPreferencesSection.tsx`
- Test: `backend/src/test/java/com/finora/controller/NotificationPreferenceControllerIT.java`, the two clients' existing settings tests

**Interfaces:** Produces `PEOPLE:EMAIL` in `GET /notification-preferences?categories=...PEOPLE...` for verified users; `PUT` accepts it.

- [ ] **Step 1: Failing tests (IT):** `peopleEmailListedOffForVerifiedUser` (row `PEOPLE/EMAIL enabled=false` with no stored row, even when `FINANCIAL:EMAIL` is on); `peopleEmailHiddenWithoutVerifiedEmail`; `peopleEmailCanBeTurnedOn` (PUT true → listed true, history row written); `peoplePushUnchanged` (still follows FINANCIAL:PUSH).
- [ ] **Step 2: Run** `./mvnw -q verify -Dtest=none -Dsurefire.failIfNoSpecifiedTests=false -Dit.test=NotificationPreferenceControllerIT -Dfailsafe.failIfNoSpecifiedTests=false` → FAIL (row absent / PUT 400).
- [ ] **Step 3: Implement:** `PEOPLE_CHANNELS = List.of(PUSH, EMAIL)`; in `list`, unset `PEOPLE:EMAIL` is false (the FINANCIAL fallback stays for PEOPLE:PUSH and REMINDERS only); skip `PEOPLE:EMAIL` when the user's `isEmailVerified()` is false (read via `UserRepository`); update the 400 message to name PEOPLE on EMAIL too. Resolver needs no change (already false for PEOPLE non-PUSH) — add `DatabaseNotificationPreferenceResolverTest.peopleEmailUnsetIsOff` to pin it.
- [ ] **Step 4:** Add the `'PEOPLE:EMAIL'` copy (Global Constraints) to both clients, after `PEOPLE:PUSH`; client tests: the row renders with that label when the server lists it.
- [ ] **Step 5: Run** the IT, resolver test, `npx -y node@22 ... vitest` for the web settings test and jest for the phone section test → PASS. Commit `feat(shared): a monthly email switch for money with people, off unless turned on`.

### Task 2: The summary

**Files:**
- Create: `backend/src/main/java/com/finora/people/PeopleMonthly.java`
- Modify: `backend/src/main/java/com/finora/people/PeopleService.java`
- Test: `backend/src/test/java/com/finora/people/PeopleMonthlyIT.java`

**Interfaces:** Produces
```java
public record PeopleMonthly(YearMonth month, List<MonthRow> lastMonth, List<OpenRow> owedToYou, BigDecimal owedToYouTotal,
                            List<OpenRow> youOwe, BigDecimal youOweTotal, List<WaitingRow> reimbursements, BigDecimal reimbursementsTotal) {
    public enum Kind { CAME_BACK, YOU_LENT, YOU_BORROWED, YOU_PAID_BACK }
    public record MonthRow(String personKey, String name, Kind kind, BigDecimal amount) {}
    public record OpenRow(String personKey, String name, BigDecimal amount, LocalDate passedDue, LocalDate since) {}
    public record WaitingRow(String employerName, LocalDate billDate, BigDecimal left) {}
    public boolean isEmpty() { ... }   // all four lists empty
}
PeopleMonthly PeopleService.monthlySummary(UUID userId, YearMonth month, LocalDate today)   // @Transactional(readOnly = true)
```

- [ ] **Step 1: Failing tests:** `lastMonthRowsMatchThePersonPage` (a lend in the month, a part paid back in the month, a lend the month before: rows are exactly YOU_LENT and CAME_BACK with `person()` timeline amounts; the earlier lend absent); `cashSettledGoesByWhoPaid` (cash from friend → CAME_BACK, cash from user → YOU_PAID_BACK); `stillOpenMatchesBalances` (owedToYou/youOwe rows and totals equal `people()` minus family; `passedDue` = earliest passed due date of open items, else `since`); `oldBalancesShown` (balance opened a year ago is listed); `familyLeftOut`; `joinedSpellingsAreOneRow`; `waitingReimbursementsListed` (employer label, bill date, left); `letGoNotListed` (LET_GO entries make no row); `nothingAtAll` → `isEmpty()`; `otherUsersDataAbsent`.
- [ ] **Step 2: Run** `-Dit.test=PeopleMonthlyIT` → FAIL (no such method).
- [ ] **Step 3: Implement** from existing code only: people = keys with a balance, loan entry, split part or share (main key after joins), minus `familyKeys`. Last month: each person's `person(userId, key).timeline()` items with `date` in `month`; kind map LENT→YOU_LENT, BORROWED→YOU_BORROWED, PAID_BACK and SHARE→CAME_BACK, REPAID→YOU_PAID_BACK, CASH_SETTLED by the entry's `isCashFromUser()` (true→YOU_PAID_BACK), LET_GO skipped; sum per (person, kind); sort amount descending. Still open: `ledgers.forUser(...).balances()` non-family, `owedToUser` sign splits the two lists, sorted by amount descending, labels from `labels(...)`; reimbursements from `waitingReimbursements()` with employer label. Totals are sums of all rows, not just the first 10.
- [ ] **Step 4: Run** → PASS; run `PeopleServiceIT` too (no regression). Commit `feat(shared): work out a month of money with people for the email`.

### Task 3: The email and its sending

**Files:**
- Modify: `backend/src/main/java/com/finora/notification/domain/NotificationType.java` (`PEOPLE_MONTHLY`)
- Create: `backend/src/main/resources/db/migration/V370__people_monthly_email_template.sql` (recheck the number against main and open PRs first)
- Create: `backend/src/main/java/com/finora/people/PeopleMonthlyEmail.java`
- Modify: `backend/src/main/java/com/finora/notification/provider/EmailNotificationProvider.java`
- Test: `backend/src/test/java/com/finora/people/PeopleMonthlyEmailTest.java`, `EmailNotificationProviderTest.java`

**Interfaces:**
- Consumes: `PeopleService.monthlySummary` (Task 2).
- Produces: `Optional<EmailMessage> PeopleMonthlyEmail.build(UUID userId, String to, YearMonth month)` — empty when the summary is empty; and `static EmailMessage render(String to, PeopleMonthly s, String baseUrl, String supportAddress)` (pure, unit-tested).

- [ ] **Step 1: Failing unit tests (`PeopleMonthlyEmailTest`, on `render`):** `subjectNamesTheMonth` ("Your month with people: May 2026"); `rowsAndAmountsInHtmlAndText` (`Rupees.format` amounts, both parts); `tenRowsThenAndMore` (12 rows → 10 shown + "and 2 more"); `emptySectionLeftOut`; `namesAreEscaped` (`A<b>&c` appears escaped in HTML); `hasOpenPeopleButtonAndTurnOffLink` (`/app/people`, `EmailLayout.NOTIFICATION_SETTINGS_PATH`).
- [ ] **Step 2: Failing provider tests (`EmailNotificationProviderTest`):** `peopleMonthlySendsTheBuiltEmail`; `unverifiedAtSendTimeIsRefused` (permanent failure, detail has no address); `emptyAtSendTimeSendsNothing` (permanent failure, detail exactly "nothing to send", provider `send` never called).
- [ ] **Step 3: Run** both → FAIL.
- [ ] **Step 4: Implement:** V370 inserts one EMAIL template for `PEOPLE_MONTHLY`: title "Your month with people", body "Your monthly summary of money with people is ready." (no params). `PeopleMonthlyEmail` builds with `EmailLayout.wrap(heading, bodyHtml, new CtaButton("Open People", base + "/app/people"), Footer.SUPPORT_LINK, supportAddress, base + NOTIFICATION_SETTINGS_PATH)` and a plain-text part with the same rows and the turn-off line. Provider case `PEOPLE_MONTHLY`: verified check, then `build`; month from `params.get("month")` (`YearMonth.parse`). Inject `PeopleMonthlyEmail` through `ObjectProvider` if a bean cycle appears.
- [ ] **Step 5: Run** both tests + `NotificationTemplate`-related ITs (`com.finora.notification.**.*IT`) → PASS. Commit `feat(shared): the monthly with-people email, built when it is sent`.

### Task 4: The monthly job

**Files:**
- Create: `backend/src/main/java/com/finora/people/PeopleMonthlyEmailJob.java`
- Modify: `application.yml` (`app.people.monthly-email.enabled ${PEOPLE_MONTHLY_EMAIL_ENABLED:true}`, `interval-ms ${PEOPLE_MONTHLY_EMAIL_INTERVAL_MS:3600000}`), `application-test.yml` (enabled false), `BackgroundJobCatalog` ("PeopleMonthlyEmailJob.scheduledRun" → "Monthly email about money with people")
- Test: `backend/src/test/java/com/finora/people/PeopleMonthlyEmailJobIT.java`

**Interfaces:** `int runDue(Instant now)` returns emails queued; `scheduledRun()` as `PeopleRemindersPush` (switched-off report, catch-and-report).

- [ ] **Step 1: Failing tests** (user ids forced to start with "0", data relative to a fixed IST instant in 2031): `queuesOneOnTheFirstAtTen` (one row, key `PEOPLE_MONTHLY_<id>_2031-04` for a run on 2031-05-01 10:00 IST, params exactly `{"month":"2031-04"}`); `secondRunSameMonthQueuesNothing`; `day2CatchesAMissedUser`; `nothingOnDay4`; `nothingAt0959OrAt2000`; `offByDefault` (no preference row → nothing); `unverifiedEmailNothing`; `suspendedNothing`; `emptySummaryNothing`; `switchOffSendsNothing` (enabled=false); `oneUsersFailureDoesNotStopOthers`.
- [ ] **Step 2: Run** `-Dit.test=PeopleMonthlyEmailJobIT` → FAIL.
- [ ] **Step 3: Implement:** candidate SQL keyset-paged (PAGE 500) from `new UUID(0,0)`: `status = ACTIVE`, `account_scope = USER`, `email_verified`, own `notification_preferences` row PEOPLE/EMAIL enabled, (loan_entries OR split_parts exist), no `notifications` row with this month's key + `":EMAIL"`. Per user: `monthlySummary(id, lastMonth, today)`; empty → skip; else `NotificationService.request(...)` per Global Constraints. Failures → `BackgroundJobReport.itemFailed`, log user id only.
- [ ] **Step 4: Run** → PASS; then the wide set: `com.finora.people.**.*IT, com.finora.notification.**.*IT, NotificationPreference*IT, AccountDeletionTableCoverageIT, AccountPurgeSweepServiceIT, BackgroundJob*IT, JobScheduleRegistryIT` + unit `./mvnw -q test` → 0 failures. Regenerate OpenAPI and client types only if the drift check shows a change (`backend/scripts/generate-openapi-spec.sh`). Commit `feat(shared): an hourly job on the first days of the month queues the with-people email`.

### Task 5: Checks and PR

- [ ] Mobile jest + tsc + eslint; web `tsc -b` + vitest for settings; hygiene scripts (`scripts/check-*.py`); migration number free; merge-tree clean against main.
- [ ] Self bug pass over the whole diff (no subagent, repo rule), each finding fixed RED→GREEN.
- [ ] Push, open PR (body ends with the Claude Code line), bind it, report.
