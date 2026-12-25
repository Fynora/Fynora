package com.finora.imports;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * Puts back the CSV rows that a comma in an unquoted narration had pushed on, in a table with one
 * column for money out and one for money in.
 *
 * <p>"SHOP, CITY" fills two cells, so every later cell of its row stands one column too far to the
 * right: a payment's amount lands under the money-in heading and its balance under whatever follows the
 * balance, where nothing reads it. When that was the last row, no later balance contradicted it and the
 * payment was confirmed as money received.
 *
 * <p>A row is therefore read each way a number of commas could have moved it. A reading counts only if it
 * has money on one side, nothing on the other, and a balance when the table prints one. Then, in order:
 *
 * <ol>
 *   <li>a row that ends within the table and is a payment as it stands is left alone;</li>
 *   <li>the only reading that the balances of the rows beside it agree with is taken;</li>
 *   <li>a row with cells past the table's last heading is taken by the only reading there is, unless the
 *       rows beside it print balances that contradict it;</li>
 *   <li>when such a row says two things, or none, it is reported as unreadable, which holds the
 *       file.</li>
 * </ol>
 *
 * <p>Two things that put a cell past the last heading are not commas in a narration, and move nothing: a
 * comma that ends every row, and a column the bank prints under no heading. The second is told by no row
 * lacking it and at least one reading as printed with it; it is then taken as part of the table.
 *
 * <p>What this cannot tell: a row with no balance beside it to check against, whose narration ends in a
 * number or a dash and whose last cells the bank left out or damaged. "SHOP NO,12,,75,9325" is then 12
 * paid as much as 75 received, and is read as printed.
 *
 * <p>Only dated rows are looked at. The notes under a table have commas in them too, and are not payments.
 */
final class CommaMovedRows {

    private static final Set<String> MONEY_IN = Set.of(TransactionNormalizer.CREDIT_HINTS);
    /** The one heading that does not say which way its money went. */
    private static final String EITHER_WAY = "amount";
    private static final Set<String> AMOUNTS = Set.of(TransactionNormalizer.TRANSACTION_AMOUNT_HINTS);
    private static final Set<String> NARRATIONS = Set.of(TransactionNormalizer.DESCRIPTION_HINTS);

    /** Between the cells of a row that could not be put back, all shown as its amount. Never a comma: the
     *  cells could then read as one number. */
    private static final String UNPLACED_SEPARATOR = " | ";
    private static final int UNPLACED = -1;

    /** More than any narration has. Without a limit, two rows of many thousand cells, each compared with the
     *  other every way round, would keep the server busy for minutes. */
    private static final int MOST_COMMAS = 20;

    /** "1" and "000.00", which were 1,000.00 before the file was split at its commas. */
    private static final Pattern BEFORE_A_THOUSANDS_COMMA = Pattern.compile("\\d{1,3}");
    private static final Pattern AFTER_A_THOUSANDS_COMMA = Pattern.compile("\\d{2,3}(\\.\\d+)?");

    /** "001", which parses as a number but is a branch or a reference, never money. */
    private static final Pattern A_CODE = Pattern.compile("0\\d+");

    private static final Pattern NOTHING_HERE = Pattern.compile("n\\.?/?a\\.?|nil|none|null", Pattern.CASE_INSENSITIVE);

    /** A row read as though {@code commas} commas had been in its narration. {@code moved} is negative for
     *  money out and zero for a row that only states a balance; {@code balance} is null when the table
     *  prints none. */
    private record Reading(int commas, BigDecimal moved, BigDecimal balance) {}

    private final String[] header;
    private final int debit;
    private final int credit;
    /** -1 when the table has none. */
    private final int balance;
    /** The narration to the left of both amounts, the column a stray comma is in; -1 when there is none. */
    private final int narration;
    /** Whether commas can have moved the amounts at all: not when the narration is to the right of them. */
    private final boolean canMove;
    /** How many columns the table has: a comma after the last heading does not make another. */
    private final int headedColumns;

    CommaMovedRows(String[] header, int debit, int credit) {
        this.header = header;
        this.debit = debit;
        this.credit = credit;
        int balanceColumn = -1;
        int narrationColumn = -1;
        boolean narrationIsRightOfTheAmounts = false;
        int columns = 0;
        for (int c = 0; c < header.length; c++) {
            String heading = CsvParser.normalizeHeaderCell(header[c]);
            if (balanceColumn < 0 && BalanceColumns.isBalanceHeading(heading)) balanceColumn = c;
            if (NARRATIONS.contains(heading)) {
                if (c > Math.min(debit, credit)) narrationIsRightOfTheAmounts = true;
                else if (narrationColumn < 0) narrationColumn = c;
            }
            if (!cellAt(header, c).isBlank()) columns = c + 1;
        }
        this.balance = balanceColumn;
        this.narration = narrationColumn;
        this.canMove = narrationColumn >= 0 || !narrationIsRightOfTheAmounts;
        this.headedColumns = columns;
    }

