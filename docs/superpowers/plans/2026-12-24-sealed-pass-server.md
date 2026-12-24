# Sealed Pass, Part 1: Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server can make, show, claim and use a sealed pass, work out its answer, and give both people their Plus, all behind a switch that starts off.

**Architecture:** A new `com.finora.sealedpass` package owns one table, `sealed_passes`. Import code knows only a two-method interface, `FirstStatementPass`. Plus is given through the existing `referral_grants` rows. The old referral counters, codes and refunds are not changed.

**Tech Stack:** Java, Spring Boot, JPA with native queries, Flyway, PostgreSQL, JUnit 5, AssertJ, Testcontainers.

**Spec:** `docs/superpowers/specs/2026-12-24-sealed-pass-referral-design.md`

**Other parts, each with its own plan and pull request, written when the part before it is merged:**
2. Web: Refer and earn, `/pass`, sign-up carry, answer screen, after-import card.
3. Phone: the same screens, the `/pass` app link, removal of the "Premium" picture. Needs a store build.
4. Admin totals, Terms and Privacy, answer accuracy check, real-phone check, then the switch.

Part 1 alone changes nothing a customer can see.

## Global Constraints

- Flag key `SEALED_PASS`, seeded `false`. Off means no pass can be made, shown or claimed. A pass already claimed is still honoured.
- 3 passes per sender per calendar month, India time (`ReportingDay`). An unused link does not come back.
- A link can be claimed for 30 days. Once claimed it never expires.
- Sender: signed in, active, verified phone, at least one saved statement.
- Friend: verified phone, no statement ever saved (deleted ones count), never on a paid plan, no other pass, no referral code used, not the sender.
- Friend gets 30 days, sender gets 30 days, at most 3 sender rewards in any 365 days. A sender already paying for Plus: friend 60, sender 0. Fixed when the pass is made.
- A file that already earned Plus through another pass earns nothing. The statement still saves and the answer still shows.
- A pass failure must never fail or roll back a statement save.
- The friend's typed name is never sent to the server. The public endpoint returns the sender's first name only.
- Never log a pass code, a name or an amount.
- Commit messages carry no AI attribution. Commit scopes come from the commitlint list; use `backend`.
- Migration number is V387 as of 2026-12-24. Fetch and re-check before Task 1 and again before pushing.
- Tests run as `cd backend && ./mvnw -q -Dtest=<Class> test` for unit tests and `./mvnw -q verify -Dit.test=<Class> -Dtest=none -Dsurefire.failIfNoSpecifiedTests=false` for `*IT`.

## Review Focus

1. The same save arrives twice (double tap, or the hourly retry overlaps it): one friend grant and one sender grant, not two. Task 5.
2. Two people open one link together: one gets it, the other is told it has been used, and neither sees an error page. Task 4.
3. The friend deletes their account after using the pass: the sender keeps the earned days and the yearly count, and nobody can claim the pass again. Task 8.
4. A PDF with several accounts: the answer covers all of them, not just the first. Task 6.
5. A statement with only money coming in, or no purchases: the answer says so. No division by zero and no blank number. Task 6.

## File Structure

| File (under `backend/src/main/java/com/finora/` unless shown) | Responsibility |
|---|---|
| `resources/db/migration/V387__sealed_passes.sql` | Table, grant columns, switch, notification copy |
| `sealedpass/SealedPass.java`, `SealedPassQuestion.java`, `SealedPassRepository.java` | The record and its queries |
| `sealedpass/SealedPassCodes.java` | Make and tidy codes |
| `sealedpass/SealedPassService.java` | Make, list, preview, claim |
| `sealedpass/SealedPassRewardService.java` | Mark used, give Plus, tell the sender, retry |
| `sealedpass/SealedPassAnswers.java` | Pure sums: lines in, answer out |
| `sealedpass/SealedPassAnswerService.java` | Loads the lines for the friend's statement |
| `sealedpass/SealedPassSweep.java` | Hourly retry of missed rewards |
| `sealedpass/SealedPassDto.java`, `controller/SealedPassController.java` | API |
| `imports/FirstStatementPass.java` | The interface the import code calls |

---

### Task 1: Table, switch and grant length

**Files:**
- Create: `V387__sealed_passes.sql`, `sealedpass/SealedPass.java`, `sealedpass/SealedPassQuestion.java`, `sealedpass/SealedPassRepository.java`, `sealedpass/SealedPassCodes.java`
- Modify: `entity/ReferralGrant.java`, `service/ReferralGrantSweepService.java`, `notification/domain/NotificationType.java`
- Test: `sealedpass/SealedPassCodesTest.java`, `sealedpass/SealedPassSchemaIT.java`, `service/ReferralGrantSweepServiceTest.java`

