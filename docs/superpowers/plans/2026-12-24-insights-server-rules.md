# Insights server rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** One endpoint that gives web and phone the whole new Insights page, three new findings, and "undo" and "check later", with no change to what installed apps receive.

**Architecture:** `InsightsPageService` reads once (`InsightsService.pipeline`), and hands plain rows to pure classes that hold the rules: `InsightsPageMath` (month, headline, steps, reasons, small payments, refunds, first month, questions) and `InsightFindings` (equal payments, bank charges, price change). `LookAtService` adds the findings only for an app that asks. Every sentence is written here, so the two apps cannot differ.

**Tech Stack:** Java 25, Spring Boot, PostgreSQL, Flyway, JUnit 5, Testcontainers.

**Spec:** `docs/superpowers/specs/2026-12-24-insights-redesign-design.md`, sections 5 to 13 and 15 part 1.

## Global Constraints

- `/insights`, `/insights/story`, `/insights/narration`, `/insights/look-at/why`, and `/insights/look-at` without the new `also` words answer exactly as today.
- No advice, no "charged twice", no "duplicate". No person's name in small payments or in anything sent to AI. New findings are not AI facts.
- `INSIGHT_EQUAL_PAYMENTS` and `INSIGHT_BANK_CHARGES` start off.
- Rows reach a figure only through `ReportRows` and `RefundNetting`. The month total equals Reports' spending total.
- Item keys never hold a transaction id. Keys travel in a request body, not in a URL, because they hold payee names.
- Tests use invented names and amounts only.
- Migration is `V388`: `V386` is newest on main and open PR #2962 holds `V387`.

## Decisions made while planning (each differs from, or fills a gap in, the design)

1. **"One large payment" reason.** The design compares the month's largest payment with the rise. Rent of 20,000 that rose by 1,000 would then read "One large payment made the difference". The rule becomes: the largest payment, less the usual largest payment of the comparison months, is at least 60% of the change.
2. **"Over half" and "most of"** need more than 50%. Exactly half is not over half.
3. **A fall** needs the other measure to be within 10% both ways, because its sentence says "about the same price".
4. **Equal payments** skips a pair the customer already confirmed as not a duplicate at import, and a payee we cannot identify (`UNKNOWN`), since that may be a person.
5. **GST** joins a bank charge only within 3 days of it and only up to 18% of it. Card instalment tax is then never counted as a fee.
6. **Small payments** names a payee only when it is known to be a business. Unknown payees go into "Other payments" with the rest.
7. **`UNFINISHED`** uses the first-month questions, because the others compare.
8. **Usage events:** the server accepts the new names now. Nothing sends them until the web page ships. That pull request must also update the Privacy page, which today lists only the import dates.

Decided while building:

9. **"One large payment"** is not said when the month and the usual month each hold one payment. That is a price change.
10. **The current month** is whole only on its last day.
11. **A month name** carries its year when it is 12 months or more from the page's month.
12. **`EMPTY`** also covers a month whose total is zero.
13. **Rows the People ledger makes** count in amounts, never as payments.
14. **A step** lists at most 50 payments, with the full count beside them.
15. **Card bills** seen only in the comparison months read "Card bills are not compared."
16. **A pair of equal payments that comes again on another day** (same payee, same amount) is a habit and is not shown. Measured on the seven private statements: without this, the only two hits were one standing pair of fund instalments, seen in two months.
17. **Price change** uses the repeat detection's rhythm test, not its amount test. That one drops a payee once its price moves about 20% from the average, which is the rise this finding is for. A payment in foreign currency is left out: its rupee amount moves with the exchange rate.
18. **A charge given back** is matched to a charge of the same kind and exact amount first, then to the latest one before it.
19. **The new list is asked for** with `also=PAGE_V2,EQUAL_PAYMENTS,BANK_CHARGE,PRICE_CHANGE` on `/insights/look-at`.
20. **A payee the statement does not name** is never offered as one. Older imports gave such rows a merchant called "UPI payment"; measured on the private statements, it came out as a shop in small payments. Lists keep the bank's own line, sentences leave the payee out.

## Review Focus

1. A month where refunds exceed a category's spending: steps still add up.
2. Card bill only in a comparison month: left out of both sides, and said so.
3. A category name used by two categories: two steps, not one merged.
4. Shared bill or friend-paid spending (rows with no account or merchant): counted, never named as a shop.
5. Someone with no spending, no accounts, or a requested month outside their history: `EMPTY`, never an error.

---

### Task 1: Saved rows, undo, new kinds, flags, usage events

