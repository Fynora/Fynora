# People Part 17 PR 2: daily reminders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three calendar reminders about money with people (a passed due date, someone owing a while, a reimbursement waiting 30 days), one People push a day, tapping opens the person's page through a private reference.

**Architecture:** An hourly job (10:00-20:00 IST) narrows users in SQL, asks `PeopleService` for that user's reminders (built from the same ledger and settle questions Insights uses, without the display cap), and queues the first one through PR 1's `PeoplePushNotifier` (shared one-a-day claim). FCM data gains `ref` (the notification id); the phone looks the person up with it after a tap.

**Tech Stack:** Spring Boot / JdbcTemplate / Flyway (backend), React Native + jest (mobile).

**Spec:** `docs/superpowers/specs/2026-12-11-people-part17-pr2-reminders-design.md` (parent: `2026-12-10-people-part17-notifications-design.md`).

## Global Constraints

- Category `PEOPLE`, channel PUSH only, priority NORMAL; title for all "Money with people".
- Bodies, exact: due (owed to user) "A date you set for money with someone has passed. Tap to see it."; due (user borrowed) "A date you set to pay someone back has passed. Tap to see it."; owed a while "Someone has owed you money for a while. Tap to see it."; reimbursement "A reimbursement has been waiting for a month. Tap to see it."
- Send window: 10:00 inclusive to 20:00 exclusive, `UserZone.DEFAULT` (IST). Hourly.
- Order: DUE_PASSED and REPAY_DUE_PASSED (one rank, oldest due first), then REIMBURSEMENT_WAITING (oldest bill first), then OWED_A_WHILE (oldest first).
- Days: due reminder day = passed due date + 1; owed-a-while day = earliest open item's date + `SETTLE_AFTER_DAYS` (60); reimbursement day = bill date + 30. A reminder fires only when its day ≤ today and day ≥ launch day (`people_push_start.started_at` as an IST date).
- Outbox keys never contain a person key: `PEOPLE_DUE_PASSED_<hash>`, `PEOPLE_REPAY_DUE_PASSED_<hash>`, `PEOPLE_OWED_A_WHILE_<hash>` (hash = first 32 hex of SHA-256 of `kind|ackKey`), `PEOPLE_REIMBURSEMENT_WAITING_<partId>`.
- FCM data carries `type` and `ref` only; never a person key.
- Family never; answered (acknowledged) questions never; stepped-away / switch off / all pushes off never.
- Invented names and amounts in tests. No `java.sql`/`java.util.Date` types (`ProductionCodeHygieneTest`).
- Commit subjects lower case, header ≤ 100 chars, scope `shared`/`mobile`/`docs`; no AI trailer.
- Node via `npx -y node@22`; mobile jest with `NODE_OPTIONS=--experimental-vm-modules`.

## Review Focus

1. A balance with two open items, one due and one not: the due date drives (DUE_PASSED), never both a DUE and an OWED push for the same person on different days for the same Insights key. → Task 2 test `oneQuestionOnePushEvenWithMixedItems`.
2. A user whose settle question became due before launch and was never answered: never pushed, even though Insights shows it. → Task 2 test `questionDueBeforeLaunchNeverPushes`.
3. The phone is offline when the person taps: lands on the People list, not nowhere. → Task 5 test `opensPeopleListWhenLookupFails`.
4. A notification id from another user, or of another type (e.g. `PEOPLE_UPLOAD_NEWS`), passed to the lookup: 404, same body as an unknown id. → Task 4 tests.
5. The job runs on two servers at once: one push. → Task 3 test `twoRunsAtOnceSendOne` (two threads on `runDue`).

---

### Task 1: Types, templates, and `ref` in the push data

**Files:**
- Create: `backend/src/main/resources/db/migration/V369__people_reminder_templates.sql` (re-check V369 is free on origin/main before pushing)
- Modify: `backend/src/main/java/com/finora/notification/domain/NotificationType.java` (append 4 values)
- Modify: `backend/src/main/java/com/finora/notification/provider/FcmMessageSender.java`, `FirebaseFcmMessageSender.java`, `FcmPushProvider.java:142`
- Test: `FirebaseFcmMessageSenderPayloadTest` (existing), `FcmPushProviderTest` (existing), a template-coverage check if one exists (grep `notification_templates` in tests)