**Interfaces:**
- Produces: `enum SealedPassQuestion { SMALL_PAYMENTS, WHERE_IT_WENT, EATING_OUT }`; `ReferralGrant.SOURCE_SEALED_PASS = "SEALED_PASS"`, `int getDays()/setDays(int)`; `SealedPassCodes.next(): String`, `SealedPassCodes.normalize(String): String` (null when it cannot be a pass code); notification types `SEALED_PASS_USED` and `SEALED_PASS_PLUS_STARTED`.

- [ ] **Step 1: Write the migration**

```sql
CREATE TABLE sealed_passes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    code VARCHAR(10) NOT NULL UNIQUE,
    question VARCHAR(20) NOT NULL CHECK (question IN ('SMALL_PAYMENTS', 'WHERE_IT_WENT', 'EATING_OUT')),
    friend_days INT NOT NULL CHECK (friend_days IN (30, 60)),
    sender_days INT NOT NULL CHECK (sender_days IN (0, 30)),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    opened_at TIMESTAMPTZ,
    not_ready_at TIMESTAMPTZ,
    claimed_by UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL,
    claimed_at TIMESTAMPTZ,
    used_at TIMESTAMPTZ,
    statement_import_id UUID REFERENCES statement_imports(id) ON DELETE SET NULL,
    content_hash VARCHAR(64),
    friend_rewarded_at TIMESTAMPTZ,
    sender_rewarded_at TIMESTAMPTZ,
    CHECK (used_at IS NULL OR claimed_at IS NOT NULL)
);
CREATE INDEX idx_sealed_passes_sender ON sealed_passes(sender_user_id, created_at);
CREATE INDEX idx_sealed_passes_hash ON sealed_passes(content_hash) WHERE friend_rewarded_at IS NOT NULL;
CREATE INDEX idx_sealed_passes_waiting ON sealed_passes(claimed_by) WHERE claimed_by IS NOT NULL AND used_at IS NULL;

ALTER TABLE referral_grants ADD COLUMN days INT NOT NULL DEFAULT 30 CHECK (days > 0);
ALTER TABLE referral_grants DROP CONSTRAINT chk_referral_grants_source;
ALTER TABLE referral_grants ADD CONSTRAINT chk_referral_grants_source
    CHECK (source IN ('REFERRAL', 'ADMIN_GIFT', 'SEALED_PASS'));
```

  In the same file insert the flag, enabled `false`, described as "Lets customers send a friend a sealed pass. When off, no pass can be made or claimed; passes already claimed still work." Insert EMAIL and PUSH rows in `notification_templates` for both types:

  | Type | Title | Body |
  |---|---|---|
  | `SEALED_PASS_USED` | A pass you sent was used | {{detail}} |
  | `SEALED_PASS_PLUS_STARTED` | Your free Plus has started | It runs until {{expiresAt}}. Nothing to pay and nothing to cancel. |

- [ ] **Step 2: Write the failing tests**

```java
// SealedPassCodesTest
assertThat(SealedPassCodes.next()).matches("[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{10}");
assertThat(SealedPassCodes.normalize(" k7mpx-rt4wd ")).isEqualTo("K7MPXRT4WD");
assertThat(SealedPassCodes.normalize("A1B2C3D4")).isNull();   // an 8-character referral code
assertThat(SealedPassCodes.normalize(null)).isNull();

// ReferralGrantSweepServiceTest: aSixtyDayGrantRunsSixtyDays
assertThat(Duration.between(grant.getActivatedAt(), grant.getExpiresAt()).toDays()).isEqualTo(60);
// aSealedPassGrantIsAnnouncedOnlyWhenItWaited: created now -> no notification;
// created 2 days ago -> one SEALED_PASS_PLUS_STARTED, no REFERRAL_GRANT_ACTIVATED

// SealedPassSchemaIT
assertThat(featureFlags.isEnabled("SEALED_PASS")).isFalse();
// saving and reading back a SealedPass keeps question, days and dates
```

