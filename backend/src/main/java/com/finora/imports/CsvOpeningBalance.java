package com.finora.imports;

import com.finora.dto.ImportDto.StagedRow;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The opening balance a CSV prints, and whether the payments as read follow from it.
 *
 * <p>The opening balance the import shows is worked out from the payments, so it agrees with any
 * reading of them. When a printed one contradicted the oldest payment, {@link BalanceSequenceResolver}
 * noticed and returned none, the balance chain then started one payment later, and a file with enough
 * later payments was accepted with its oldest payment the wrong way round. Sid's decision (2026-12-25):
 * hold a file whose printed opening balance and oldest payment disagree.
 *
 * @param balance       the printed balance, or null when the file prints none
 * @param belowPayments printed in the table under every payment, so the file lists the newest first
 */
public record CsvOpeningBalance(BigDecimal balance, boolean belowPayments) {

    static final CsvOpeningBalance NONE = new CsvOpeningBalance(null, false);

    private static final String WORDS = "(?:(?:opening|previous)\\s+bal(?:ance|\\.)?(?:\\s+as\\s+(?:on|of|at)\\s+[\\w/.-]+)?"
            + "|(?:bal(?:ance|\\.)?\\s+)?(?:brought\\s+forward|b/f))";
    private static final Pattern LABEL = Pattern.compile("(?i)^" + WORDS + "\\s*:?$");
    /** "Opening Balance: 10,000.00" in one cell. */
    private static final Pattern LABEL_AND_FIGURE = Pattern.compile("(?i)^" + WORDS + "\\s*[:=]?\\s*(\\S.*)$");
    private static final Pattern CURRENCY = Pattern.compile("(?i)^(?:inr|rs\\.?|\\u20b9)\\s*");
    private static final Pattern FIGURE = Pattern.compile("(?i)([-+]?\\d[\\d,]*(?:\\.\\d{1,2})?)\\s*(cr|dr)?\\.?");

    /**
     * The opening balance the file prints: on a line of its table before every payment (after them all
     * when it lists the newest first), else above the table. None when it prints two that differ. A "brought forward" with payments on both sides restates a page's balance and is not one.
     *
     * @param above   the file's lines above its header
     * @param located its data rows, keyed by heading
     * @param shownAt for each of those, its place among the payments, or {@link ColumnAmbiguityValidator#NOT_SHOWN}
     */
    static CsvOpeningBalance printedIn(List<String[]> above, List<Map<String, String>> located, int[] shownAt) {
        int first = -1, last = -1;
        for (int i = 0; i < located.size(); i++) {
            if (shownAt[i] == ColumnAmbiguityValidator.NOT_SHOWN) continue;
            if (first < 0) first = i;
            last = i;
        }
        List<BigDecimal> inTable = new ArrayList<>();
        boolean below = false;
        for (int i = 0; i < located.size(); i++) {
            if (i >= first && i <= last) continue;
            Map<String, String> row = located.get(i);
            String balanceCell = BalanceColumns.cellOf(row);
            BigDecimal balance = TransactionNormalizer.withBalanceDirection(row, CsvParser.parseNumeric(balanceCell));
            if (balance != null && row.values().stream().anyMatch(v -> v != null && LABEL.matcher(v.trim()).matches())) {
                inTable.add(balance);
                below = i > last;
            }
        }
        List<BigDecimal> printed = inTable.isEmpty() ? above(above) : inTable;
        if (printed.isEmpty() || printed.stream().anyMatch(v -> v.compareTo(printed.get(0)) != 0)) return NONE;
        return new CsvOpeningBalance(printed.get(0), below);
    }

    private static List<BigDecimal> above(List<String[]> lines) {
        List<BigDecimal> found = new ArrayList<>();
        for (String[] line : lines) {
            List<String> cells = java.util.Arrays.stream(line).filter(c -> c != null && !c.isBlank()).map(String::trim).toList();
            for (int c = 0; c < cells.size(); c++) {
                BigDecimal value = null;
                Matcher both = LABEL_AND_FIGURE.matcher(cells.get(c));
                if (LABEL.matcher(cells.get(c)).matches()) value = c + 1 < cells.size() ? figure(cells.get(c + 1)) : null;
                else if (both.matches()) value = figure(both.group(1));
                if (value != null) found.add(value);
            }
        }
        return found;
    }

    /** The amount a cell holds and nothing else, "Dr" being an overdrawn balance as it is in the table. */
    private static BigDecimal figure(String cell) {
        Matcher m = FIGURE.matcher(CURRENCY.matcher(cell.trim()).replaceFirst(""));
        if (!m.matches()) return null;
        BigDecimal value = CsvParser.parseNumeric(m.group(1));
        return value != null && "dr".equalsIgnoreCase(m.group(2)) ? value.abs().negate() : value;
    }

    /**
     * The place in {@code rows} of the oldest payment, when the printed opening balance plus or minus
     * it is not the balance printed after it; null when it is, or when that cannot be said.
     *
     * <p>Which payment is oldest is read from the order the file lists them in. That order can be wrong
     * within the oldest day, and only when that day's own balances do not follow one another is the
     * balance worked out from them asked instead. Any payment of the day that happens to fit is not
     * enough: two equal payments can make a later one fit while the oldest is wrong.
     *
     * @param worked the opening balance worked out from the payments, or null
     */
    Integer oldestPaymentDisagreeing(List<StagedRow> rows, BigDecimal worked) {
        if (balance == null) return null;
        List<Integer> order = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            StagedRow row = rows.get(i);
            if (row.amount() == null || row.date() == null) return null;
            if (row.amount().signum() != 0) order.add(i);
        }
        if (order.isEmpty()) return null;
        if (newestFirst(rows, order)) Collections.reverse(order);

        LocalDate oldestDay = rows.get(order.get(0)).date();
        BigDecimal running = balance;
        boolean first = true, disagrees = false;
        for (int i : order) {
            StagedRow row = rows.get(i);
            // The oldest day, and on past it only until a balance is printed to compare with.
            if (!first && !row.date().equals(oldestDay)) break;
            running = running.add(signed(row));
            if (row.balanceAfter() == null) continue;
            boolean follows = running.compareTo(row.balanceAfter()) == 0;
            if (first && follows) return null;
            if (first) disagrees = true;
            else if (!follows) return worked != null && worked.compareTo(balance) == 0 ? null : order.get(0);
            first = false;
            running = row.balanceAfter();
        }
        return disagrees ? order.get(0) : null;
    }

    /** By the dates at the two ends, else by an opening line under the payments, else by the direction in
     *  which more balances follow one another. */
    private boolean newestFirst(List<StagedRow> rows, List<Integer> order) {
        int ends = rows.get(order.get(0)).date().compareTo(rows.get(order.get(order.size() - 1)).date());
        if (ends != 0) return ends > 0;
        if (belowPayments) return true;
        int down = 0, up = 0;
        for (int k = 1; k < order.size(); k++) {
            StagedRow above = rows.get(order.get(k - 1)), below = rows.get(order.get(k));
            if (above.balanceAfter() == null || below.balanceAfter() == null) continue;
            if (above.balanceAfter().add(signed(below)).compareTo(below.balanceAfter()) == 0) down++;
            if (below.balanceAfter().add(signed(above)).compareTo(above.balanceAfter()) == 0) up++;
        }
        return up > down;
    }

    private static BigDecimal signed(StagedRow row) {
        return "INCOME".equals(row.type()) ? row.amount().abs() : row.amount().abs().negate();
    }
}