    /** The file's rows, each payment back under its own headings. The rows as they are, unless
     *  {@code headings} has exactly one column for money out and one for money in. */
    static List<String[]> putBack(String[] headings, List<String[]> rows, int headerIdx) {
        int moneyOut = -1;
        int moneyIn = -1;
        for (int c = 0; c < headings.length; c++) {
            String heading = CsvParser.normalizeHeaderCell(headings[c]);
            if (!AMOUNTS.contains(heading)) continue;
            boolean in = MONEY_IN.contains(heading);
            if (EITHER_WAY.equals(heading) || (in ? moneyIn : moneyOut) >= 0) return rows;
            if (in) moneyIn = c;
            else moneyOut = c;
        }
        return moneyOut < 0 || moneyIn < 0 ? rows : new CommaMovedRows(headings, moneyOut, moneyIn).putBack(rows, headerIdx);
    }

    List<String[]> putBack(List<String[]> rows, int headerIdx) {
        List<Integer> dated = new ArrayList<>();
        for (int i = headerIdx + 1; i < rows.size(); i++) {
            if (isDated(header, rows.get(i))) dated.add(i);
        }
        List<String[]> payments = dated.stream().map(rows::get).toList();
        int[] commas = commasIn(payments);

        List<String[]> read = new ArrayList<>(rows);
        for (int p = 0; p < commas.length; p++) read.set(dated.get(p), withCommasInNarration(payments.get(p), commas[p]));
        return read;
    }

    /** How far past the table's last heading the row has something printed. */
    int cellsPastTheTable(String[] cells) {
        return Math.max(0, printedLength(cells) - headedColumns);
    }

    /** How many commas each row's narration is read with, or {@link #UNPLACED}. */
    private int[] commasIn(List<String[]> payments) {
        int[] commas = commasIn(payments, headedColumns);

        int fewest = payments.stream().mapToInt(this::cellsPastTheTable).min().orElse(0);
        if (fewest == 0) return commas;
        boolean asPrinted = false;
        for (int p = 0; p < commas.length; p++) {
            if (cellsPastTheTable(payments.get(p)) > fewest) continue;
            if (commas[p] > 0) return commas;
            asPrinted |= commas[p] == 0;
        }
        return asPrinted ? commasIn(payments, headedColumns + fewest) : commas;
    }

    private int[] commasIn(List<String[]> payments, int columns) {
        List<List<Reading>> readings = payments.stream().map(this::readingsOf).toList();
        int[] commas = new int[payments.size()];
        for (int p = 0; p < commas.length; p++) {
            List<Reading> beside = new ArrayList<>();
            if (p > 0) beside.addAll(readings.get(p - 1));
            if (p + 1 < commas.length) beside.addAll(readings.get(p + 1));
            String[] cells = payments.get(p);
            commas[p] = commasIn(cells, Math.max(0, printedLength(cells) - columns), columns > headedColumns,
                    readings.get(p), beside);
        }
        return commas;
    }

