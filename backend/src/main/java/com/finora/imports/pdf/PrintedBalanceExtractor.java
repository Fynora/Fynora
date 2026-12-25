package com.finora.imports.pdf;

import com.finora.imports.BalanceColumns;
import com.finora.imports.CsvParser;
import com.finora.imports.DocumentContext;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * PRINTED_OPENING_CLOSING_BALANCE. The opening and closing balance a statement prints as its own
 * summary, read the two ways real statements print them: as a GRID (a label row -- "Opening
 * Balance  Total Credits  Total Debits  Closing Balance" -- with the values on a row below, a real
 * Bandhan Bank statement, whose values carry an "INR" prefix) and INLINE (the label and its amount
 * on one row, a real Canara Bank statement, whose two summary lines otherwise surfaced as
 * unparseable rows). Modelled on {@link CreditLimitGridExtractor}.
 *
 * <p>Deliberately not applied to a credit-card section by the caller: a card summary's "OPENING
 * BALANCE" (a real HSBC card) is the previous statement's balance, a different concept from a
 * ledger's opening balance, and cards have no running balance to anchor. Until now a PDF section's
 * opening and closing balances came only from the balance chain; the printed values are the
 * statement's own declaration and the fallback when the chain yields none (audit F-09).
 */
public final class PrintedBalanceExtractor {
    private PrintedBalanceExtractor() {}

    public record PrintedBalances(BigDecimal opening, BigDecimal closing, List<BalanceLine> lines) {
        public static final PrintedBalances NONE = new PrintedBalances(null, null);

        PrintedBalances(BigDecimal opening, BigDecimal closing) {
            this(opening, closing, List.of());
        }

        public boolean isEmpty() { return opening == null && closing == null; }

        /**
         * These balances once it is known where the payments are printed. A "brought forward" with
         * payments listed before it, or a "carried forward" with payments listed after it, restates
         * a page's running balance and is neither the opening nor the closing one.
         *
         * @param payments    the last printed line of each payment, readable or not
         * @param newestFirst whether the statement lists its newest payment first
         */
        PrintedBalances around(List<RowLines.Line> payments, boolean newestFirst) {
            if (lines.isEmpty() || payments.isEmpty()) return this;
            return pick(lines.stream().filter(line -> {
                if (!line.carryOver()) return true;
                boolean noneAbove = payments.stream().noneMatch(p -> p.compareTo(line.at()) < 0);
                boolean noneBelow = payments.stream().noneMatch(p -> p.compareTo(line.at()) > 0);
                return line.opening() ? noneAbove || (newestFirst && noneBelow)
                        : noneBelow || (newestFirst && noneAbove);
            }).toList());
        }
    }

    /** One balance line a statement prints, and where. {@code carryOver}: worded as a balance brought
     *  or carried forward, which a page break prints too. */
    record BalanceLine(boolean opening, boolean carryOver, BigDecimal value, RowLines.Line at) {}

    private static final Pattern OPENING_LABEL = Pattern.compile(
            "(?i)^(?:opening\\s+balance|balance\\s+brought\\s+forward|balance\\s+b/f|opening\\s+bal\\.?)$");
    private static final Pattern CLOSING_LABEL = Pattern.compile(
            "(?i)^(?:closing\\s+balance|balance\\s+carried\\s+forward|balance\\s+c/f|closing\\s+bal\\.?)$");
    /** The closing labels that name the statement's own end, as opposed to a page's carry-over. */
    private static final Pattern EXPLICIT_CLOSING_LABEL = Pattern.compile("(?i)^(?:closing\\s+balance|closing\\s+bal\\.?)$");
    /** "INR10,728.84", "Rs. 1,15,238.60", "₹ 500.00", "7,077.40 Cr" -- the amount with the currency
     *  marker a summary prints around it. */
    private static final Pattern CURRENCY_DECORATION = Pattern.compile("(?i)^(?:inr|rs\\.?|\\u20b9)\\s*|\\s*(?:cr|dr)\\.?$");
    /** A transaction table's own header row: it names a date column, which no summary grid does.
     *  Measured on two real HDFC statements whose ledger header ends in "Closing Balance": read as
     *  a summary label, the value under it was the FIRST transaction's balance. */
    private static final Pattern TABLE_HEADER_WORD = Pattern.compile("(?i)\\bdate\\b|narration|particulars|description");
    private static final float MAX_ROW_GAP = 40.0f;
    private static final float SAME_ROW_MAX_X_DISTANCE = 320.0f;

