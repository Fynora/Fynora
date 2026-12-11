# People Part 17 PR 1: "Money with people" switch and after-upload push — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Money with people" push switch (on by default) and a push about 3 hours after an upload whose Part 15 card is still showing.

**Architecture:** New `NotificationCategory.PEOPLE` in the existing preference table; a scheduled sweep
(`PeopleUploadNewsPush`) picks users from SQL, asks `PeopleService.uploadNews` whether the card still shows,
then claims the day in `people_push_days` and queues `PEOPLE_UPLOAD_NEWS` through the outbox in one
transaction. Phone routes the new type to the Insights tab.

**Tech Stack:** Spring Boot / JdbcTemplate / Flyway; React (web), React Native (phone).

**Spec:** `docs/superpowers/specs/2026-12-10-people-part17-notifications-design.md` (PR 1 section).

## Global Constraints

- Copy, label: `Money with people`; description: `Shares that came in, payments still to come, and reminders. Names and amounts never show on your lock screen.`
- Push title `Money with people`; body `Your latest statement has news about money with people. Tap to see it.` No names, no amounts.
- Unset PEOPLE:PUSH = the user's FINANCIAL:PUSH choice, else true. Stepped-away accounts: false.
- Window: confirmed at least 3 h and at most 48 h ago. Send only 09:00–21:00 Asia/Kolkata (`UserZone.DEFAULT`).
- Once per upload: outbox key `PEOPLE_UPLOAD_NEWS_<uploadKey>` (uploadKey = newest import id, as Part 15).
- At most one People push per user per Indian day (`people_push_days`).
- Only uploads with `imported_at >=` the start instant stored by migration V368.
- Older apps: PEOPLE is listed only when a client asks for it (`?categories=`); the 1.2.x phone skips unknown keys.
- Commit messages: no AI trailer. Invented names/amounts in tests.

## Review Focus

1. Got it tapped before the 3 h mark → no push (Task 3 test `noPushOnceGotItWasTapped`).
2. Switch off (or FINANCIAL push off and PEOPLE unset) → no push, and nothing queued (Task 3 `switchOffSendsNothing`, `allPushesOffMeansNoPeoplePush`).
3. Run at 23:00 IST → nothing; next morning run sends if still within 48 h (Task 3 `nightWaitsForMorning`).
4. Two sweeps / two instances → one push (Task 3 `secondRunSendsNothing`).
5. Upload before the start instant, or a deleted newest upload → nothing (Task 3 `uploadBeforeStartIsIgnored`, `deletedNewestUploadSendsNothing`).

---

### Task 1: PEOPLE category, default and listing

**Files:**
- Modify: `backend/.../notification/domain/NotificationCategory.java`, `notification/api/NotificationPreferenceService.java`, `notification/api/DatabaseNotificationPreferenceResolver.java`
- Test: `backend/src/test/java/com/finora/notification/api/PeoplePreferenceIT.java` (or extend the existing preference IT)

**Interfaces:** Produces `NotificationCategory.PEOPLE`; `PEOPLE_CHANNELS = List.of(PUSH)`.

- [ ] Tests: listed only when asked (`?categories=FINANCIAL` → no PEOPLE row; `FINANCIAL,PEOPLE` → `PEOPLE:PUSH` enabled=true); unset follows FINANCIAL:PUSH=false → false; own choice wins; PUT PEOPLE:PUSH works and records history; PUT PEOPLE:EMAIL → 400; resolver `isEnabled(user, PEOPLE, PUSH)` false for a suspended user.
- [ ] Run → FAIL. Implement (list order FINANCIAL, REMINDERS, PEOPLE, MARKETING; error message names PEOPLE). Run → PASS. Commit.

### Task 2: Migration V368 and the notifier

**Files:**
- Create: `backend/src/main/resources/db/migration/V368__people_push.sql` — `people_push_start(id smallint PK CHECK id=1, started_at timestamptz NOT NULL DEFAULT now())` with its one row; `people_push_days(user_id uuid, day date, notification_key text, PRIMARY KEY(user_id, day))`; `notification_templates` row PEOPLE_UPLOAD_NEWS/PUSH with the Global Constraints copy.
- Modify: `NotificationType.java` (+`PEOPLE_UPLOAD_NEWS`)
- Create: `backend/src/main/java/com/finora/people/PeoplePushNotifier.java`

**Interfaces:** `boolean PeoplePushNotifier.sendUploadNews(UUID userId, String uploadKey, LocalDate istDay)` — in one transaction: `INSERT ... ON CONFLICT DO NOTHING` into `people_push_days`; if no row claimed return false; `notificationService.request(...)` PEOPLE/NORMAL/PUSH key `PEOPLE_UPLOAD_NEWS_<uploadKey>`, params `{}`; if the request queued nothing (duplicate key or switched off), roll back the day claim and return false.

- [ ] Tests (IT): first call true and one notification row with the template copy; second call same key false; a different upload same day false (day held); switched off → false and no `people_push_days` row.
- [ ] FAIL → implement → PASS. Commit.

### Task 3: The sweep

**Files:**
- Create: `backend/src/main/java/com/finora/people/PeopleUploadNewsPush.java`
- Test: `backend/src/test/java/com/finora/people/PeopleUploadNewsPushIT.java`

**Interfaces:** `int runDue(Instant now)`; `@Scheduled(fixedDelayString="${app.people.upload-news-push.interval-ms:900000}", initialDelayString="${app.people.upload-news-push.initial-delay-ms:300000}")`; switch `app.people.upload-news-push.enabled` (default true).

Candidate SQL (batch 500): active user scope, live device token, PEOPLE:PUSH enabled by the COALESCE rule, newest non-superseded import of the user is not deleted and has `imported_at` in `[now-48h, now-3h]` and `>= people_push_start.started_at`, no notification with key `PEOPLE_UPLOAD_NEWS_<id>:PUSH`, no UPLOAD_NEWS ack for it, no `people_push_days` row for today. For each: `PeopleService.uploadNews(userId)` outside any write transaction; non-null and its key equals the candidate's import id → `sendUploadNews`. One user's failure is logged and skipped.

- [ ] Tests: sends at +3h01m in daytime; nothing at +2h59m; nothing past 48 h; Review Focus 1–5; card empty (uploadNews null) → nothing.
- [ ] FAIL → implement → PASS. Commit.

### Task 4: Clients

**Files:** `frontend/src/api/endpoints.ts`, `mobile/src/api/endpoints.ts` (`PREFERENCE_CATEGORIES` gains PEOPLE), `frontend/src/pages/settings/NotificationsPane.tsx`, `mobile/src/screens/settings/NotificationPreferencesSection.tsx` (`'PEOPLE:PUSH'` copy), `mobile/src/navigation/usePushNotificationNavigation.ts` (`PEOPLE_UPLOAD_NEWS` → `'Insights'`, navigates to the Insights tab), `backend/openapi/openapi.json` + regenerated types (frontend, mobile, admin-portal).

- [ ] Tests: web + phone settings show "Money with people" with its description and toggling sends `PEOPLE`/`PUSH`; categories request includes PEOPLE; phone push tap with type PEOPLE_UPLOAD_NEWS navigates to Insights.
- [ ] FAIL → implement → PASS; tsc + eslint both apps. Commit.

### Task 5: Verify

- [ ] `./mvnw -o verify` with notification + people ITs; full web vitest; full phone jest; tsc/eslint.
- [ ] Bug pass over the diff; V368 still free on origin/main; open PR.