    private int commasIn(String[] cells, int extra, boolean extraCellInEveryRow, List<Reading> readings, List<Reading> beside) {
        Reading asPrinted = readings.isEmpty() || readings.getFirst().commas() > 0 ? null : readings.getFirst();
        boolean isPaymentAsPrinted = asPrinted != null && asPrinted.moved().signum() != 0;
        if (extra == 0 && isPaymentAsPrinted) {
            return beside.isEmpty() && !extraCellInEveryRow && readings.stream().anyMatch(this::isAsGoodAsPrinted) ? UNPLACED : 0;
        }

        Reading proven = onlyOne(readings, r -> beside.stream().anyMatch(b -> follows(b, r)));
        if (proven == null) {
            // The next row starting from this one's balance says nothing about this one's amount, so an amount
            // that may be damaged must not pass for a part of the narration on that alone. The row's extra
            // cells say it was moved.
            proven = onlyOne(readings, r -> beside.stream().anyMatch(b -> follows(r, b)));
            if (proven != null && proven.commas() > extra && mayHaveADamagedAmount(cells, proven.commas())) proven = null;
        }
        if (proven != null) return placeable(proven.commas());

        boolean moneyAsPrinted = hasMoneyOnOneSide(cells, 0);
        if (extra == 0) {
            if (asPrinted != null || !hasWordsBesideAnAmount(cells)) return 0;
            // An amount beside words may still be a payment with a remark in the unused column: when its own balance
            // is where it should be or, in a table without balances, no blank cell was pushed past the end.
            boolean nothingPushed = balance >= 0 ? isAmount(cells, balance) : cells.length <= headedColumns;
            return readings.isEmpty() && nothingPushed ? 0 : UNPLACED;
        }
        List<Reading> likely = readings.stream().filter(r -> r.commas() <= extra).toList();
        if (likely.size() == 1 && isPaymentAsPrinted) return 0;
        boolean mayBeDamaged = mayHaveADamagedAmount(cells, extra);
        if (likely.size() == 1 && asPrinted == null) {
            int commas = likely.getFirst().commas();
            // Rows beside it that print their balances speak against it, for it fits neither.
            boolean contradicted = moneyAsPrinted || !beside.isEmpty();
            return contradicted || mayBeDamaged || splitsANumber(cells, commas) ? UNPLACED : placeable(commas);
        }
        if (likely.size() > 1 || mayBeDamaged) return UNPLACED;
        // No payment here has everything, as when the bank left the balance out. Kept as printed only if no
        // comma could have put this money where it is.
        if (readings.stream().anyMatch(r -> r.commas() > 0)) return UNPLACED;
        for (int commas = 1; canMove && commas <= extra; commas++) {
            if (hasMoneyOnOneSide(cells, commas) && !readsACode(cells, commas)) return UNPLACED;
        }
        return moneyAsPrinted || isNothing(cells, debit) && isNothing(cells, credit) ? 0 : UNPLACED;
    }

    /** For a row with no balance beside it to check against. In whole rupees the other balance could be a code,
     *  which most tables print there; under "Available Balance" it belongs where it is. */
    private boolean isAsGoodAsPrinted(Reading other) {
        return other.commas() > 0 && other.balance() != null && other.balance().scale() > 0
                && !CsvParser.normalizeHeaderCell(cellAt(header, balance + other.commas())).contains("balance");
    }

    private int placeable(int commas) {
        return commas > 0 && narration < 0 ? UNPLACED : commas;
    }

    private List<Reading> readingsOf(String[] cells) {
        int most = !canMove ? 0 : balance < 0 ? cellsPastTheTable(cells) : printedLength(cells) - 1 - balance;
        List<Reading> readings = new ArrayList<>();
        for (int commas = 0; commas <= Math.clamp(most, 0, MOST_COMMAS); commas++) {
            BigDecimal left = balance < 0 ? null : CsvParser.parseNumeric(cellAt(cells, balance + commas));
            if (balance >= 0 && left == null || commas > 0 && readsACode(cells, commas)) continue;
            if (hasMoneyOnOneSide(cells, commas)) {
                BigDecimal moved = isAmount(cells, debit + commas)
                        ? amountAt(cells, debit + commas).negate() : amountAt(cells, credit + commas);
                // Two balances side by side, as "Balance, Available Balance", are not a payment.
                if (commas > 0 && left != null && moved.abs().compareTo(left.abs()) == 0) continue;
                readings.add(new Reading(commas, moved, left));
            } else if (commas == 0 && left != null && isNothing(cells, debit) && isNothing(cells, credit)) {
                readings.add(new Reading(0, BigDecimal.ZERO, left));
            }
        }
        return readings;
    }

    /** Whether {@code after}'s own money takes {@code before}'s balance to its own. Whichever way up the
     *  statement is printed, the row before it is one of the two beside it. */
    private static boolean follows(Reading before, Reading after) {
        return before.balance() != null && after.balance() != null
                && before.balance().add(after.moved()).compareTo(after.balance()) == 0;
    }

    private static Reading onlyOne(List<Reading> readings, Predicate<Reading> test) {
        List<Reading> passing = readings.stream().filter(test).toList();
        return passing.size() == 1 ? passing.getFirst() : null;
    }

    private String[] withCommasInNarration(String[] cells, int commas) {
        if (commas == UNPLACED) return unplaced(cells);
        if (commas == 0) return cells;
        List<String> read = new ArrayList<>(Arrays.asList(cells));
        List<String> parts = read.subList(narration, narration + commas + 1);
        String joined = String.join(",", parts);
        parts.clear();
        read.add(narration, joined);
        return read.toArray(String[]::new);
    }

    /** The row with everything after its narration shown as an amount that cannot be read, which is how a
     *  damaged amount is reported and holds the file. */
    private String[] unplaced(String[] cells) {
        int from = narration >= 0 ? narration + 1 : Math.min(debit, credit);
        String[] read = new String[header.length];
        Arrays.fill(read, "");
        System.arraycopy(cells, 0, read, 0, from);
        for (int c = from; c < header.length; c++) {
            if (isDateAt(header, cells, c)) read[c] = cells[c];
        }
        read[debit] = String.join(UNPLACED_SEPARATOR, Arrays.asList(cells).subList(from, cells.length));
        return read;
    }