- [ ] **Step 3: Run them.** Expected: they do not compile (`SealedPassCodes` missing).
- [ ] **Step 4: Implement.** `SealedPassCodes` uses `SecureRandom`. The sweep uses `plus(next.getDays(), DAYS)`. For a `SEALED_PASS` grant it sends `SEALED_PASS_PLUS_STARTED` only when the grant is more than 24 hours old, because a newer one was announced when it was earned. Other sources keep today's message. Give both types the same category and preference handling as `REFERRAL_GRANT_ACTIVATED`.
- [ ] **Step 5: Run the three test classes, `FlywayMigrationVersionUniquenessTest`, `UserForeignKeyDeleteRuleIT` and `ReferralSingleMilestoneCopyIT`.** Expected: pass.
- [ ] **Step 6: Commit** `feat(backend): sealed pass table, switch and grant length`

### Task 2: Make a pass and list my passes

**Files:**
- Create: `sealedpass/SealedPassService.java`, `sealedpass/SealedPassDto.java`, `controller/SealedPassController.java`
- Test: `sealedpass/SealedPassCreateIT.java`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `SealedPassService.create(UUID senderId, SealedPassQuestion question): CreatedPassDto(String code, SealedPassQuestion question, int friendDays, int senderDays, LocalDate lastDay, int passesLeft)`
  - `SealedPassService.mine(UUID userId): MyPassesDto(boolean enabled, boolean canSend, String blockedReason, int passesLeft, LocalDate nextPassesOn, int sentThisMonth, int usedThisMonth, int rewardsThisYear, int rewardLimit, int friendDays, int senderDays, ReceivedPassDto received)`; `blockedReason` is `PHONE`, `STATEMENT`, `NONE_LEFT` or null
  - `ReceivedPassDto(SealedPassQuestion question, String senderFirstName, int friendDays, int senderDays, boolean used)`, null when this person has claimed none
  - `POST /api/v1/passes` with `{question}`, `GET /api/v1/passes/mine`
  - Constants `PASSES_PER_MONTH = 3`, `REWARDS_PER_YEAR = 3`, `LINK_DAYS = 30`

- [ ] **Step 1: Write the failing tests** (real database, a pinned `ReportingDay` clock)

```java
// theFourthPassInAMonthIsRefused: 409 "You've sent your 3 passes this month. New ones on 1 January."
// passesComeBackOnTheFirstInIndia: made at 2026-12-31T18:29Z counts for December, at 18:31Z for January
// fiveAtOnceMakeOnlyThree: 5 threads -> exactly 3 rows
// aSenderWithoutASavedStatementIsRefused, aSenderWithoutAVerifiedPhoneIsRefused
// aPayingSenderGivesSixty: ACTIVE or PAST_DUE Plus -> friendDays 60, senderDays 0
// aSenderOnATrialGivesThirty: TRIAL -> 30 and 30
// aSenderWithFreePlusFromAGrantGivesThirty -> 30 and 30
// switchedOffNothingIsMade: 404 from create; mine() returns enabled=false, canSend=false
// atTheYearlyLimitAPassIsStillMade: 3 rewards in the last 365 days -> friendDays 30, senderDays 0
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Take `pg_advisory_xact_lock(hashtextextended('sealed-pass-sender:' || id, 0))` before counting, as `StatementPasswordRepository` does. "Saved a statement" is `InvitePromptRepository.successfulImportIds`' rule. Yearly rewards are the sender's own rows with `sender_rewarded_at` in the last 365 days.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): make a sealed pass`

### Task 3: The public view of a pass

**Files:**
- Modify: `SealedPassService.java`, `SealedPassController.java`, `config/SecurityConfig.java`, `config/RateLimitFilter.java`, `application.yml`
- Test: `sealedpass/SealedPassPreviewIT.java`, `config/RateLimitFilterIT.java`

**Interfaces:**
- Produces: `GET /api/v1/passes/{code}` returning `PassPreviewDto(boolean open, String senderFirstName, SealedPassQuestion question, Integer friendDays, Integer senderDays, LocalDate lastDay)`; `POST /api/v1/passes/{code}/seen` with `{step}`, `OPENED` or `NOT_READY`. Both need no sign-in.

- [ ] **Step 1: Write the failing tests**

```java
// anOpenPassShowsOnlyTheFirstName: "Asha Verma" -> "Asha"; the body has no surname, email or id
// unknownExpiredClaimedAndSwitchedOffLookTheSame: all return 200 {"open":false} with every other field null
// aSuspendedSendersPassIsClosed
// seenKeepsTheFirstTime: two OPENED calls -> opened_at unchanged by the second
// passesMineStillNeedsSignIn: GET /passes/mine and /passes/answer without a token -> 401
// theSixtyFirstLookupInAnHourFromOneAddressIsRefused -> 429
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The two sign-in-free rules match `/api/v1/passes/{code:[A-Za-z0-9]{10}}` and its `/seen`, so `mine` and `answer` stay protected. Limits: `pass-preview` 60 an hour per address for these two, `pass-claim` 10 an hour for `/api/v1/passes/claim`.
- [ ] **Step 4: Run, plus `FilterPathMatchingTest`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): public view of a sealed pass`