**Files:** Create `V388__insights_page.sql`, `entity/InsightSavedRow.java`, `repository/InsightSavedRowRepository.java`. Modify `InsightAcknowledgementService`, `InsightAcknowledgementRepository`, `InsightAcknowledgementDto`, `InsightsController`, `FunnelEvent`, `PayeeKeyCarry`, `AccountPurgeSweepService`, `DataExportService`, `DataExportDto`. Tests: `InsightAcknowledgementsIT`, `AccountPurgeSweepServiceIT`, `DataExportServiceIT`, `DataExportServiceTest`, `CounterpartyBackfillSweepIT`.

**Produces:** `InsightAcknowledgementService.undo(UUID, InsightAcknowledgementDto)`, `.save(UUID, InsightSavedRowDto)`, `.unsave(UUID, InsightSavedRowDto)`, `.savedKeys(UUID) -> Set<String>` of `KIND|itemKey`.

- [ ] Tests first: undo twice is 200 and the row is gone; save twice stores one row; unsave twice is 200; one person cannot undo or see another's; the three new kinds are accepted, an unknown kind is 400; `NEW_RECURRING` can be saved but not marked done; saved rows are deleted with the account, are in the export, and follow a re-keyed person.
- [ ] Run, see them fail. Build. Run, see them pass. Commit.

### Task 2: Which months are whole

**Files:** Modify `StatementReachService`, `ReportService.trend`, `InsightsService.Pipeline`. Test: `StatementReachServiceTest`.

**Produces:** `StatementReachService.wholeMonths(UUID, Collection<UUID> accountIds, LocalDate through) -> WholeMonths` with `boolean isWhole(YearMonth)` and `Optional<StatementBehindDto> behind(YearMonth)`; `Pipeline` gains `accounts` and `all` (every row read, refunds included).

- [ ] Tests first: whole; ragged first month; ragged last month; gap; account behind; month after the newest payment is not whole; no history.
- [ ] `ReportService.trend` uses the same test, so there is one definition. Existing Reports tests stay green unchanged. Commit.

### Task 3: The page's rules

**Files:** Create `dto/InsightsPageDto.java`, `service/InsightsPageMath.java`. Test: `InsightsPageMathTest`.

**Produces:** `InsightsPageMath.page(Input) -> InsightsPageDto`. `Input` holds the month, today, whole and comparison months, spend rows, all rows, netting, categories, accounts, merchant names, given names, covered dates, gaps.

- [ ] Tests first, one per rule, each threshold at its limit and one step below: states with 0, 1, 2 and 3 comparison months; headline 10% and 1,000; steps at 500, five at most, adding up to the headline difference; new category; each of the four reasons, up and down, and none; shops add up to their step; card bill on either side; refund in a later month; small payments at 10 payments, 500 in total and 200 each, with no person's name; first-month headline order; covered dates; money back in full, in part, and from an earlier month; what stood out never repeats the headline; questions only with an answer.
- [ ] Commit.

### Task 4: The endpoint

**Files:** Create `service/InsightsPageService.java`. Modify `InsightsController`, `AdvancedReportService` (share its merchant name rule). Test: `InsightsPageIT`.

- [ ] Tests first: total equals `/reports` for the same month, with a refund, a card bill and a shared bill present; no accounts; bad month is 400; a month outside history is `EMPTY`; a stranger's rows never appear.
- [ ] `GET /api/v1/insights/page?month=`. Commit.

### Task 5: Findings

**Files:** Create `util/BankChargeWords.java`, `service/InsightFindings.java`. Modify `LookAtRowDto`, `LookAtService`, `AiInsightService.lookAt`, `AiInsightController`. Tests: `BankChargeWordsTest`, `InsightFindingsTest`, `LookAtServiceTest`, `InsightsFindingsIT`.

- [ ] Tests first: every "must hold" line of design section 8 broken one at a time; three equal payments; GST limits; a charge given back; price rise at 10 rupees and 5%; a price row hidden by the regular payment row for the same payee; order; saved rows last; done rows hidden; flags off give no row; the exact JSON of a request with no new words does not gain a field.
- [ ] Commit.

### Task 6: Prove it

- [ ] Break the main rules on purpose; tests must fail.
- [ ] Full unit suite and related database tests, at the same time.
- [ ] Regenerate `openapi.json` and the three client type files.
- [ ] Read every finding on the private statements that are available, and count sections and states. Describe, never quote.
- [ ] Read the whole diff against Review Focus. Push, open the pull request, stop.
