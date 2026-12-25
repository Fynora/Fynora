package com.finora.imports;

import java.math.BigDecimal;
import java.util.Collection;
import java.util.List;
import java.util.Map;

/**
 * The column headings read as an account's running balance: the balance after each transaction. The
 * one place they are named, for every reader of a CSV row or a located PDF row.
 *
 * <p>They used to be repeated in each reader, and a statement whose column was headed anything else
 * had no balance to check its amounts against, so it was held for review ({@code TrustPredicate}'s
 * {@code AMOUNTS_NOT_CONFIRMED}) although it printed one on every row.
 *
 * <h2>Where each heading comes from</h2>
 *
 * <ul>
 *   <li>{@code balance}, {@code running balance}, {@code closing balance}: read since the start, and
 *       every transaction table in the sample statements uses the first or the last.</li>
 *   <li>{@code bal}: Axis Bank's account export, "Tran Date, CHQNO, PARTICULARS, AMOUNT, DR/CR, BAL,
 *       SOL". Known from published descriptions of that export, not from a sample of our own.</li>
 *   <li>{@code closing bal}: HDFC Bank's abbreviation, printed over the closing figure of its
 *       statement summary and already read there ({@code PrintedBalanceExtractor}). No sample has it
 *       over a transaction column yet.</li>
 * </ul>
 *
 * <h2>Left out on purpose</h2>
 *
 * <ul>
 *   <li>"Available Balance", "Avl Bal": what can be spent, which can count a credit limit or leave out
 *       uncleared money. A constant limit moves with the transactions, so the balance check would pass
 *       and the account would then be given a closing balance it does not hold. Such a file is held for
 *       a person to look at instead.</li>
 *   <li>"Balance Amount", "Balance Amt": a real card statement heads a column of its interest
 *       calculation this way; it is the sum interest was charged on, not a running balance.</li>
 * </ul>
 *
 * <p>Matching is on the whole heading, after {@link CsvParser#normalizeHeaderCell} has dropped case, a
 * trailing "(INR)" and trailing punctuation.
 */
public final class BalanceColumns {

    /** In the order they are preferred when a table has more than one. */
    public static final List<String> HEADINGS =
            List.of("balance", "running balance", "closing balance", "closing bal", "bal");

    private static final String[] KEYS = HEADINGS.toArray(String[]::new);

    private BalanceColumns() {}

    public static boolean isBalanceHeading(String heading) {
        return HEADINGS.contains(CsvParser.normalizeHeaderCell(heading));
    }

    /** The table's running-balance column among its {@code headings}, or null when it has none. */
    public static String columnIn(Collection<String> headings) {
        for (String wanted : HEADINGS) {
            for (String heading : headings) {
                if (wanted.equals(CsvParser.normalizeHeaderCell(heading))) return heading;
            }
        }
        return null;
    }

    /** The heading of the balance column {@code row} has a value in, or null when it has none. */
    public static String columnWithAValue(Map<String, String> row) {
        return CsvParser.firstNonBlankKey(row, KEYS);
    }

    /** The row's printed balance as it is written, or null when it has none. */
    public static String cellOf(Map<String, String> row) {
        return CsvParser.firstNonBlank(row, KEYS);
    }

    /** The row's printed balance, or null when it has none that reads as a number. */
    public static BigDecimal valueOf(Map<String, String> row) {
        return CsvParser.parseNumeric(cellOf(row));
    }
}