### Task 4: Claim a pass

**Files:**
- Modify: `SealedPassService.java`, `SealedPassController.java`, `service/ReferralService.java` (`applyCode`, `redeemCode`, `canApplyCode`)
- Test: `sealedpass/SealedPassClaimIT.java`, `service/ReferralApplyCodeIT.java`

**Interfaces:**
- Produces: `SealedPassService.claim(UUID userId, String rawCode): ReceivedPassDto`; `POST /api/v1/passes/claim` with `{code}`; `SealedPassService.hasClaimed(UUID userId): boolean`

- [ ] **Step 1: Write the failing tests**

```java
// twoPeopleAtOnceOnlyOneGetsIt: other gets 409 "This pass has already been used, or its last day has passed."
// claimingMyOwnClaimAgainIsFine: second claim by the same person returns the same pass
// refusals, each 409 with its own message:
//   own pass            "You can't open your own pass."
//   phone not verified  "Verify your phone number first."
//   statement saved     "Passes are for your first statement, and you've already saved one."
//   statement deleted   same message as above
//   ever paid           "Passes are for people new to Plus."
//   referral code used  "You've already used a friend's code."
// thirtyDaysToClaim: works at 29 days 23 hours, refused at 30 days
// theFriendsCodeBoxTakesAPass: ReferralService.applyCode(user, "K7MPX RT4WD") claims the pass
// afterAPassNoReferralCode: canApplyCode false; applyCode with a referral code refused
// aReferralCodeStillWorksAsBefore
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** One `UPDATE ... WHERE code = :code AND claimed_at IS NULL AND expires_at > :now`. Test `claimed_at`, not `claimed_by`, because deletion clears `claimed_by`. Turn a `claimed_by` unique violation into "You've already opened a pass."
- [ ] **Step 4: Run, plus `ReferralServiceTest`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): claim a sealed pass`

### Task 5: First statement of any length, and the reward

**Files:**
- Create: `imports/FirstStatementPass.java`, `sealedpass/SealedPassRewardService.java`, `sealedpass/SealedPassSweep.java`
- Modify: `imports/ImportService.java` (`freeLimitFinding`, `confirmSession`, `confirmMultiSection`), `observability/jobs/BackgroundJobCatalog.java`, `application.yml`, `application-test.yml`
- Test: `sealedpass/SealedPassRewardIT.java`, `sealedpass/SealedPassImportIT.java`

**Interfaces:**
- Produces:

```java
public interface FirstStatementPass {
    boolean liftsLengthLimit(UUID userId);
    void statementSaved(UUID userId);
}
```

  `SealedPassRewardService implements FirstStatementPass`; `useIfReady(UUID userId): boolean`; `SealedPassSweep.sweep(): int`.

- [ ] **Step 1: Write the failing import tests** (upload and confirm over HTTP, as `InvitePromptIT.stageAndConfirm` does)

```java
// aThreeMonthFirstStatementSavesWithAPass, and the upload answer carries no Free-limit notice
// theSameFileWithoutAPassIsStillRefused
// aSecondThreeMonthStatementIsRefusedOnceTheFreePlusEnds
// aRewardFailureDoesNotUndoTheSave: a throwing FirstStatementPass -> confirm 200, statement present
// aSaveThatImportedNothingDoesNotUseThePass
```

- [ ] **Step 2: Write the failing reward tests**

```java
// bothGetThirty: friend ACTIVE at once, expires +30 days; sender PENDING, days 30, source SEALED_PASS;
//   both grants' earnedFromReferralId is null
// sixtyForAPayingSendersFriend: friend 60 days; no sender grant
// useTwiceGivesOnce: useIfReady from 4 threads -> one friend grant, one sender grant, one notification
// aFriendWithAGiftRunningWaits: ACTIVE admin gift -> friend grant PENDING
// anEndedButUnsweptGrantDoesNotBlock: ACTIVE with a past end -> set EXPIRED, new grant ACTIVE
// theFourthRewardInAYearIsNotGiven: friend still gets 30; sender_rewarded_at stays null
// twoPassesUsedTogetherAtTheLimit: 2 rewards so far, 2 passes used at once -> exactly 1 more
// theSameFileOnTwoPassesPaysOnce, also when both are used at the same moment
// aSuspendedOrDeletedSenderGetsNothingTheFriendStillDoes
// switchedOffAClaimedPassIsStillHonoured
// theSweepFindsAMissedOne: claimed pass with a saved statement and no reward -> sweep() returns 1, then 0
```

