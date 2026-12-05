# People Part 7c: Repeat every month + Coming up — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (Native, inline). Steps use checkbox (`- [ ]`) syntax.

**Goal:** "Repeat every month" on the Split screen saves a split as a rule that splits each later matching bill the same way; Coming up shows whose part of a repeated split is still open and marks it late.

**Architecture:** A repeat rule (`split_repeats` + `split_repeat_parts`) is copied from one bill's split. Before any ledger read, `SplitRepeatService.apply` turns each later matching bill the rule has not yet seen into a real `bill_splits` row (so 7a/7b payments, let go and undo work unchanged), and records every bill it looked at in `split_repeat_bills` so it never looks twice. A bill whose By-amount parts no longer fit is recorded `DIDNT_FIT` and asked about with a new question kind `REPEAT_CHECK`. Open parts of rule-made splits go to a new `expectedParts` list beside `expected`.

**Tech Stack:** Spring Boot / JPA / Flyway (backend), React + React Query (web), React Native (phone).

**Spec:** `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md` §6 Part 7, "Every month".

## Global Constraints

- Sid 2026-12-05 decisions:
  - **New amount:** Equally and By parts re-divide the new bill. By amount keeps each person's rupees, and the user takes the rest. If those rupees add up to more than the bill, that month is not split and asks the user instead.
  - **Which bills:** only matching bills dated after the bill the rule was set on.
  - **Hand splits:** a bill already split by hand is left alone.
  - **Stopping:** splits the rule already made are kept. Before stopping, the rule is applied once, so bills already imported get split first.
- "Matching" is the share-rule test from `PeopleLedger.ruleCandidates`: the same category, plus the same payee key (through joins), or the same merchant when the key names no one. The amount is never part of the match.
- A new suggestion kind reaches only an app that asks for it through `?also=` (shipped apps crash on unknown kinds). A new field is optional on the client, so an older server works.
- Next migration: V356. Check that `origin/main` has not taken it before pushing.
- No AI attribution in commits. commitlint scope is `shared` (there is no `people` scope).

## Review Focus

1. **Undo on a rule-made split.** The bill stays undone, and the next read must not split it again (`split_repeat_bills` row).
2. **A write transaction calls `forUser`** (for example `BillSplitService.save`). `apply` must not run inside it, because it would deadlock on the advisory lock or unique index. It runs only when no transaction is active or the current one is read-only.
3. **Two reads at once.** Both may try to apply. The advisory lock plus the unique `(repeat_id, bill_txn_id)` constraint mean exactly one split is made.
4. **The bill is already partly linked as shares.** Parts divide `available`, not the bill amount (as in 7a).
5. **A person in the rule has since been joined into someone else.** The new part uses `joins.mainOf(key)`.

---

### Task 1: Migration, entities, export and purge

**Files:**
- Create: `backend/src/main/resources/db/migration/V356__split_repeats.sql`
- Create entities `SplitRepeat`, `SplitRepeatPart`, `SplitRepeatBill`, each with a repository.
- Modify: `BillSplit` (add `repeatId`), `PeopleData` (export and delete).

**Schema:**
- `split_repeats`: id, user_id, source_bill_txn_id (FK transactions ON DELETE CASCADE), bill_category_id, bill_payee_key, bill_merchant, from_date DATE, mode, user_parts, created_at, updated_at, removed_at. CHECK payee_key or merchant.
- `split_repeat_parts`: id, repeat_id (ON DELETE CASCADE), person_key, position, amount > 0, parts.
- `split_repeat_bills`: repeat_id, bill_txn_id, outcome IN ('SPLIT','HAND','DIDNT_FIT'), created_at. PRIMARY KEY (repeat_id, bill_txn_id).
- `bill_splits.repeat_id`: UUID NULL REFERENCES split_repeats ON DELETE SET NULL.
- Add `REPEAT_CHECK` to the `insight_acknowledgements` kind check (copy the V355 list).

**Steps:**
- [ ] Extend the PeopleData export and delete IT to cover the new rows. Run it and watch it fail.
- [ ] Write the migration, entities and repositories. Wire them into PeopleData.
- [ ] Run the IT and watch it pass. Commit.

### Task 2: Dividing a repeated split (pure)

- **Produces:** `static List<BigDecimal> BillSplitService.amounts(Mode mode, Integer userParts, List<BigDecimal> amounts, List<Integer> parts, BigDecimal available)`. This extracts the body of today's `amounts(req, available)`. It returns null when By-amount rupees add up to more than `available`.
- **Tests** (`BillSplitAmountsTest`):
  - Equal: 3,100 among you and 2 people gives 1,033.33 each, and the leftover paise go to you.
  - Parts 2:1:1 re-divides 3,100.
  - Amount: 1,200 + 800 on a 3,100 bill fits.
  - Amount: 1,200 + 800 on a 1,900 bill returns null.
- [ ] Write the tests, then make them pass with the extraction.

