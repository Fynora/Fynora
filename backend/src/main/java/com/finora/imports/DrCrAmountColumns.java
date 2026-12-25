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
 * words over these columns. A comma in a transaction's own narration does the same, so a row that runs
 * past the table is judged once it has been put back ({@link CommaMovedRows}).
 *
 * <p>The columns are then read under "DR Amount" and "CR Amount", headings every reader of a row already
 * knows, so that this decision is made in one place.
 */
final class DrCrAmountColumns {

    private static final String READ_DEBIT_AS = "DR Amount";
    private static final String READ_CREDIT_AS = "CR Amount";

    private static final Set<String> DIRECTION_MARKERS = Set.of("dr", "cr", "d", "c", "debit", "credit");

    private final String[] header;
    private final int debit;
    private final int credit;

    private DrCrAmountColumns(String[] header, int debit, int credit) {
        this.header = header;
        this.debit = debit;
        this.credit = credit;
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

    /** Whether any row under {@code headerIdx} has a date in one of that header's date columns. */
    static boolean hasDatedRowUnder(List<String[]> rows, int headerIdx) {
        for (int i = headerIdx + 1; i < rows.size(); i++) {
            if (CommaMovedRows.isDated(rows.get(headerIdx), rows.get(i))) return true;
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
        CommaMovedRows table = new CommaMovedRows(header, debit, credit);
        List<String[]> putBack = table.putBack(rows, headerIdx);

        int amounts = 0;
        int others = 0;
        for (int i = headerIdx + 1; i < rows.size(); i++) {
            if (!CommaMovedRows.isDated(header, rows.get(i))) continue;
            // As printed unless the row runs past the table: a marker beside an amount is evidence too.
            String[] cells = table.cellsPastTheTable(rows.get(i)) > 0 ? putBack.get(i) : rows.get(i);
            for (int column : new int[] {debit, credit}) {
                String cell = CommaMovedRows.cellAt(cells, column);
                if (CommaMovedRows.isUnused(cell)) continue;
                if (DIRECTION_MARKERS.contains(CsvParser.normalizeHeaderCell(cell))) return null;
                if (CsvParser.parseNumeric(cell) != null) amounts++;
                else others++;
            }
        }
        return amounts >= others ? new DrCrAmountColumns(header, debit, credit) : null;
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
}