    /** Whether ending the narration after {@code commas} commas would cut a number at one of them. */
    private boolean splitsANumber(String[] cells, int commas) {
        for (int c = Math.max(0, narration); c <= narration + commas; c++) {
            if (BEFORE_A_THOUSANDS_COMMA.matcher(cellAt(cells, c).trim()).matches()
                    && AFTER_A_THOUSANDS_COMMA.matcher(cellAt(cells, c + 1).trim()).matches()) return true;
        }
        return false;
    }

    /** Whether {@code commas} commas would make money of a branch's code. */
    private boolean readsACode(String[] cells, int commas) {
        return Stream.of(debit, credit, balance).filter(column -> column >= 0)
                .anyMatch(column -> A_CODE.matcher(cellAt(cells, column + commas).trim()).matches());
    }

    private boolean hasMoneyOnOneSide(String[] cells, int commas) {
        int out = debit + commas;
        int in = credit + commas;
        return isAmount(cells, out) && isNothing(cells, in) || isNothing(cells, out) && isAmount(cells, in);
    }

    /** Whether some number of commas, or none, leaves a balance in its place, nothing on one side and a value
     *  with digits that is no amount on the other: "7S.00", which must not pass for a part of the narration. */
    private boolean mayHaveADamagedAmount(String[] cells, int mostCommas) {
        for (int commas = 0; balance >= 0 && commas <= (canMove ? mostCommas : 0); commas++) {
            int out = debit + commas;
            int in = credit + commas;
            String left = cellAt(cells, balance + commas).trim();
            if (CsvParser.parseNumeric(left) == null || A_CODE.matcher(left).matches()) continue;
            if (isDamaged(cells, out) && isNothing(cells, in) || isNothing(cells, out) && isDamaged(cells, in)) return true;
        }
        return false;
    }

    private static boolean isDamaged(String[] cells, int column) {
        String cell = cellAt(cells, column);
        return isWords(cells, column) && cell.chars().anyMatch(Character::isDigit) && !isDate(cell);
    }

    private boolean hasWordsBesideAnAmount(String[] cells) {
        return isWords(cells, debit) && isAmount(cells, credit) || isAmount(cells, debit) && isWords(cells, credit);
    }

    /** Without its sign, as the amount is staged: the heading says which way the money went. */
    private static BigDecimal amountAt(String[] cells, int column) {
        return CsvParser.parseNumeric(cellAt(cells, column)).abs();
    }

    private static boolean isAmount(String[] cells, int column) {
        BigDecimal value = CsvParser.parseNumeric(cellAt(cells, column));
        return value != null && value.signum() != 0;
    }

    private static boolean isNothing(String[] cells, int column) {
        BigDecimal value = CsvParser.parseNumeric(cellAt(cells, column));
        return value != null ? value.signum() == 0 : isUnused(cellAt(cells, column));
    }

    private static boolean isWords(String[] cells, int column) {
        return !isUnused(cellAt(cells, column)) && CsvParser.parseNumeric(cellAt(cells, column)) == null;
    }

    /** Blank, or what a bank prints for "nothing here": a dash, "NA" or "Nil". */
    static boolean isUnused(String cell) {
        return cell.chars().noneMatch(Character::isLetterOrDigit) || NOTHING_HERE.matcher(cell.trim()).matches();
    }

    /** Whether the row has a date under one of the header's date headings. */
    static boolean isDated(String[] header, String[] cells) {
        for (int c = 0; c < header.length; c++) {
            if (isDateAt(header, cells, c)) return true;
        }
        return false;
    }

    private static boolean isDateAt(String[] header, String[] cells, int column) {
        return CsvParser.isDateHeading(header[column]) && isDate(cellAt(cells, column));
    }

    /** Read either way round: which order the file's dates are in is decided only once its table has
     *  been found ({@link CsvDateOrder}). */
    private static boolean isDate(String cell) {
        return CsvParser.parseDate(cell, CsvDateOrder.Order.DAY_FIRST) != null
                || CsvParser.parseDate(cell, CsvDateOrder.Order.MONTH_FIRST) != null;
    }

    private static int printedLength(String[] cells) {
        int length = cells.length;
        while (length > 0 && cellAt(cells, length - 1).isBlank()) length--;
        return length;
    }

    static String cellAt(String[] cells, int column) {
        return column >= 0 && column < cells.length && cells[column] != null ? cells[column] : "";
    }
}