### Task 3: SplitRepeatService — save, apply, stop

- **Consumes:** Task 1 repositories and Task 2 `amounts`.
- **Produces:**
  - `void fromSplit(UUID userId, UUID billId)`: makes or updates the rule from this bill's saved split.
    - If an active rule with the same identity exists, its parts and mode are replaced.
    - Otherwise a new rule is made, with `from_date` set to the bill date.
    - The bill is recorded `SPLIT`.
  - `void stopFor(UUID userId, UUID billId)`: finds the active rule this bill is the source of, or that made its split. It runs `apply`, then sets `removed_at`.
  - `void apply(UUID userId)`: works in its own REQUIRES_NEW transaction and takes the advisory lock. For each active rule and each matching bill with a date after `from_date` and no `split_repeat_bills` row:
    - The bill is not plain, not a bill, or has a loan answer: skip it and record nothing.
    - It already has a split: record `HAND`.
    - The amounts come back null: record `DIDNT_FIT`.
    - Otherwise save a `bill_splits` row with `repeat_id` and parts keyed `joins.mainOf(key)`, then record `SPLIT`.
    - Returns at once when there are no active rules.
  - `Set<UUID> didntFit(UUID userId)`: bills from active rules recorded `DIDNT_FIT` that still have no split.
- **Hook:** `PeopleLedgerService.forUser(userId, joins)` calls `repeats.apply(userId)` first, but only when `!isActualTransactionActive() || isCurrentTransactionReadOnly()`.
- **Hook:** `BillSplitService.save`: `SplitRequest` gains `Boolean repeat`. A null leaves the rule alone. True calls `fromSplit` after saving. False calls `stopFor`, after the save commits (afterCommit), because of the lock.
- **Hook:** `BillSplitService.undo` leaves `split_repeat_bills` as it is, so the bill is not split again.
- **Hook:** `SplitDto` gains `Boolean repeats`: true when the bill is the source of an active rule or its split came from one.
- **IT** (`SplitRepeatIT`, against the real server):
  - Save with repeat; a later matching bill is split on the next GET.
  - A different amount re-divides (EQUAL).
  - AMOUNT that doesn't fit leaves the bill unsplit and lists it in `didntFit`.
  - An earlier bill is not split.
  - A hand split stays.
  - Undo is not re-split.
  - Stop keeps the existing splits, and a new bill after the stop is not split.
  - A bill imported before the stop is split by the stop.
  - Two concurrent GETs produce one split.
- [ ] RED, then GREEN, then commit.

### Task 4: Questions and Coming up (server)

- **REPEAT_CHECK** (only with `also` containing it): one row per `didntFit` bill.
  - Key: `"<billId>"`.
  - Text: the bill and the parts' total.
  - Choices: "Split it" (opens the split screen) and "Got it" (ack).
  - Added to the `also` handling on `/people/suggestions` and `/insights/look-at`.
- **`PeopleSuggestionsResult.expectedParts`:** `List<ExpectedPart(partId, billId, personKey, label, billLabel, left, billDate, late)>`. It lists open parts (left > 0, not let go) of splits with `repeat_id` whose rule is active, using the latest such split per rule and person. A month the repeat looked at (in `split_repeat_bills`) and the user split by hand counts as that rule's split too, so a month that didn't fit and was then split by hand shows, not the month before it. `late` is true when today is more than 14 days after billDate.
- **Tests:** a `PeopleSuggestionsTest` unit case for each, plus a controller IT for the `also` gating.
- [ ] RED, then GREEN, then regenerate OpenAPI types (frontend, mobile, admin-portal), then commit.

### Task 5: Web

- **SplitBillModal:** add a "Repeat every month" switch, shown when `repeats !== undefined`. It starts from `split.repeats`. Save sends `repeat`. Stopping says "Bills already split stay split."
- **WithPeopleCard / Coming up:** add lines like "Rahul's part of Rent · ₹1,200 · due 5 Dec", with late lines marked "late". The data comes from `expectedParts ?? []`.
- **PeopleQuestion:** handles `REPEAT_CHECK`. Add `REPEAT_CHECK` to the `also` list.
- **Tests:** in the matching `*.test.tsx`. Then run tsc and lint.

### Task 6: Phone

- **SplitBillSheet:** the switch, as on web.
- **ComingUpSection:** the parts lines, through `insightsFeed.expectedPartsDue`.
- **PeopleLookAtRow:** handles `REPEAT_CHECK`. Add it to the `also` list.
- **Tests:** RNTL tests. Then run tsc and lint.

### Task 7: Verify

- Backend `verify` (all tests). The web and phone suites. Lint and tsc on all three apps.
- Tap through on the local stack, in Chrome and the iPhone simulator. Metro runs without CI=1.
  - Split rent with repeat on.
  - Add a later rent row in the DB.
  - Check that the split appears and that Coming up shows the part.
  - Then check the didn't-fit question and stopping.
