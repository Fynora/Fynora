package com.finora.imports;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Set;

/**
 * A CSV table whose money-out and money-in columns are headed only "DR" and "CR".
 *
 * <p>Axis Bank's account export is headed "Tran Date, CHQNO, PARTICULARS, DR, CR, BAL, SOL". It is known
 * from published descriptions of that export, not from a sample of our own: day-first dates, amounts
 * padded with spaces and printed without commas, a single space in the column that was not used, "-" for
 * no cheque number, and the branch's code under "SOL". Neither heading was known, so no header row was
 * found and nothing in the file was read.
 *
 * <p>The two words cannot simply join the amount headings. They also head columns that hold only the
 * letters DR or CR, the direction of an amount printed somewhere else, and a bookkeeping journal puts
 * account names under them. So the cells decide, not the heading: the pair is read as amounts only when
 *
 * <ul>
 *   <li>the header has exactly one "DR", exactly one "CR", a date column and no amount heading this
 *       parser already knows (that column is then the amount, as it always was);</li>
 *   <li>no dated row has a bare direction marker in either column; and</li>
 *   <li>at least as many of their filled cells read as an amount as do not. One damaged amount must
 *       not cost the whole file: that row is reported and the file held, as under any other
 *       heading.</li>
 * </ul>
 *
 * <p>Only dated rows are looked at: the notes under the last row have commas in them, which spread their
 * words over these columns.
 *
 * <p>A comma nobody quoted does the same to a transaction. "SHOP, CITY" fills two cells and pushes the
 * rest of its row one column on, so a payment's amount lands under CR and its balance under the branch's
 * code. Where that was the last row, no later balance contradicted it and it was confirmed as money
 * received. {@link #rowsToRead} puts such a row back when exactly one way of doing so gives it an amount
 * on one side only and a balance. When there is none, or more than one, the row is reported as unreadable
 * and the file held.
 *
 * <p>The columns are then read under "DR Amount" and "CR Amount", headings every reader of a row already
 * knows, so that this decision is made in one place.
 */
final class DrCrAmountColumns {

    private static final String READ_DEBIT_AS = "DR Amount";
    private static final String READ_CREDIT_AS = "CR Amount";

    private static final Set<String> DIRECTION_MARKERS = Set.of("dr", "cr", "d", "c", "debit", "credit");
    private static final Set<String> NARRATION_HEADINGS = Set.of(TransactionNormalizer.DESCRIPTION_HINTS);

    /** Between the cells of a row that could not be put back, all shown as its amount. Never a comma: the
     *  cells could then read as one number. */
    private static final String UNPLACED_SEPARATOR = " | ";

    private final String[] header;
    private final int debit;
    private final int credit;
    /** -1 when the table has none. */
    private final int balance;
    /** The narration to the left of both amounts, the column a stray comma is in; -1 when there is none. */
    private final int narration;
    /** How many columns the table has: a comma after the last heading does not make another. */
    private final int width;

    private DrCrAmountColumns(String[] header, int debit, int credit) {
        this.header = header;
        this.debit = debit;
        this.credit = credit;
        int balance = -1;
        int narration = -1;
        int width = 0;
        for (int c = 0; c < header.length; c++) {
            String heading = CsvParser.normalizeHeaderCell(header[c]);
            if (balance < 0 && BalanceColumns.isBalanceHeading(heading)) balance = c;
            if (narration < 0 && c < Math.min(debit, credit) && NARRATION_HEADINGS.contains(heading)) narration = c;
            if (!cellAt(header, c).isBlank()) width = c + 1;
        }
        this.balance = balance;
        this.narration = narration;
        this.width = width;
    }

    /** Whether row {@code headerIdx} heads a table whose "DR" and "CR" columns hold amounts. */
    static boolean areAmountsIn(List<String[]> rows, int headerIdx) {
        return in(rows, headerIdx) != null;
    }

    /** The table's headings as its rows are to be read: the header row itself, unless its "DR" and "CR"
     *  columns hold amounts. */
    static String[] headingsToRead(List<String[]> rows, int headerIdx) {
        DrCrAmountColumns columns = in(rows, headerIdx);
        if (columns == null) return rows.get(headerIdx);
        String[] read = columns.header.clone();
        read[columns.debit] = READ_DEBIT_AS;
        read[columns.credit] = READ_CREDIT_AS;
        return read;
    }

    /** The file's rows, each transaction moved back under its own headings where a comma in its narration
     *  had pushed it on. The rows as they are, unless the "DR" and "CR" columns hold amounts. */
    static List<String[]> rowsToRead(List<String[]> rows, int headerIdx) {
        DrCrAmountColumns columns = in(rows, headerIdx);
        if (columns == null) return rows;
        List<String[]> read = new ArrayList<>(rows);
        for (int i = headerIdx + 1; i < read.size(); i++) read.set(i, columns.inPlace(read.get(i)));
        return read;
    }

    /** Whether any row under {@code headerIdx} has a date in one of that header's date columns. */
    static boolean hasDatedRowUnder(List<String[]> rows, int headerIdx) {
        for (int i = headerIdx + 1; i < rows.size(); i++) {
            if (isDated(rows.get(headerIdx), rows.get(i))) return true;
        }
        return false;
    }