**Interfaces:**
- Produces: `NotificationType.PEOPLE_DUE_PASSED, PEOPLE_REPAY_DUE_PASSED, PEOPLE_OWED_A_WHILE, PEOPLE_REIMBURSEMENT_WAITING`; `FcmMessageSender.send(String token, String title, String body, String type, String ref)` as a `default` method that calls the 4-argument one (keeps test lambdas compiling); `FirebaseFcmMessageSender` overrides it and adds `putData("ref", ref)` when non-null; `FcmPushProvider` calls the 5-argument form with `notification.getId().toString()`.

- [ ] **Step 1: Failing tests** — `buildMessage(..., "PEOPLE_DUE_PASSED", "<uuid>")` has data `{type: "PEOPLE_DUE_PASSED", ref: "<uuid>"}` and exactly those two keys; `FcmPushProvider` passes the notification's id as `ref` (capturing fake sender).
- [ ] **Step 2: Run** `./mvnw -q test -Dtest='FirebaseFcmMessageSenderPayloadTest,FcmPushProviderTest'` → FAIL (no 5-arg method).
- [ ] **Step 3: Implement** the interface default, override, provider call; enum values; V369 inserts one PUSH template per type with the Global Constraints copy.
- [ ] **Step 4: Run** same tests → PASS; then `./mvnw -q test -Dtest='*Notification*Test,*Fcm*Test'` → PASS.
- [ ] **Step 5: Commit** `feat(shared): people reminder types, their wording, and a private ref in every push`

### Task 2: `PeopleService.reminders(userId, today, launchDay)`

**Files:**
- Create: `backend/src/main/java/com/finora/people/PeopleReminder.java`
- Modify: `backend/src/main/java/com/finora/people/PeopleSuggestions.java` (extract section E into `static List<Suggestion> settleItems(Input in)` used by `build`; returns items before ack filtering and caps), `PeopleService.java`
- Test: `backend/src/test/java/com/finora/people/PeopleRemindersIT.java`

**Interfaces:**
- Produces:
  - `public record PeopleReminder(Kind kind, String outboxKey, String personKey, LocalDate day)` with `enum Kind { DUE_PASSED, REPAY_DUE_PASSED, REIMBURSEMENT_WAITING, OWED_A_WHILE }` (declaration order = send order; `NotificationType type()` maps each to its `PEOPLE_*` type).
  - `@Transactional(readOnly = true) public List<PeopleReminder> reminders(UUID userId, LocalDate today, LocalDate launchDay)` in `PeopleService`: sorted by kind order then `day`; empty when the user has no live accounts.
- Rules: settle items come from `settleItems` with `also = {SETTLE_OWED}`, filtered by the same `acknowledged(...)` Insights uses; `SETTLE`/`SETTLE_OWED` with `passedDue` → DUE_PASSED / REPAY_DUE_PASSED, day = passedDue + 1; `SETTLE` without `passedDue` → OWED_A_WHILE (day as in Global Constraints); `SETTLE_OWED` without `passedDue` → nothing. Reimbursements from `ledger.waitingReimbursements()` with billDate + 30 ≤ today → REIMBURSEMENT_WAITING, personKey = `employerKey`. Drop any with `day < launchDay`.