- [ ] **Step 3: Run both.** Expected: FAIL.
- [ ] **Step 4: Implement.**
  - `ImportService` gets the interface by optional setter, like `setStuckCustomers`; null means no pass. `freeLimitFinding` returns null when `liftsLengthLimit` is true, checked after the plan check. It is true for a claimed, unused pass with no statement ever saved.
  - Both confirms call `AfterCommit.run("sealed pass", ...)`. The reward runs in a `REQUIRES_NEW` transaction, because the finished one is still attached there.
  - Order inside: lock the friend's pass row; stop if `used_at` is set or nothing is saved; take advisory locks on the file hash, then on the sender (`sealed-pass-sender:` key from Task 2); decide both rewards; write.
  - The friend's grant starts at once unless a grant or paid plan is running, using the expire-first step from `PlusGiftService.grant`.
  - Send the sender `SEALED_PASS_USED` keyed `SEALED_PASS_USED_` + pass id, by PUSH and EMAIL. `detail` is one of:
    - "30 days of Plus are being added to your account."
    - "Your 30 days of Plus will start when your current Plus ends." (paid plan or running grant)
    - "Your friend has 60 days of Plus." (`sender_days` is 0 and `friend_days` is 60)
    - "You've earned your 3 free months this year." (at the limit)
    - "Thank you for sharing Fynora." (same file, so nothing was earned)
  - The sweep runs hourly, copies `ReferralGrantSweepService`'s shape, is off in tests, and is listed in `BackgroundJobCatalog` as "Sealed pass rewards", "Gives the free Plus from a used pass if it was missed when the statement was saved."
- [ ] **Step 5: Run both, then every `ImportService*` and `Free*` test class, `ReferralGrantSweepServiceTest` and `InvitePromptIT`.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(backend): sealed pass rewards on the first saved statement`

### Task 6: The answer

**Files:**
- Create: `sealedpass/SealedPassAnswers.java`, `sealedpass/SealedPassAnswerService.java`
- Modify: `service/AnalyticsService.java`, `SealedPassController.java`
- Test: `sealedpass/SealedPassAnswersTest.java`, `sealedpass/SealedPassAnswerIT.java`

**Interfaces:**
- Produces:

```java
// AnalyticsService
public record StatementSpendLine(UUID categoryId, String categoryName, LocalDate date, BigDecimal printed,
                                 BigDecimal spend, boolean purchase) {}
public List<StatementSpendLine> statementSpendLines(UUID userId, Collection<UUID> statementImportIds)

// SealedPassAnswers
static Answer answer(SealedPassQuestion question, List<StatementSpendLine> lines)
record Answer(boolean certain, BigDecimal amount, String categoryName, UUID categoryId, int count,
              Integer sharePct, BigDecimal totalSpent, int payments, BigDecimal largest, LocalDate largestOn) {}
```

  `GET /api/v1/passes/answer` returns `PassAnswerDto(String state, SealedPassQuestion question, Answer answer, LocalDate from, LocalDate to, LocalDate plusUntil, boolean plusWaiting, boolean plusGiven, List<UUID> statementImportIds)`. `state` is `NO_PASS`, `SEALED`, `READY` or `REMOVED`.

- [ ] **Step 1: Write the failing sums tests**

```java
// smallPaymentsUnder200: 199.99 counts, 200.00 does not; 5 payments certain, 4 not
// aRefundedBigPurchaseIsNotSmall: printed 1000, spend 150 -> not counted
// eatingOut: category "Dining", any letter case; 3 purchases certain, 2 not
// whereItWent: largest named category; uncategorised 39.9% of spend certain, 40% not
// uncategorisedIsNeverTheAnswer
// refundsAreNetted: Dining 500 + 300 - 300 refund -> amount 500, count 2
// noSpending: certain false, totalSpent 0, payments 0, largest null, sharePct null
// moreRefundsThanSpending: totalSpent 0, never negative
// sharePctIsRounded: 6240 of 34600 -> 18
```

- [ ] **Step 2: Write the failing service tests**

```java
// theTotalMatchesTheDashboard: one-month statement -> totalSpent equals DashboardService.summarize's
//   spending for that month (own-account transfers and investments out, refunds netted)
// everyAccountInAPdfCounts: two imports with one content_hash -> both in the total
// changingACategoryChangesTheAnswer
// aDeletedStatementIsRemoved: state REMOVED, plusUntil still given
// datesComeFromThePrintedPeriodElseTheTransactions
// askingBeforeTheRewardRunsGivesIt: claimed, saved, not yet used -> READY and Plus active
// anotherPersonsAnswerIsNeverReturned
```

- [ ] **Step 3: Run.** Expected: FAIL.
- [ ] **Step 4: Implement.** `statementSpendLines` filters `activeSpend`'s rows by statement and leaves out investment transfers through `RefundNetting.excludingInvestmentTransfers`, so it cannot disagree with the dashboard. The statement is every live import of this person with the pass's `content_hash`. `answer` calls `useIfReady` first. `plusGiven` is false for a repeated file.
- [ ] **Step 5: Run, plus `AnalyticsServiceTest`.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(backend): work out a sealed pass answer`