    /**
     * The opening balance is the first one printed: a later page's "brought forward" is a carry-over.
     * The closing balance is the statement's own: an explicit "Closing Balance" wherever it prints,
     * else the LAST "carried forward". A layout that prints "BALANCE CARRIED FORWARD" at the foot of
     * every page (a newer HSBC savings layout) and "CLOSING BALANCE" at the end used to give the
     * first page's carry-over as the statement's closing balance -- the first match won.
     *
     * <p>A carry-over is judged by its wording and its order alone here. The caller, which knows
     * where the payments are, narrows it with {@link PrintedBalances#around}.
     */
    public static PrintedBalances extract(List<PositionedText> runs, DocumentContext ctx) {
        if (runs == null || runs.isEmpty()) return PrintedBalances.NONE;
        List<List<PositionedText>> rows = StatementSummaryExtractor.groupIntoRows(runs);
        List<BalanceLine> lines = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            if (isATransactionTableHeader(rows.get(i))) continue;
            for (PositionedText label : rows.get(i)) {
                String text = label.text().trim().replaceAll(":$", "").trim();
                boolean isOpening = OPENING_LABEL.matcher(text).matches();
                if (!isOpening && !CLOSING_LABEL.matcher(text).matches()) continue;
                // Inline first: a figure to the label's right on the same row is the value; only a
                // label with nothing beside it is a grid heading. Measured on a real (scanned) HSBC
                // statement: its "BALANCE BROUGHT FORWARD" row carries the figure beside the label,
                // and reading below first took the next row's 12-digit reference number instead.
                BigDecimal value = valueBeside(rows.get(i), label);
                if (value == null) value = valueBelow(rows, i, label);
                if (value == null) continue;
                Pattern explicit = isOpening ? EXPLICIT_OPENING_LABEL : EXPLICIT_CLOSING_LABEL;
                RowLines at = RowLines.of(rows.get(i));
                // A line at a position no page has cannot be placed among the payments, so it is
                // kept as an explicit one: never judged by where it stands.
                lines.add(new BalanceLine(isOpening, !explicit.matcher(text).matches() && !at.isEmpty(),
                        value, at.isEmpty() ? null : at.lines().get(0)));
            }
        }
        if (lines.isEmpty()) return PrintedBalances.NONE;
        if (ctx != null) ctx.record("PRINTED_OPENING_CLOSING_BALANCE");
        return pick(lines);
    }

    /** The first opening line; and the last explicit closing line, else the last carried forward. */
    private static PrintedBalances pick(List<BalanceLine> lines) {
        BigDecimal opening = null, closing = null;
        boolean closingIsExplicit = false;
        for (BalanceLine line : lines) {
            if (line.opening()) {
                if (opening == null) opening = line.value();
            } else if (!line.carryOver() || !closingIsExplicit) {
                closing = line.value();
                closingIsExplicit = !line.carryOver();
            }
        }
        return new PrintedBalances(opening, closing, lines);
    }

    /**
     * The opening and closing balance one ledger section prints INSIDE its own table: a located
     * row with a cell that reads exactly "Opening Balance" (or "Closing Balance") and a figure
     * under the Balance column.
     *
     * <p>{@link #extract} reads the whole document, so on a statement with more than one account
     * section its figures cannot be given to any one section (see the caller). A line inside a
     * section's own table is that account's alone: a Punjab National Bank statement prints a
     * savings ledger and a second, empty account's ledger one after the other, each ending in its
     * own "Closing Balance" line. Measured on a synthetic copy of that layout: with the document's
     * printed balances withheld, the savings ledger's closing balance was not established, its own
     * closing line (label under Deposit, dated like the last row) counted as a row whose amount
     * could not be read, and the statement was held although every transaction was read.
     *
     * <p>Only the explicit labels: a page's "carried forward" restates a running balance part way
     * through. A side printed more than once with different figures is not read at all, rather
     * than guessing which line is the account's own.
     *
     * @param rows the section's located rows, header-keyed, as {@link PdfTableLocator} gives them
     */
    public static PrintedBalances fromLedgerRows(List<java.util.Map<String, String>> rows) {
        if (rows == null || rows.isEmpty()) return PrintedBalances.NONE;
        BigDecimal opening = null, closing = null;
        boolean openingConflict = false, closingConflict = false;
        for (java.util.Map<String, String> row : rows) {
            // The Balance cell holds the figure, never the label.
            String balanceKey = BalanceColumns.columnWithAValue(row);
            if (balanceKey == null) continue;
            boolean isOpening = false, isClosing = false;
            for (java.util.Map.Entry<String, String> cell : row.entrySet()) {
                if (cell.getValue() == null || balanceKey.equals(cell.getKey())) continue;
                String text = cell.getValue().trim().replaceAll(":$", "").trim();
                if (EXPLICIT_OPENING_LABEL.matcher(text).matches()) isOpening = true;
                if (EXPLICIT_CLOSING_LABEL.matcher(text).matches()) isClosing = true;
            }
            if (isOpening == isClosing) continue;
            BigDecimal value = CsvParser.parseNumeric(row.get(balanceKey));
            if (value == null) continue;
            if (isOpening) {
                if (opening != null && opening.compareTo(value) != 0) openingConflict = true;
                opening = value;
            } else {
                if (closing != null && closing.compareTo(value) != 0) closingConflict = true;
                closing = value;
            }
        }
        if (openingConflict) opening = null;
        if (closingConflict) closing = null;
        return opening == null && closing == null ? PrintedBalances.NONE : new PrintedBalances(opening, closing);
    }

    /** "Opening Balance: 10,000.00" in one cell of a CSV line. */
    private static final Pattern OPENING_LABEL_AND_VALUE = Pattern.compile(
            "(?i)^((?:opening\\s+bal(?:ance|\\.)?|balance\\s+(?:brought\\s+forward|b/f)))\\s*[:=]?\\s*(.+)$");
    private static final Pattern FIGURE = Pattern.compile("[-+]?\\d[\\d,]*(?:\\.\\d{1,2})?");

    /**
     * The opening balance a CSV prints on the lines above its table: the label and the figure in two
     * cells next to each other, or in one. Null when there is none, or when two lines disagree. A whole
     * number is read here, unlike in {@link #amountOf}: a cell of its own beside this label is the
     * balance, not a reference number that happened to be printed near it.
     */
    public static BigDecimal openingAbove(List<String[]> lines) {
        BigDecimal opening = null;
        for (String[] cells : lines) {
            List<String> printed = java.util.Arrays.stream(cells)
                    .filter(c -> c != null && !c.isBlank()).map(String::trim).toList();
            for (int c = 0; c < printed.size(); c++) {
                String figure = null;
                java.util.regex.Matcher both = OPENING_LABEL_AND_VALUE.matcher(printed.get(c));
                if (both.matches()) figure = both.group(2);
                else if (c + 1 < printed.size()
                        && OPENING_LABEL.matcher(printed.get(c).replaceAll("\\s*:$", "")).matches()) figure = printed.get(c + 1);
                if (figure == null) continue;
                String bare = CURRENCY_DECORATION.matcher(figure).replaceAll("").trim();
                BigDecimal value = FIGURE.matcher(bare).matches() ? CsvParser.parseNumeric(bare) : null;
                if (value == null) continue;
                if (DEBIT_SUFFIX.matcher(figure).find()) value = value.negate();
                if (opening != null && opening.compareTo(value) != 0) return null;
                opening = value;
            }
        }
        return opening;
    }

    private static final Pattern EXPLICIT_OPENING_LABEL = Pattern.compile("(?i)^(?:opening\\s+balance|opening\\s+bal\\.?)$");

    private static boolean isATransactionTableHeader(List<PositionedText> row) {
        for (PositionedText t : row) if (TABLE_HEADER_WORD.matcher(t.text()).find()) return true;
        return false;
    }

    private static BigDecimal valueBelow(List<List<PositionedText>> rows, int labelRowIndex, PositionedText label) {
        int page = label.pageIndex();
        for (int j = labelRowIndex + 1; j < rows.size(); j++) {
            List<PositionedText> candidateRow = rows.get(j);
            PositionedText first = candidateRow.get(0);
            if (first.pageIndex() != page) break;
            if (first.y() - label.y() > MAX_ROW_GAP) break;
            PositionedText value = StatementSummaryExtractor.valueUnder(label, candidateRow);
            if (value == null) continue;
            BigDecimal parsed = amountOf(value.text());
            if (parsed != null) return parsed;
        }
        return null;
    }

    private static BigDecimal valueBeside(List<PositionedText> row, PositionedText label) {
        PositionedText best = null;
        for (PositionedText candidate : row) {
            if (candidate == label || candidate.x() <= label.x()) continue;
            if (candidate.x() - label.endX() > SAME_ROW_MAX_X_DISTANCE) continue;
            if (amountOf(candidate.text()) == null) continue;
            if (best == null || candidate.x() < best.x()) best = candidate;
        }
        if (best != null) return amountOf(best.text());
        // A ledger's own "Opening Balance" row: the label in the narration column and its amount in
        // the Balance column, further apart than SAME_ROW_MAX_X_DISTANCE allows -- measured at 344pt
        // on a real (scanned) Union Bank of India statement, which then staged with no opening
        // balance. Past the cap only when that amount is the ONLY thing printed to the label's right,
        // so a wide row carrying other text or figures still cannot lend the label a far-off value.
        PositionedText only = null;
        for (PositionedText candidate : row) {
            if (candidate == label || candidate.x() <= label.x()) continue;
            if (only != null) return null;
            only = candidate;
        }
        return only == null ? null : amountOf(only.text());
    }

    /** The amount, or null when the text is not one amount (a heading, prose, several figures, or
     *  a bare digit run -- a reference number -- with neither a decimal point nor a thousands
     *  separator; every printed balance in the real corpus carries at least one of the two). */
    static BigDecimal amountOf(String text) {
        String bare = CURRENCY_DECORATION.matcher(text.trim()).replaceAll("").trim();
        if (bare.isEmpty() || bare.contains(" ") || !bare.matches("[\\d,]+(?:\\.\\d{1,2})?")) return null;
        if (!bare.contains(".") && !bare.contains(",")) return null;
        BigDecimal value = CsvParser.parseNumeric(bare);
        // "Dr" is an overdrawn balance, negative -- the convention CsvParser.parseNumeric applies to
        // every running-balance cell the chain is built from. Stripped without it, a printed "500.00
        // Dr" opening read as +500 against a chain that says -500.
        return value != null && DEBIT_SUFFIX.matcher(text.trim()).find() ? value.negate() : value;
    }

    private static final Pattern DEBIT_SUFFIX = Pattern.compile("(?i)dr\\.?$");
}