    /** The table row {@code headerIdx} heads, or null when its "DR" and "CR" do not hold amounts. */
    private static DrCrAmountColumns in(List<String[]> rows, int headerIdx) {
        String[] header = rows.get(headerIdx);
        int debit = onlyColumnHeaded("dr", header);
        int credit = onlyColumnHeaded("cr", header);
        if (debit < 0 || credit < 0 || !CsvParser.hasDateHeading(header) || CsvParser.hasAmountHeading(header)) {
            return null;
        }
        DrCrAmountColumns columns = new DrCrAmountColumns(header, debit, credit);

        int amounts = 0;
        int others = 0;
        for (int i = headerIdx + 1; i < rows.size(); i++) {
            if (!isDated(header, rows.get(i))) continue;
            // As printed unless the row runs past the table: a marker beside an amount is evidence too.
            String[] cells = columns.extraCells(rows.get(i)) > 0 ? columns.inPlace(rows.get(i)) : rows.get(i);
            for (int column : new int[] {debit, credit}) {
                String cell = cellAt(cells, column);
                if (isUnused(cell)) continue;
                if (DIRECTION_MARKERS.contains(CsvParser.normalizeHeaderCell(cell))) return null;
                if (CsvParser.parseNumeric(cell) != null) amounts++;
                else others++;
            }
        }
        return amounts >= others ? columns : null;
    }

    private String[] inPlace(String[] cells) {
        if (!isDated(header, cells)) return cells;
        int extra = extraCells(cells);
        boolean wordsBesideAnAmount = isWords(cells, debit) && isAmount(cells, credit)
                || isAmount(cells, debit) && isWords(cells, credit);
        if (extra == 0 && !wordsBesideAnAmount) return cells;

        String[] only = null;
        for (int commas = 0; commas <= (narration < 0 ? 0 : extra); commas++) {
            String[] reading = withCommasInNarration(cells, commas);
            if (!isOnePayment(reading)) continue;
            if (only != null) return unplaced(cells);
            only = reading;
        }
        return only != null ? only : unplaced(cells);
    }

    /** How far past the table's last column the row has something printed. */
    private int extraCells(String[] cells) {
        int last = cells.length;
        while (last > width && cellAt(cells, last - 1).isBlank()) last--;
        return Math.max(0, last - width);
    }

    private String[] withCommasInNarration(String[] cells, int commas) {
        if (commas == 0) return cells;
        List<String> read = new ArrayList<>(Arrays.asList(cells));
        List<String> parts = read.subList(narration, narration + commas + 1);
        String joined = String.join(",", parts);
        parts.clear();
        read.add(narration, joined);
        return read.toArray(String[]::new);
    }

    /** Money on one side, nothing on the other, and a balance if the table prints one. */
    private boolean isOnePayment(String[] cells) {
        return (isAmount(cells, debit) && isNothing(cells, credit) || isNothing(cells, debit) && isAmount(cells, credit))
                && (balance < 0 || CsvParser.parseNumeric(cellAt(cells, balance)) != null);
    }

    /** The row with everything after its narration shown as an amount that cannot be read, which is how a
     *  damaged amount is reported and holds the file. */
    private String[] unplaced(String[] cells) {
        int from = narration >= 0 ? narration + 1 : Math.min(debit, credit);
        String[] read = new String[header.length];
        Arrays.fill(read, "");
        System.arraycopy(cells, 0, read, 0, from);
        read[debit] = String.join(UNPLACED_SEPARATOR, Arrays.asList(cells).subList(from, cells.length));
        return read;
    }

    private static boolean isAmount(String[] cells, int column) {
        var value = CsvParser.parseNumeric(cellAt(cells, column));
        return value != null && value.signum() != 0;
    }

    private static boolean isNothing(String[] cells, int column) {
        var value = CsvParser.parseNumeric(cellAt(cells, column));
        return value != null ? value.signum() == 0 : isUnused(cellAt(cells, column));
    }

    private static boolean isWords(String[] cells, int column) {
        return !isUnused(cellAt(cells, column)) && CsvParser.parseNumeric(cellAt(cells, column)) == null;
    }

    /** Blank, or a dash printed for "nothing here". */
    private static boolean isUnused(String cell) {
        return cell.chars().noneMatch(Character::isLetterOrDigit);
    }

    /** The column headed {@code name}, or -1 when there is none or more than one. */
    private static int onlyColumnHeaded(String name, String[] header) {
        int found = -1;
        for (int c = 0; c < header.length; c++) {
            if (!name.equals(CsvParser.normalizeHeaderCell(header[c]))) continue;
            if (found >= 0) return -1;
            found = c;
        }
        return found;
    }

    /** Read either way round: which order the file's dates are in is decided only once its table has
     *  been found ({@link CsvDateOrder}). */
    private static boolean isDated(String[] header, String[] cells) {
        for (int c = 0; c < header.length; c++) {
            if (!CsvParser.isDateHeading(header[c])) continue;
            String cell = cellAt(cells, c);
            if (CsvParser.parseDate(cell, CsvDateOrder.Order.DAY_FIRST) != null
                    || CsvParser.parseDate(cell, CsvDateOrder.Order.MONTH_FIRST) != null) return true;
        }
        return false;
    }

    private static String cellAt(String[] cells, int column) {
        return column < cells.length && cells[column] != null ? cells[column] : "";
    }
}
