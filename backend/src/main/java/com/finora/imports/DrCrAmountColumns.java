package com.finora.imports;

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
 * <p>The columns are then read under "DR Amount" and "CR Amount", headings every reader of a row already
 * knows, so that this decision is made in one place.
 */
final class DrCrAmountColumns {

    private static final String READ_DEBIT_AS = "DR Amount";
    private static final String READ_CREDIT_AS = "CR Amount";

    private static final Set<String> DIRECTION_MARKERS = Set.of("dr", "cr", "d", "c", "debit", "credit");

    private DrCrAmountColumns() {}

    /** Whether row {@code headerIdx} heads a table whose "DR" and "CR" columns hold amounts. */
    static boolean areAmountsIn(List<String[]> rows, int headerIdx) {
        String[] header = rows.get(headerIdx);
        int debit = onlyColumnHeaded("dr", header);
        int credit = onlyColumnHeaded("cr", header);
        int date = CsvParser.dateColumnIn(header);
        if (debit < 0 || credit < 0 || date < 0 || CsvParser.hasAmountHeading(header)) return false;

        int amounts = 0;
        int others = 0;
        for (int i = headerIdx + 1; i < rows.size(); i++) {
            String[] cells = rows.get(i);
            if (!isDate(cellAt(cells, date))) continue;
            for (int column : new int[] {debit, credit}) {
                String cell = cellAt(cells, column);
                if (cell.isBlank()) continue;
                if (DIRECTION_MARKERS.contains(CsvParser.normalizeHeaderCell(cell))) return false;
                if (CsvParser.parseNumeric(cell) != null) amounts++;
                else others++;
            }
        }
        return amounts >= others;
    }

    /** The table's headings as its rows are to be read: the header row itself, unless its "DR" and "CR"
     *  columns hold amounts. */
    static String[] headingsToRead(List<String[]> rows, int headerIdx) {
        String[] header = rows.get(headerIdx);
        if (!areAmountsIn(rows, headerIdx)) return header;
        String[] read = header.clone();
        read[onlyColumnHeaded("dr", header)] = READ_DEBIT_AS;
        read[onlyColumnHeaded("cr", header)] = READ_CREDIT_AS;
        return read;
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
    private static boolean isDate(String cell) {
        return CsvParser.parseDate(cell, CsvDateOrder.Order.DAY_FIRST) != null
                || CsvParser.parseDate(cell, CsvDateOrder.Order.MONTH_FIRST) != null;
    }

    private static String cellAt(String[] cells, int column) {
        return column < cells.length && cells[column] != null ? cells[column] : "";
    }
}