### Task 7: The first-statement email names the question

**Files:**
- Modify: `service/EmailProvider.java`, `ResendEmailProvider.java`, `NoOpEmailProvider.java`, `notification/provider/EmailNotificationProvider.java`, `SealedPassService.java`
- Test: `EmailNotificationProviderTest.java`, `service/FirstStatementEmailTest.java`

**Interfaces:**
- Produces: `sendFirstStatementEmail(String toEmail, String firstName, String sealedQuestion)`, null for no pass; `SealedPassService.waitingQuestion(UUID userId): Optional<SealedPassQuestion>`; `SealedPassQuestion.text()`: "How much do small payments add up to?", "Where did most of the money go?", "What did eating out really cost?"

- [ ] **Step 1: Write the failing tests**

```java
// withAPass: subject "Your question is still sealed"; body has
//   "Your friend asked: How much do small payments add up to? Add one statement to see your answer."
// withoutAPass: subject and body exactly as today
// aFailedPassLookupStillSendsTheUsualEmail
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Replace only the subject and the "doesn't have a statement yet" paragraph. The steps, the job's timing and its once-ever rule do not change.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): name the sealed question in the first-statement email`

### Task 8: Deleting an account, and the data export

**Files:**
- Modify: `service/AccountPurgeSweepService.java`, `service/DataExportService.java`, `dto/DataExportDto.java`, `SealedPassRepository.java`
- Test: `AccountPurgeSweepServiceIT.java`, `DataExportServiceTest.java`, `DataExportServiceIT.java`

**Interfaces:**
- Produces: `deleteUnclaimedBySender(UUID)`, `forgetSender(UUID)`, `forgetFriend(UUID)`; `sealed_passes.json` with `SealedPassExportDto(String role, SealedPassQuestion question, int days, Instant createdAt, Instant claimedAt, Instant usedAt)`, role `SENT` or `RECEIVED`

- [ ] **Step 1: Write the failing tests**

```java
// aDeletedSender: unclaimed pass gone; claimed pass kept, sender_user_id null, friend can still use it
// aDeletedFriend: claimed_by, statement_import_id and content_hash null; used_at and sender_rewarded_at kept;
//   the sender's grant is still there; the code cannot be claimed again
// export SENT rows: claimedAt and usedAt are null, since they are the friend's activity
// export RECEIVED row: no sender id or name
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Call the three methods beside the referral deletes. Add the file to the export's manifest as "Sealed passes you sent and, if you opened one, that pass. The other person is never named."
- [ ] **Step 4: Run, plus `UserForeignKeyDeleteRuleIT`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): sealed passes in deletion and export`

### Task 9: API file and full check

- [ ] **Step 1:** Regenerate `backend/openapi/openapi.json` with `backend/scripts/generate-openapi-spec.sh` (setup in `docs/engineering/openapi-contracts.md`), then run `npm run generate:types` in `frontend` and in `mobile`.
- [ ] **Step 2:** Run the whole backend suite, unit and integration, and both apps' type checks. Expected: all pass. Report any failure that is also on `main` separately.
- [ ] **Step 3:** With the flag on in a local database, walk one pass by API calls: make, preview, claim, save a three-month synthetic CSV, read the answer, then run the sweep and see the sender's 30 days. Then delete the friend and check that the sender still has them.
- [ ] **Step 4:** Fetch `origin/main`, re-check the migration number, and commit `chore(backend): refresh API types`.