- [ ] **Step 1: Failing ITs** (invented people "Asha Verma", ₹1,200 etc.):
  `dueDatePassedGivesDueReminderDayAfter` (due 2026-12-20; today 12-20 → none; 12-21 → one DUE_PASSED, day 12-21, key starts `PEOPLE_DUE_PASSED_`, personKey = Asha's key, key contains no part of the person key);
  `borrowedWithDueGivesRepayReminder`;
  `owedSixtyDaysGivesOwedAWhile` (day 59 none, day 60 one);
  `familyNeverReminded`;
  `keepWaitingStopsIt` (ack `SETTLE|<ackKey>` → empty);
  `newDueDateMakesNewKey`;
  `reimbursementOnDayThirty` (29 none, 30 one, received → none);
  `oneQuestionOnePushEvenWithMixedItems`;
  `questionDueBeforeLaunchNeverPushes`;
  `orderedDueThenReimbursementThenOwed`;
  `insightsListUnchanged` (`suggestions(userId)` output identical before/after the extraction for a mixed fixture).
- [ ] **Step 2: Run** `./mvnw -q verify -Dit.test=PeopleRemindersIT -Dtest=NoUnitTests -Dsurefire.failIfNoSpecifiedTests=false` → FAIL.
- [ ] **Step 3: Implement** as in Interfaces; hash via `MessageDigest` SHA-256, lower-case hex, first 32 chars.
- [ ] **Step 4: Run** the IT → PASS; `./mvnw -q test -Dtest='PeopleSuggestions*Test'` and `-Dit.test='People*IT'` → PASS.
- [ ] **Step 5: Commit** `feat(shared): the people reminders a user has today, from insights' own questions`

### Task 3: Notifier `sendReminder` and the hourly job

**Files:**
- Modify: `backend/src/main/java/com/finora/people/PeoplePushNotifier.java`
- Create: `backend/src/main/java/com/finora/people/PeopleRemindersPush.java`
- Modify: `application.yml` (`app.people.reminders-push.enabled` `${PEOPLE_REMINDERS_PUSH_ENABLED:true}`, `interval-ms` `${PEOPLE_REMINDERS_PUSH_INTERVAL_MS:3600000}`), `application-test.yml` (enabled false), `BackgroundJobCatalog.java` (`"PeopleRemindersPush.scheduledRun"`, "Money with people reminders", "Reminds customers about due dates, money owed for a while, and reimbursements still waiting.")
- Test: `PeoplePushNotifierIT` (extend), `backend/src/test/java/com/finora/people/PeopleRemindersPushIT.java`

**Interfaces:**
- Consumes: Task 2 `reminders(...)`, `PeopleReminder`.
- Produces: `public boolean sendReminder(UUID userId, PeopleReminder r, LocalDate istDay)` — same claim/rollback path as `sendUploadNews`, params `Map.of("personKey", r.personKey())`; `public int runDue(Instant now)` on `PeopleRemindersPush`.
- Job: window check; candidates as `PeopleUploadNewsPush.candidates` minus the upload parts, plus `EXISTS (loan_entries le WHERE le.user_id = u.id) OR EXISTS (split_parts sp WHERE sp.user_id = u.id)`, keyset from `new UUID(0,0)`, PAGE 500; launch day = `started_at` in IST; per user: walk `reminders(...)` in order, skip any whose `outboxKey + ":PUSH"` already exists in `notifications`, send the first remaining; per-user failure logged via `BackgroundJobReport.itemFailed`, never stops the run.

- [ ] **Step 1: Failing tests**: notifier stores `personKey` in the notification's params and claims the day; job: `sendsAtTenOClock`, `nothingAt0959OrAt2000`, `secondRunSameDaySendsNothing`, `nextDaySendsTheNextReminder`, `afterUploadPushTakesTheDay` (a `people_push_days` row today → none), `switchOffSendsNothing`, `noDeviceSendsNothing`, `suspendedSendsNothing`, `alreadySentKeySkippedForNext`, `twoRunsAtOnceSendOne`. User ids forced to start with "0" as in `PeopleUploadNewsPushIT`.
- [ ] **Step 2: Run** `-Dit.test='PeoplePushNotifierIT,PeopleRemindersPushIT'` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; plus `-Dit.test='BackgroundJob*IT,JobScheduleRegistryIT,PeopleUploadNewsPushIT'` → PASS.
- [ ] **Step 5: Commit** `feat(shared): an hourly daytime job sends one people reminder a day`

### Task 4: The lookup endpoint

**Files:**
- Modify: `backend/src/main/java/com/finora/people/PeopleController.java`, `PeopleService.java`; `backend/openapi/openapi.json`; regenerate `frontend|mobile|admin-portal/src/api/generated-types.ts` (`openapi-typescript@7.13.0`)
- Test: `PeopleControllerIT` (extend)

**Interfaces:**
- Produces: `GET /api/v1/people/push-target/{notificationId}` → `200 {"personKey": "..."}`; `PeopleService.pushTarget(UUID userId, UUID notificationId): Optional<String>` reading `notifications.params->>'personKey'` where `id = ? AND user_id = ? AND type IN (the 4 reminder types)`.
- Note: the design wrote `/api/people/...`; the controller's real base is `/api/v1/people` (ruling).

- [ ] **Step 1: Failing ITs**: owner gets the key; other user → 404; `PEOPLE_UPLOAD_NEWS` id → 404; unknown id → 404 with the same body; unauthenticated → 401.
- [ ] **Step 2: Run** `-Dit.test=PeopleControllerIT` → FAIL.
- [ ] **Step 3: Implement**; add to openapi; regenerate the three type files.
- [ ] **Step 4: Run** → PASS; `cd frontend && npx -y node@22 node_modules/.bin/tsc -b` exit 0.
- [ ] **Step 5: Commit** `feat(shared): the phone can ask which person a reminder is about`

### Task 5: Phone tap and foreground handling

**Files:**
- Modify: `mobile/src/api/endpoints.ts` (`peopleApi.pushTarget(ref: string): Promise<string | null>`), `mobile/src/navigation/usePushNotificationNavigation.ts`, `mobile/src/lib/systemNotification.ts` (press listener gets `{type, ref}`), `mobile/src/context/AuthContext.tsx`
- Test: the matching `*.test.ts(x)` files

**Interfaces:**
- Consumes: Task 1 `ref`; Task 4 endpoint.
- Produces: `PushRoute` gains `'Person'`; the 4 reminder types map to it; on consume: `pushTarget(ref)` → `navigate('More', { screen: 'Person', params: { personKey }, initial: false })`, else (null, throw, no ref) `navigate('More', { screen: 'People', initial: false })`. `onSystemNotificationPress(listener: (data: { type: string; ref?: string }) => void)`. AuthContext treats the 4 types like `PEOPLE_UPLOAD_NEWS` (system notification, no Alert) and passes `{ type, ref }`.

- [ ] **Step 1: Failing tests**: `opensPersonForDueReminder` (fake lookup returns a key → Person with it); `opensPeopleListWhenLookupFails` (reject, and null); `opensPeopleListWithoutRef`; in-app copy tap with `{type, ref}` → Person; signed-out tap ignored; AuthContext posts each reminder type as a system notification with `{type, ref}`, no Alert; systemNotification press reports `{type, ref}`.
- [ ] **Step 2: Run** `NODE_OPTIONS=--experimental-vm-modules npx -y node@22 node_modules/.bin/jest src/navigation/usePushNotificationNavigation.test.ts src/lib/systemNotification src/context/AuthContext.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; `python3 scripts/check-nav-tracking-coverage.py` clean; mobile `tsc --noEmit` and eslint exit 0.
- [ ] **Step 5: Commit** `feat(mobile): tapping a people reminder opens that person`

### Task 6: Full verify, bug pass, PR

- [ ] Full mobile jest, web vitest + tsc + lint, backend `verify` with `it.test=com.finora.notification.**.*IT,com.finora.people.*IT,Notification*IT,BackgroundJob*IT,JobScheduleRegistryIT,DataExport*IT,UserForeignKeyDeleteRuleIT,PeopleControllerIT,InsightAcknowledgementsIT`; all pass.
- [ ] Bug pass over the whole diff against the spec and this Review Focus; fix with failing tests first.
- [ ] V369 still free on origin/main; `git merge-tree` clean; no AI trailer; push; open the PR (body ends with the Claude Code line); bind it.
