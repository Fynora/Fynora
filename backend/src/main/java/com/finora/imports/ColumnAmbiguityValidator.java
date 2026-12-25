package com.finora.imports;

import com.finora.dto.ImportDto;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Reports rows whose raw columns admitted more than one reading, so a guess is visible as a guess.
 *
 * <p><b>This is the only rule that looks at the document rather than the result.</b> The other
 * three compare numbers that have already been decided: by the time a balance chain or a total can
 * object, an ambiguous cell has long since been resolved one way, and the parser's choice has
 * become the thing being verified. That is precisely the failure this exists for. A real statement
 * produced a cell reading {@code "0.00 25,000.00"} in its deposits column with nothing in
 * withdrawals; every downstream number was then internally consistent with the wrong answer.
 *
 * <p><b>It reports ambiguity, not error.</b> A guess flagged here may well be right — most are.
 * The claim is only that the document did not say, and that a person reviewing the import should
 * look at this row rather than assume it was determined. So the outcome is a warning even when
 * many rows are affected: escalating on volume would imply a confidence about which reading is
 * correct that this rule, by construction, does not have.
 *
 * <p><b>Deliberately does not re-run the parser's direction cascade.</b> {@link
 * TransactionNormalizer} decides direction from a Type column, then a credit column, then a
 * trailing Dr/Cr marker, then a leading plus, and finally defaults to an expense when nothing said
 * otherwise. A copy of that cascade here would drift, and then report ambiguity on rows the parser
 * read confidently, or stay silent on rows it did not. So what this checks is decidable from the
 * columns: a cell that holds two amounts, two direction columns that both claim the money, and one
 * case of that last default, {@link #DIRECTION_NOT_STATED}, for which the cascade itself is asked
 * ({@link TransactionNormalizer#statedDirection}).
 */
@Component
public class ColumnAmbiguityValidator {

    /** Stable machine identifier — clients group and explain by it, so it must not track wording. */
    public static final String RULE = "COLUMN_AMBIGUITY";

    /** A number as a statement prints one, with or without grouping and decimals. */
    private static final Pattern AMOUNT = Pattern.compile("\\d[\\d,]*(?:\\.\\d+)?");

    private static final List<String> CREDIT_HINTS =
            List.of("deposit", "deposits", "credit", "credits", "deposit amount", "credit amount",
                    "cr amount", "deposit amt", "credit amt");
    private static final List<String> DEBIT_HINTS =
            List.of("withdrawal", "withdrawals", "debit", "debits", "withdrawal amount", "debit amount",
                    "dr amount", "withdrawal amt", "debit amt");

    /** A date that reads as two different days, day-first or month-first, in a file whose other
     *  dates did not say which -- see {@link #check(List, List, int[], CsvDateOrder.Decision)}. */
    public static final String DATE_ORDER_NOT_SETTLED = "DATE_ORDER_NOT_SETTLED";

    /** An amount printed without a sign in a column that signs its money out, or without its marker in a
     *  table that has a Dr/Cr column -- see {@link #rowsWithNoStatedDirection}. */
    public static final String DIRECTION_NOT_STATED = "DIRECTION_NOT_STATED";

    /** A payment in a table that says nothing about direction, which no printed balance proves went out
     *  -- see {@link #unprovenWhereNothingStatesDirection}. The printed totals can still settle it:
     *  {@link #settledByPrintedTotals}. */
    public static final String DIRECTION_NOT_PROVEN = "DIRECTION_NOT_PROVEN";

    /** The oldest payment, where the statement prints an opening balance it does not follow from. */
    public static final String OPENING_BALANCE_DISAGREES = "OPENING_BALANCE_DISAGREES";

    /** A located row that did not become one of the rows the client is shown. */
    public static final int NOT_SHOWN = -1;

    /** Detail key naming the list each {@code rowIndex} counts along; {@link #ROWS_SHOWN} is the
     *  only value. Absent from a finding stored before the numbers meant the rows shown, and from
     *  one whose caller passed no display mapping, whose numbers count the located rows. */
    public static final String ROW_INDEX_BASIS = "rowIndexBasis";
    public static final String ROWS_SHOWN = "ROWS_SHOWN";

    /**
     * One row that could be read more than one way, and how.
     *
     * @param rowIndex the row's zero-based place among the rows the client is shown, which is the
     *                 number a person counts to; null when the row is not among them
     */
    private record Ambiguity(Integer rowIndex, String kind, String column, String value) {
        Map<String, Object> toDetails() {
            Map<String, Object> m = new LinkedHashMap<>();
            // Left out rather than sent as a stand-in. The client prints this number as "Row N"
            // beside a table of rows, so any number here names one of them, and a row that is not
            // in the table must not be given another row's.
            if (rowIndex != null) m.put("rowIndex", rowIndex);
            m.put("kind", kind);
            m.put("column", column);
            m.put("value", value);
            return m;
        }
    }

    public ImportDto.VerificationFinding check(List<Map<String, String>> rawRows) {
        return check(rawRows, List.of());
    }

    /**
     * @param unparseableRows rows that failed normalisation. Nothing was read from one, so no
     *                        reading was chosen and there is no guess to report: a real scanned
     *                        HSBC statement's footer ("... Balance Carried Forward") carries an
     *                        OCR'd date and several numbers in its withdrawals cell, was set aside
     *                        unread, and still raised this warning on a statement whose every
     *                        transaction was correct.
     */
    public ImportDto.VerificationFinding check(List<Map<String, String>> rawRows,
                                               List<ImportDto.UnparseableRow> unparseableRows) {
        return check(rawRows, unparseableRows, null);
    }

    /**
     * Names each ambiguous row by where the client shows it.
     *
     * <p>This rule reads the located rows, and the client shows the staged ones, which are a
     * different list twice over. Not every located row stages: a statement's own opening-balance
     * line and a row whose amount could not be read are both located and neither is shown, so every
     * row printed after one sits one place earlier on screen than it did in the document. And the
     * staged rows are shown sorted by date, so a newest-first statement or a back-dated entry moves
     * them again. The index used to be the position among the located rows, which is the displayed
     * position only when every located row staged and the dates were already in order. Measured
     * through the real PDF path before the fix, 6 of 10 synthetic statements named a row other than
     * the ambiguous one.
     *
     * @param displayedPositionOf for each row in {@code rawRows}, its zero-based position in the
     *                            list the client is given, or {@link #NOT_SHOWN} for a row that did
     *                            not stage; null when the client is shown exactly these rows in
     *                            this order
     * @throws IllegalArgumentException if it does not describe exactly these rows, or sends two of
     *                                  them to one position -- a number that might point anywhere
     *                                  is the defect this exists to remove, so it is refused rather
     *                                  than guessed at
     */
    public ImportDto.VerificationFinding check(List<Map<String, String>> rawRows,
                                               List<ImportDto.UnparseableRow> unparseableRows,
                                               int[] displayedPositionOf) {
        return check(rawRows, unparseableRows, displayedPositionOf, null);
    }

    /**
     * Also reports a CSV's dates when the file did not settle their order.
     *
     * <p>{@link CsvDateOrder} reads such a file day-first, because no real statement measured puts
     * the month first. That is still a reading the document did not confirm, and on a row like
     * {@code 07/01/2026} the two readings are six months apart: a month-first file read that way
     * staged with every date wrong and every check passing. So each row whose date the other order
     * would read differently is reported here as {@link #DATE_ORDER_NOT_SETTLED}, and like every
     * other ambiguity this rule finds, it holds the file for review (Sid's decision, 2026-10-24).
     * A row such as {@code 05/05/2026}, which reads the same either way, is not reported.
     *
     * @param dateOrder the file's date-order decision, or null (PDF, or a caller with none)
     */
    public ImportDto.VerificationFinding check(List<Map<String, String>> rawRows,
                                               List<ImportDto.UnparseableRow> unparseableRows,
                                               int[] displayedPositionOf,
                                               CsvDateOrder.Decision dateOrder) {
        return check(rawRows, unparseableRows, displayedPositionOf, dateOrder, null);
    }

    /**
     * @param tableColumns the headings the table printed, when the caller knows them. A PDF row holds
     *                     only the cells that had text, so a Dr/Cr column none of whose markers were
     *                     read is on no row at all. Null leaves the rows' own keys to say.
     */
    public ImportDto.VerificationFinding check(List<Map<String, String>> rawRows,
                                               List<ImportDto.UnparseableRow> unparseableRows,
                                               int[] displayedPositionOf,
                                               CsvDateOrder.Decision dateOrder,
                                               Collection<String> tableColumns) {
        return check(rawRows, unparseableRows, displayedPositionOf, dateOrder, tableColumns, null);
    }

    /**
     * @param printedOpeningBalance the opening balance as the statement prints it, or null. Never one
     *                              worked out from the rows, which would agree with any reading of
     *                              them. Read only for a table that says nothing about direction.
     */
    public ImportDto.VerificationFinding check(List<Map<String, String>> rawRows,
                                               List<ImportDto.UnparseableRow> unparseableRows,
                                               int[] displayedPositionOf,
                                               CsvDateOrder.Decision dateOrder,
                                               Collection<String> tableColumns,
                                               BigDecimal printedOpeningBalance) {
        requireOnePositionPerRow(rawRows, displayedPositionOf);
        Map<String, Object> details = new LinkedHashMap<>();
        // By value: two rows with identical cells always normalise the same way, so if one was set
        // aside, so was the other.
        List<Map<String, String>> setAside = new ArrayList<>();
        if (unparseableRows != null) {
            for (ImportDto.UnparseableRow u : unparseableRows) {
                if (u != null && u.raw() != null) setAside.add(u.raw());
            }
        }

        if (rawRows == null || rawRows.isEmpty()) {
            // A caller that said where rows are shown did hand its rows over -- there were simply
            // none -- so the "not available" reason would be untrue for it.
            details.put("reason", rawRows != null && displayedPositionOf != null
                    ? "The statement had no rows to check for ambiguity."
                    : "The rows were not available in their original column form, so "
                    + "there was nothing to check for ambiguity.");
            return new ImportDto.VerificationFinding(RULE, "NOT_APPLICABLE", details);
        }

        Map<Integer, Unsettled> unsettledDirection = rowsWithNoStatedDirection(rawRows, tableColumns,
                dateOrder == null ? null : dateOrder.order(), printedOpeningBalance);
        List<Ambiguity> found = new ArrayList<>();
        for (int i = 0; i < rawRows.size(); i++) {
            Map<String, String> row = rawRows.get(i);
            if (row == null) continue;
            // Only rows that are actually transactions. The located rows include everything after
            // the header, boilerplate included, and a statement's trailing summary block routinely
            // lands in a direction column as something like "Credit Amount 538.00 25,000.00 Credit
            // Count 3 1" -- several amounts in one cell, and not remotely ambiguous, because it was
            // never a transaction. Found by running this against a real statement that parses
            // perfectly and watching it report a warning anyway. Mirrors TransactionNormalizer's
            // own gate: no date, no transaction.
            if (!looksLikeATransaction(row, dateOrder == null ? null : dateOrder.order())) continue;
            // Only rows something was read from: see the unparseableRows parameter above.
            if (setAside.contains(row)) continue;

            Integer shownAt = displayedPositionOf == null ? Integer.valueOf(i)
                    : displayedPositionOf[i] == NOT_SHOWN ? null : Integer.valueOf(displayedPositionOf[i]);

            if (dateOrder != null) {
                String dateCell = TransactionNormalizer.dateCellOf(row);
                if (dateOrder.leavesUnsettled(dateCell)) {
                    found.add(new Ambiguity(shownAt, DATE_ORDER_NOT_SETTLED, dateColumnOf(row), dateCell.trim()));
                }
            }
            Unsettled unsettled = unsettledDirection.get(i);
            if (unsettled != null) {
                found.add(new Ambiguity(shownAt, unsettled.kind(), unsettled.column(),
                        row.get(unsettled.column()).trim()));
            }
            String creditColumn = null, debitColumn = null;
            BigDecimal credit = null, debit = null;

            for (Map.Entry<String, String> e : row.entrySet()) {
                if (e.getKey() == null || e.getValue() == null) continue;
                String column = CsvParser.normalizeHeaderCell(e.getKey()).toLowerCase(Locale.ROOT);
                String value = e.getValue().trim();
                boolean isCredit = CREDIT_HINTS.contains(column);
                boolean isDebit = DEBIT_HINTS.contains(column);
                if (!isCredit && !isDebit) continue;

                // Two amounts in one cell. Whichever the parser picked, the other had an equal
                // claim -- this is the shape that made a 25,000 deposit read as an expense.
                if (countAmounts(value) > 1) {
                    found.add(new Ambiguity(shownAt, "MULTIPLE_AMOUNTS_IN_ONE_COLUMN", e.getKey(), value));
                    continue;
                }

                BigDecimal parsed = CsvParser.parseNumeric(value);
                if (parsed == null || parsed.signum() == 0) continue;
                if (isCredit) { creditColumn = e.getKey(); credit = parsed; }
                else { debitColumn = e.getKey(); debit = parsed; }
            }

            // Both sides claiming money on one row. A separate-columns layout prints a zero in the
            // side that did not move, so two non-zero values are a contradiction rather than a
            // layout quirk -- and the row can be read as either a credit or a debit.
            if (credit != null && debit != null) {
                found.add(new Ambiguity(shownAt, "BOTH_DIRECTIONS_HAVE_A_VALUE",
                        creditColumn + " / " + debitColumn, credit + " / " + debit));
            }
        }
        // Down the page, in the order the rows are shown: the list is read beside the review table,
        // and after a date sort the document's own order need not run in either direction along it.
        // Rows that are not shown go last. The sort is stable, so two findings on one row keep the
        // order their columns were read in.
        found.sort(Comparator.comparing(Ambiguity::rowIndex, Comparator.nullsLast(Comparator.naturalOrder())));

        details.put("rowsChecked", rawRows.size());
        // Claimed only when the caller said where each row is shown -- see finding().
        return finding(details, found.stream().map(Ambiguity::toDetails).toList(), displayedPositionOf != null);
    }

    /**
     * {@code finding} without the payments a statement's own printed totals prove went out.
     *
     * <p>Only {@link #DIRECTION_NOT_PROVEN} is settled this way. Every amount in such a table is read
     * as money out, so one receipt among them would leave the parsed debits above the printed ones and
     * the parsed credits below: totals that agree leave no room for it. An opening balance the reading
     * contradicts is not answered by totals that agree with it, so that one stays.
     *
     * <p>A step of its own because a PDF's printed totals are given to a section only once every
     * section has been read -- see {@link ImportVerifier#reviseSummaryTotals}.
     */
    static ImportDto.VerificationFinding settledByPrintedTotals(ImportDto.VerificationFinding finding,
                                                                ImportDto.VerificationFinding summaryTotals) {
        if (!RULE.equals(finding.rule()) || !"VERIFIED".equals(summaryTotals.outcome())
                || finding.details() == null
                || !(finding.details().get("ambiguities") instanceof List<?> found)) return finding;
        List<Map<String, Object>> left = new ArrayList<>();
        for (Object entry : found) {
            if (!(entry instanceof Map<?, ?> a) || DIRECTION_NOT_PROVEN.equals(a.get("kind"))) continue;
            Map<String, Object> copy = new LinkedHashMap<>();
            a.forEach((key, value) -> copy.put(String.valueOf(key), value));
            left.add(copy);
        }
        if (left.size() == found.size()) return finding;
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("rowsChecked", finding.details().get("rowsChecked"));
        return finding(details, left, finding.details().containsKey(ROW_INDEX_BASIS));
    }

    /**
     * {@code finding} with the oldest payment added, when the opening balance a file prints does not lead
     * to it -- see {@link CsvOpeningBalance}. Unchanged when that payment is already in it for this.
     *
     * @param rowIndex the payment's place among the rows shown
     */
    static ImportDto.VerificationFinding withOpeningBalanceDisagreeing(ImportDto.VerificationFinding finding,
                                                                       int rowIndex, String balance) {
        List<Map<String, Object>> found = new ArrayList<>();
        found.add(new Ambiguity(rowIndex, OPENING_BALANCE_DISAGREES, "Balance", balance).toDetails());
        Object before = finding.details() == null ? null : finding.details().get("ambiguities");
        for (Object entry : before instanceof List<?> list ? list : List.of()) {
            if (!(entry instanceof Map<?, ?> a)) continue;
            if (OPENING_BALANCE_DISAGREES.equals(a.get("kind"))) return finding;
            Map<String, Object> copy = new LinkedHashMap<>();
            a.forEach((key, value) -> copy.put(String.valueOf(key), value));
            found.add(copy);
        }
        found.sort(Comparator.comparing(m -> (Integer) m.get("rowIndex"), Comparator.nullsLast(Comparator.naturalOrder())));
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("rowsChecked", finding.details() == null ? null : finding.details().get("rowsChecked"));
        return finding(details, found, true);
    }

    /** The finding for these ambiguous rows, or for none. */
    private static ImportDto.VerificationFinding finding(Map<String, Object> details,
                                                         List<Map<String, Object>> found, boolean numbersRowsShown) {
        details.put("ambiguousRows", found.size());

        if (found.isEmpty()) {
            return new ImportDto.VerificationFinding(RULE, "VERIFIED", details);
        }

        details.put("ambiguities", found);
        // Says which list the numbers count along. A review session keeps its report for days, and
        // one stored before this marker existed numbers along the located rows -- see
        // renumberStored, which tells the two apart by this key alone. Only claimed when the caller
        // said where each row is shown: without that the numbers are places among the located
        // rows, which is exactly what renumberStored converts, so leaving the marker off keeps a
        // report from a caller that passed no mapping correct once it is stored and read back.
        if (numbersRowsShown) details.put(ROW_INDEX_BASIS, ROWS_SHOWN);
        details.put("explanation", found.size() == 1
                ? "One row could be read more than one way. The import used its best reading, but the "
                  + "statement did not settle it — worth checking that row."
                : found.size() + " rows could be read more than one way. The import used its best "
                  + "reading of each, but the statement did not settle them — worth checking them.");
        return new ImportDto.VerificationFinding(RULE, "WARNING", details);
    }

    /**
     * Brings a finding stored by an earlier build onto the numbering the client now prints.
     *
     * <p>A review session stores its verification report when the statement is staged and serves it
     * again when the customer comes back to the review, for up to two days and longer while the
     * import is held. A report stored before {@link #ROW_INDEX_BASIS} existed numbers each ambiguous
     * row by its place among the located rows, and printing that number now would name another row
     * in exactly the cases the fix was for.
     *
     * <p>That old number converts exactly. The PDF generator stamps every staged row with {@code
     * rowPosition}, its 1-based place among the same located rows, so the row an old {@code
     * rowIndex} meant is the shown row whose {@code rowPosition} is one more. A number with no such
     * row -- the row did not stage, or the stored rows carry no positions -- is left out rather
     * than guessed, the same as a fresh finding does for a row that is not shown. Anything that is
     * not an old ambiguity list is returned as it came.
     *
     * @param shown the session's stored rows, in the order the client shows them
     */
    public static ImportDto.VerificationFinding renumberStored(ImportDto.VerificationFinding finding,
                                                               List<ImportDto.StagedRow> shown) {
        if (finding == null || !RULE.equals(finding.rule()) || finding.details() == null) return finding;
        if (finding.details().containsKey(ROW_INDEX_BASIS)) return finding;
        if (!(finding.details().get("ambiguities") instanceof List<?> stored)) return finding;

        Map<Integer, Integer> shownAtByPosition = new java.util.HashMap<>();
        for (int k = 0; shown != null && k < shown.size(); k++) {
            Integer rowPosition = shown.get(k) == null ? null : shown.get(k).rowPosition();
            if (rowPosition != null) shownAtByPosition.putIfAbsent(rowPosition, k);
        }

        List<Map<String, Object>> renumbered = new ArrayList<>();
        for (Object entry : stored) {
            if (!(entry instanceof Map<?, ?> old)) continue;
            Map<String, Object> copy = new LinkedHashMap<>();
            old.forEach((key, value) -> copy.put(String.valueOf(key), value));
            Integer shownAt = copy.remove("rowIndex") instanceof Number located
                    ? shownAtByPosition.get(located.intValue() + 1) : null;
            if (shownAt != null) copy.put("rowIndex", shownAt);
            renumbered.add(copy);
        }
        renumbered.sort(Comparator.comparing(m -> (Integer) m.get("rowIndex"),
                Comparator.nullsLast(Comparator.naturalOrder())));

        Map<String, Object> details = new LinkedHashMap<>();
        finding.details().forEach((key, value) -> details.put(key, "ambiguities".equals(key) ? renumbered : value));
        details.put(ROW_INDEX_BASIS, ROWS_SHOWN);
        return new ImportDto.VerificationFinding(finding.rule(), finding.outcome(), details);
    }

    /**
     * Refuses a mapping that is not one position per located row, or that shows two rows in one
     * place. Checked before anything is numbered by it, and whether or not anything is ambiguous:
     * a wrong mapping that only surfaced on the statement with a finding would be found by a
     * customer.
     */
    private static void requireOnePositionPerRow(List<Map<String, String>> rawRows, int[] displayedPositionOf) {
        if (displayedPositionOf == null) return;
        int located = rawRows == null ? 0 : rawRows.size();
        if (displayedPositionOf.length != located) {
            throw new IllegalArgumentException("displayedPositionOf names " + displayedPositionOf.length
                    + " row(s) but " + located + " were located");
        }
        boolean[] taken = new boolean[located];
        for (int position : displayedPositionOf) {
            if (position == NOT_SHOWN) continue;
            // No more rows can be shown than were located, so a position at or past that count is
            // not one of them.
            if (position < 0 || position >= located || taken[position]) {
                throw new IllegalArgumentException("displayedPositionOf is not a placement of the located "
                        + "rows: position " + position + " is out of range or used twice");
            }
            taken[position] = true;
        }
    }

    /**
     * The rows whose direction neither their own cells nor the running balance settles, in a table
     * with one Amount column.
     *
     * <p>An Amount column with a minus prints money out as "-800.00" and money in as a plain "390.00",
     * or, on a card, the other way round. A plain amount is read as money out, and the balance check
     * contradicts a wrong one on every row but the oldest, which has no earlier balance to compare with. Measured
     * on synthetic statements (2026-12-25): a receipt on the oldest row was read as a payment, every
     * check passed, and the statement imported. So a plain amount counts as settled only when the
     * balance fell by exactly that amount. {@code SignedAmountColumn} marks the credits it proves
     * with a "+", which states their direction, so they are not reported. It marks none in a CSV, in
     * a statement whose product is not known, or in one with too few rows (its MIN_PAIRS).
     *
     * <p>A Dr/Cr column is the same case from the other side: the table states each direction, so a row
     * whose marker was not read is a direction that was lost, not one to assume. Measured on synthetic
     * whole-rupee statements (2026-12-25): every marker was read into the narration, and an oldest
     * receipt was imported as a payment with every check passing.
     *
     * <p>A table with no minus and no Dr/Cr column says nothing about direction at all, so there the
     * statement's other figures are asked too -- see {@link #unprovenWhereNothingStatesDirection}. One
     * that marks only its credits ("500.00 Cr", "+500.00") does say: its plain amounts are the debits.
     * With no balance column nothing here can settle a row either way; that is left to the other checks.
     */
    private static Map<Integer, Unsettled> rowsWithNoStatedDirection(List<Map<String, String>> rows,
                                                                  Collection<String> tableColumns,
                                                                  CsvDateOrder.Order dateOrder,
                                                                  BigDecimal printedOpeningBalance) {
        java.util.Set<String> headings = new java.util.LinkedHashSet<>();
        if (tableColumns != null) headings.addAll(tableColumns);
        for (Map<String, String> row : rows) if (row != null) headings.addAll(row.keySet());
        headings.remove(null);
        String amountColumn = null;
        for (String heading : headings) {
            String name = CsvParser.normalizeHeaderCell(heading).toLowerCase(Locale.ROOT);
            if (CREDIT_HINTS.contains(name) || DEBIT_HINTS.contains(name)) return Map.of();
            if (name.equals("amount")) amountColumn = heading;
        }
        String balanceColumn = BalanceColumns.columnIn(headings);
        if (amountColumn == null || balanceColumn == null) return Map.of();

        // The balance before each row's transaction is on the row above it, or the row below when
        // the statement prints newest first. Whichever the payments account for more often says which.
        List<Integer> withBalance = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            Map<String, String> row = rows.get(i);
            if (row != null && CsvParser.parseNumeric(row.get(balanceColumn)) != null) withBalance.add(i);
        }
        Map<Integer, Integer> above = new java.util.HashMap<>(), below = new java.util.HashMap<>();
        for (int k = 1; k < withBalance.size(); k++) {
            above.put(withBalance.get(k), withBalance.get(k - 1));
            below.put(withBalance.get(k - 1), withBalance.get(k));
        }
        List<Integer> unsigned = new ArrayList<>();
        boolean statesDirections = headings.stream().anyMatch(heading -> isDirectionColumn(heading, rows));
        boolean marksCredits = false;
        int provenByAbove = 0, provenByBelow = 0;
        for (int i = 0; i < rows.size(); i++) {
            Map<String, String> row = rows.get(i);
            BigDecimal amount = row == null ? null : CsvParser.parseNumeric(row.get(amountColumn));
            if (amount == null || amount.signum() == 0) continue;
            if (balanceFellBy(amount.abs(), rows, above.get(i), i, balanceColumn)) provenByAbove++;
            if (balanceFellBy(amount.abs(), rows, below.get(i), i, balanceColumn)) provenByBelow++;
            Boolean stated = TransactionNormalizer.statedDirection(row, row.get(amountColumn), null);
            if (stated != null) {
                // The balance has to have risen by it: a page total or an opening balance can print "Cr"
                // in a table whose payments carry no marker at all.
                marksCredits |= stated && (balanceFellBy(amount.abs().negate(), rows, above.get(i), i, balanceColumn)
                        || balanceFellBy(amount.abs().negate(), rows, below.get(i), i, balanceColumn));
                continue;
            }
            if (amount.signum() > 0) unsigned.add(i);
            else statesDirections = true;
        }
        if (!statesDirections) {
            if (marksCredits || unsigned.isEmpty()) return Map.of();
            Map<Integer, Unsettled> unproven = unprovenWhereNothingStatesDirection(rows, amountColumn,
                    balanceColumn, provenByBelow > provenByAbove, dateOrder, printedOpeningBalance);
            unproven.keySet().retainAll(new java.util.HashSet<>(unsigned));
            return unproven;
        }

        Map<Integer, Integer> before = provenByBelow > provenByAbove ? below : above;
        Map<Integer, Unsettled> unsettled = new LinkedHashMap<>();
        for (int i : unsigned) {
            BigDecimal amount = CsvParser.parseNumeric(rows.get(i).get(amountColumn));
            if (!balanceFellBy(amount, rows, before.get(i), i, balanceColumn)) {
                unsettled.put(i, new Unsettled(amountColumn, DIRECTION_NOT_STATED));
            }
        }
        return unsettled;
    }

    /**
     * The payments nothing on the statement proves went out, in a table that says nothing about
     * direction: one Amount column, no minus, no Dr/Cr marker.
     *
     * <p>Every amount there is read as money out. The running balance contradicts a wrong one on every
     * row but the oldest, so an oldest receipt was imported as a payment with every check passing.
     * Measured on synthetic statements (2026-12-25): 738 of 1,000 PDFs whose oldest payment was a
     * receipt. Sid's decision that day: such a statement is held unless something it prints proves the
     * reading: the balance before the payment, printed in the table; for the oldest, the opening
     * balance printed anywhere else; or, applied afterwards, {@link #settledByPrintedTotals the printed
     * totals}. 248 of those 738 printed an opening balance that contradicted the reading.
     *
     * <p>Payments are proven together up to the next printed balance, because a statement can print one
     * balance for several payments. If they add up to exactly the fall in the balance, all of them went
     * out: any receipt among them would have made the fall smaller.
     */
    private static Map<Integer, Unsettled> unprovenWhereNothingStatesDirection(
            List<Map<String, String>> rows, String amountColumn, String balanceColumn, boolean newestFirst,
            CsvDateOrder.Order dateOrder, BigDecimal printedOpeningBalance) {
        Map<Integer, Unsettled> unproven = new LinkedHashMap<>();
        List<Integer> together = new ArrayList<>();
        // Every balance printed since the payment before, that payment's own included: a page break can
        // repeat one, and newest first a closing balance line comes before the oldest payment here.
        List<BigDecimal> before = new ArrayList<>();
        if (printedOpeningBalance != null) before.add(printedOpeningBalance);
        boolean oldest = true;
        BigDecimal out = BigDecimal.ZERO;
        for (int k = 0; k < rows.size(); k++) {
            int i = newestFirst ? rows.size() - 1 - k : k;
            Map<String, String> row = rows.get(i);
            if (row == null) continue;
            BigDecimal amount = CsvParser.parseNumeric(row.get(amountColumn));
            // A line with no date is not a payment: a page total would be added to the next page's first.
            if (amount != null && amount.signum() != 0 && looksLikeATransaction(row, dateOrder)) {
                together.add(i);
                boolean in = Boolean.TRUE.equals(TransactionNormalizer.statedDirection(row, row.get(amountColumn), null));
                out = in ? out.subtract(amount.abs()) : out.add(amount.abs());
            }
            BigDecimal balance = CsvParser.parseNumeric(row.get(balanceColumn));
            if (balance == null) continue;
            if (!together.isEmpty()) {
                BigDecimal from = balance.add(out);
                if (before.stream().noneMatch(printed -> printed.compareTo(from) == 0)) {
                    String kind = oldest && printedOpeningBalance != null ? OPENING_BALANCE_DISAGREES : DIRECTION_NOT_PROVEN;
                    for (int payment : together) unproven.put(payment, new Unsettled(amountColumn, kind));
                }
                oldest = false;
                before.clear();
                together.clear();
                out = BigDecimal.ZERO;
            }
            before.add(balance);
        }
        for (int payment : together) unproven.put(payment, new Unsettled(amountColumn, DIRECTION_NOT_PROVEN));
        return unproven;
    }

    /** A row whose direction is not settled: the column its amount is in, and which of the kinds it is. */
    private record Unsettled(String column, String kind) {}

    /**
     * True for a column that states each row's direction: one headed Dr/Cr, or a "Type" column. "Type"
     * can also head the kind of payment ("UPI", "NEFT"), which states no direction, so it counts only
     * when every value under it is a marker. None at all still counts: those are markers not read.
     */
    private static boolean isDirectionColumn(String heading, List<Map<String, String>> rows) {
        if (!TransactionNormalizer.isDirectionHeading(heading)) return false;
        String printed = heading.toLowerCase(Locale.ROOT);
        if (printed.contains("dr") && printed.contains("cr")) return true;
        for (Map<String, String> row : rows) {
            String value = row == null ? null : row.get(heading);
            if (value != null && !value.isBlank()
                    && TransactionNormalizer.statedDirection(Map.of(heading, value), null, null) == null) return false;
        }
        return true;
    }

    private static boolean balanceFellBy(BigDecimal amount, List<Map<String, String>> rows, Integer from, int to,
                                         String balanceColumn) {
        if (from == null) return false;
        BigDecimal start = CsvParser.parseNumeric(rows.get(from).get(balanceColumn));
        BigDecimal end = CsvParser.parseNumeric(rows.get(to).get(balanceColumn));
        return start != null && end != null && start.subtract(amount).compareTo(end) == 0;
    }

    /** Checked by value rather than by column name: a summary block's text lands in whichever
     *  column its x position happens to fall under, so trusting the column heading here would be
     *  trusting the very bucketing that is under suspicion. */
    private static boolean looksLikeATransaction(Map<String, String> row, CsvDateOrder.Order order) {
        // A CSV's dates are read in its own order, so a shape only that reading accepts (an
        // unpadded "1/7/2026") is still a date here.
        return row.values().stream()
                .anyMatch(v -> v != null && CsvParser.parseDate(v.trim(), order) != null);
    }

    /** The header the date cell sits under, as the file printed it. */
    private static String dateColumnOf(Map<String, String> row) {
        String column = TransactionNormalizer.dateColumnOf(row);
        return column != null ? column : "Date";
    }

    private static int countAmounts(String value) {
        Matcher m = AMOUNT.matcher(value);
        int n = 0;
        while (m.find()) n++;
        return n;
    }
}
