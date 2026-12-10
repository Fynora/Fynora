# People Part 15: what came in, after an upload — Implementation Plan

**Goal:** After a statement upload, Insights shows one card about money with people: shares the rules
linked by themselves, how many people payments from the upload wait for an answer, and every-month
shares or split parts that should have come inside the statement's dates but did not.

**Spec:** `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md` §7 Part 15.

**Decisions (Sid 2026-12-10, AskUserQuestion):**
- "Came in" = shares rules linked by themselves, plus a count of people payments from this upload
  waiting to be answered.
- "Still missing" = only every-month shares and split parts whose usual day falls inside the upload's
  statement dates.
- The card stays until "Got it", or until the next upload replaces it.

## Global constraints
- Server: Spring Boot, `com.finora.people`. Pure logic in a new `UploadNews` class (no Spring), the
  reading in `PeopleService.uploadNews(userId)`, endpoint `GET /people/upload-news`.
- Older apps never call the new endpoint, so nothing they read changes.
- Migration `V367__upload_news_ack.sql` adds `UPLOAD_NEWS` to `insight_acknowledgements_kind_check`
  (list copied from V356 plus the new kind). Check `origin/main` and open PRs for V367 before pushing.
- `InsightAcknowledgementDto` / `AiInsightDtos` kind patterns gain `UPLOAD_NEWS`.
- Family people never appear in "still missing" (Insights never asks about them).
- Commit scope `shared`; no AI trailer.

## What one upload is (my call)
The user's newest live (not deleted, not superseded) `StatementImport` by `importedAt`, plus every other
live import of the same file (same non-null `content_hash`). `uploadKey` = the newest import's id.
(Grouping by `importJobId` was dropped: `import_job_id` is unique, so it never joins two imports.) Dates = earliest `statementPeriodStart` to latest `statementPeriodEnd`; where
either is null, the earliest/latest `txnDate` of that import's rows.

## Response
`UploadNewsDto(String uploadKey, Instant uploadedAt, LocalDate from, LocalDate to,
List<LinkedLine> linked, int toAnswer, List<MissingLine> missing)`, or `null` (empty data) when there is
no upload, it was acknowledged (`UPLOAD_NEWS|<uploadKey>`), or all three lists/counts are empty.
- `LinkedLine(UUID billId, String billLabel, LocalDate billDate, int shares, BigDecimal amount)`: rule
  shares (`Share.fromRule`) whose credit's `statementImportId` is in the upload, grouped by bill.
  Bill label = category name, else merchant, else bank label (same as Part 12's `billLabel`).
- `toAnswer`: Insights people questions (`suggestions(userId, ASKED_FOR)` items) whose `txnId` is a row
  of the upload. Capped by Insights' own five-at-a-time limit: it counts what Insights shows.
- `MissingLine(String kind, String personKey, String label, String forLabel, LocalDate due, LocalDate billDate,
  BigDecimal amount)` (rules revised in the bug pass, 12-10):
  - `SHARE`: per bill of an active one-payee rule (its category and payee) dated inside `[from, to]`, on or
    after the first bill the rule ever shared, with no share from that sender on it. Due = bill day plus
    the usual gap (lower middle of the rule's share gaps); listed only when due <= `to`. Never listed when
    money from them came between 14 days before the bill and `to` that is not another bill's share, nor
    when no share of the rule landed in an account this upload covers (a card statement alone says
    nothing). A month with no bill owes nothing. Amount = the newest share's amount.
  - `PART`: open parts of repeated splits only (Sid's question: "unpaid parts of repeated splits"), due
    on the part's own due date, else the bill's day, inside `[from, to]`; skipped when money from that
    person came after the bill, and when the upload covers no savings or wallet account.
  - Family people skipped; ordered by `due`.
- The card belongs to the newest import ever made: if that one was deleted there is no card (the one
  before it was replaced when it came).

## Apps (web + phone)
`UploadNewsCard` at the top of Insights' money-with-people area, only when the endpoint returns data:
- Title "From your latest upload".
- One line per linked bill: "3 shares for Rent (Oct) linked" — `{n} share(s) for {billLabel} ({Mon}) linked`.
- `toAnswer > 0`: "2 payments with people to answer below." (1 → "1 payment … ").
- Missing: "{label}'s share for {forLabel} hasn't come yet." / "{label}'s part of {forLabel} hasn't come yet."
- "Got it" posts the acknowledgement and hides the card at once; a failure says
  "Couldn't hide it. Try again." and keeps it.
- A server without the endpoint (404) shows nothing.

## Tasks (TDD each)
1. `UploadNews` pure: grouping, month/day window incl. 31st in a 30-day month and period edges,
   joined sender, family skipped, empty → null. Unit test `UploadNewsTest`.
2. `PeopleService.uploadNews` + controller + V367 + DTO patterns; IT `UploadNewsIT` (latest upload only,
   job grouping, superseded skipped, ack hides, next upload replaces, other user's data unseen).
3. OpenAPI types regenerated (frontend, mobile, admin-portal).
4. Web card + tests; phone card + tests.
5. Full suites, tsc, lint; browser + simulator tap-through on a local stack.
