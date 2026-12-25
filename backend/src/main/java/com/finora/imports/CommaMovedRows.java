package com.finora.imports;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.Pattern;
import java.util.stream.IntStream;
import java.util.stream.Stream;

/**
 * Puts back the CSV rows that a comma in an unquoted narration had pushed on, in a table with one
 * column for money out and one for money in, or with a single amount column.
 *
 * <p>"SHOP, CITY" fills two cells, so every later cell of its row stands one column too far to the
 * right: a payment's amount lands under the money-in heading and its balance under whatever follows the
 * balance, where nothing reads it. When that was the last row, no later balance contradicted it and the
 * payment was confirmed as money received.
 *
 * <p>With a single amount column the amount read is a piece of the narration. "SHOP NO,12,75.00,CR,9325.00" is 12
 * paid under "Amount", with 75.00 under "Type" and "CR" under the balance. {@link MoneyColumns} says what a
 * payment looks like in each kind of table.
 *
 * <p>A row is therefore read each way a number of commas could have moved it. A reading counts only if it
 * has one payment's money where the table prints it, and a balance when the table prints one. Then, in order:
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
 * <p>A balance printed to the left of the narration is not moved with the amounts. It says which reading is
 * right when the row before it is there, and nothing about the oldest row, where only a cell more than the
 * other rows have, blank or not, tells that the row was moved.
 *
 * <p>What this cannot tell: a row with no balance beside it to check against, whose narration ends in a
 * number or a dash and whose last cells the bank left out or damaged. "SHOP NO,12,,75,9325" is then 12
 * paid as much as 75 received, and is read as printed. The same goes for the oldest row of a table with the
 * balance on the left, when the bank ends each row at its last value and the narration ends in a comma.
 * With a single amount column, so does a file's only payment without its balance: "SHOP NO,12,4928 Dr" under
 * "Narration, Amount, Balance" is 12 paid with 4928 overdrawn as much as 4928 paid.
 *
 * <p>Only dated rows are looked at. The notes under a table have commas in them too, and are not payments.
 */
final class CommaMovedRows {

    private static final Set<String> MONEY_IN = Set.of(TransactionNormalizer.CREDIT_HINTS);
    /** The one heading that does not say which way its money went. */
    private static final String EITHER_WAY = "amount";
    private static final Set<String> AMOUNTS = Set.of(TransactionNormalizer.TRANSACTION_AMOUNT_HINTS);
    static final Set<String> NARRATIONS = Set.of(TransactionNormalizer.DESCRIPTION_HINTS);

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

    /** "500.00", "500.00 Dr": what follows the last comma of an amount. */
    private static final Pattern LAST_OF_AN_AMOUNT = Pattern.compile("\\d{3}(\\.\\d+)?(\\s*[A-Za-z.]+)?");

    /** "001", which parses as a number but is a branch or a reference, never money. */
    static final Pattern A_CODE = Pattern.compile("0\\d+");

    private static final Pattern NOTHING_HERE = Pattern.compile("n\\.?/?a\\.?|nil|none|null", Pattern.CASE_INSENSITIVE);

    /** A row read as though {@code commas} commas had been in its narration. {@code moved} is negative for
     *  money out and zero for a row that only states a balance; {@code balance} is null when the table
     *  prints none. */
    private record Reading(int commas, BigDecimal moved, BigDecimal balance) {}

    private final String[] header;
    private final boolean[] dateColumns;
    private final MoneyColumns money;
    private final boolean oneAmount;
    /** -1 when the table has none. */
    private final int balance;
    /** The narration to the left of both amounts, the column a stray comma is in; -1 when there is none. */
    private final int narration;
    /** Whether commas can have moved the amounts at all: not when the narration is to the right of them. */
    private final boolean canMove;
    /** Whether the balance is to the left of the narration, where no comma in it can move it. */
    private final boolean balanceStays;
    /** Whether two cells alike may be one balance printed twice, as under "Balance, Available Balance". */
    private final boolean mayRestateItsBalance;
    /** How many columns the table has: a comma after the last heading does not make another. */
    private final int headedColumns;

    CommaMovedRows(String[] header, int debit, int credit) {
        this(header, new MoneyColumns.TwoSides(debit, credit));
    }

    private CommaMovedRows(String[] header, MoneyColumns money) {
        this.header = header;
        this.dateColumns = dateColumns(header);
        this.money = money;
        this.oneAmount = money instanceof MoneyColumns.OneAmount;
        int balanceColumn = -1;
        int narrationColumn = -1;
        boolean narrationIsRightOfTheAmounts = false;
        int columns = 0;
        for (int c = 0; c < header.length; c++) {
            String heading = CsvParser.normalizeHeaderCell(header[c]);
            if (balanceColumn < 0 && BalanceColumns.isBalanceHeading(heading)) balanceColumn = c;
            if (NARRATIONS.contains(heading)) {
                if (c > money.leftmost()) narrationIsRightOfTheAmounts = true;
                else if (narrationColumn < 0) narrationColumn = c;
            }
            if (!cellAt(header, c).isBlank()) columns = c + 1;
        }
        this.balance = balanceColumn;
        this.narration = narrationColumn;
        this.canMove = narrationColumn >= 0 || !narrationIsRightOfTheAmounts;
        this.balanceStays = balanceColumn >= 0
                && balanceColumn < (narrationColumn >= 0 ? narrationColumn : money.leftmost());
        this.mayRestateItsBalance = !oneAmount
                || CsvParser.normalizeHeaderCell(cellAt(header, balanceColumn + 1)).contains("balance");
        this.headedColumns = columns;
    }

    /** The file's rows, each payment back under its own headings. The rows as they are, unless
     *  {@code headings} has a single amount column, or exactly one for money out and one for money in. */
    static List<String[]> putBack(String[] headings, List<String[]> rows, int headerIdx) {
        List<Integer> amounts = IntStream.range(0, headings.length)
                .filter(c -> AMOUNTS.contains(CsvParser.normalizeHeaderCell(headings[c]))).boxed().toList();
        if (amounts.size() == 1) {
            MoneyColumns only = MoneyColumns.OneAmount.of(headings, amounts.getFirst(), rows, headerIdx);
            return new CommaMovedRows(headings, only).putBack(rows, headerIdx);
        }
        int moneyOut = -1;
        int moneyIn = -1;
        for (int c : amounts) {
            String heading = CsvParser.normalizeHeaderCell(headings[c]);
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
            if (isDated(dateColumns, rows.get(i))) dated.add(i);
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
        List<List<Reading>> readings = payments.stream().map(this::readingsOf).toList();
        int[] commas = commasIn(payments, readings, headedColumns);

        int fewest = payments.stream().filter(this::showsTheLength).mapToInt(this::cellsPastTheTable).min().orElse(0);
        if (fewest == 0) return commas;
        boolean asPrinted = false;
        for (int p = 0; p < commas.length; p++) {
            if (cellsPastTheTable(payments.get(p)) > fewest || !showsTheLength(payments.get(p))) continue;
            if (commas[p] > 0) return commas;
            asPrinted |= commas[p] == 0;
        }
        return asPrinted ? commasIn(payments, readings, headedColumns + fewest) : commas;
    }

    private int[] commasIn(List<String[]> payments, List<List<Reading>> readings, int columns) {
        // The only row there is cannot show whether every row ends in a comma.
        int cellsInAnyRow = payments.size() == 1 ? header.length : payments.stream().filter(this::showsTheLength).mapToInt(c -> c.length).min().orElse(0);
        int[] commas = commasIn(payments, readings, columns, cellsInAnyRow);
        // Every row may have been moved: a row now read with a comma had one cell fewer without it.
        int cellsUnmoved = cellsInAnyRow;
        for (int p = 0; p < commas.length; p++) {
            if (showsTheLength(payments.get(p))) cellsUnmoved = Math.min(cellsUnmoved, payments.get(p).length - Math.max(0, commas[p]));
        }
        return cellsUnmoved < cellsInAnyRow ? commasIn(payments, readings, columns, cellsUnmoved) : commas;
    }

    /** Whether the row shows how long the table's rows are: an opening balance row may end sooner than the payments. */
    private boolean showsTheLength(String[] cells) {
        return !oneAmount || !money.isNone(cells);
    }

    private int[] commasIn(List<String[]> payments, List<List<Reading>> readings, int columns, int cellsInAnyRow) {
        int[] commas = new int[payments.size()];
        int unlikeTheOthers = onlyRowThatPrintsItsUnusedCell(payments);
        for (int p = 0; p < commas.length; p++) {
            List<List<Reading>> besideRows = new ArrayList<>();
            if (p > 0) besideRows.add(readings.get(p - 1));
            if (p + 1 < commas.length) besideRows.add(readings.get(p + 1));
            String[] cells = payments.get(p);
            // The amounts may be the last columns here, and the one pushed past the end the blank one.
            int extra = balanceStays && canMove ? cells.length - Math.max(columns, cellsInAnyRow) : 0;
            extra = Math.max(extra, Math.max(0, printedLength(cells) - columns));
            int longerThanAnyRow = cells.length - Math.max(header.length, cellsInAnyRow);
            if (p == unlikeTheOthers && extra == 0 && readings.get(p).stream().noneMatch(r -> isProvenBeside(r, besideRows))
                    && (balanceStays || number(cellAt(cells, balance)) == null)) {
                commas[p] = UNPLACED;
                continue;
            }
            commas[p] = commasIn(cells, extra, longerThanAnyRow, columns > headedColumns, readings.get(p), besideRows);
        }
        return commas;
    }

    private int commasIn(String[] cells, int extra, int longerThanAnyRow, boolean extraCellInEveryRow, List<Reading> readings,
                         List<List<Reading>> besideRows) {
        List<Reading> beside = besideRows.stream().flatMap(List::stream).toList();
        Reading asPrinted = readings.isEmpty() || readings.getFirst().commas() > 0 ? null : readings.getFirst();
        boolean isPaymentAsPrinted = asPrinted != null && asPrinted.moved().signum() != 0;
        if (isPaymentAsPrinted && beside.isEmpty() && !extraCellInEveryRow && mayBeAReference(cells, asPrinted)) return UNPLACED;
        // A balance that stays is the same in every reading, so whether a row starts from it is known already. That
        // row comes after this one, and says nothing about this one's amount, though two equal payments in a row
        // would look as if it did.
        List<Reading> before = !balanceStays || readings.isEmpty() ? beside : besideRows.stream()
                .filter(row -> row.stream().noneMatch(b -> follows(readings.getFirst(), b))).flatMap(List::stream).toList();
        boolean fitsAsPrinted = asPrinted != null && before.stream().anyMatch(b -> follows(b, asPrinted));
        if (balanceStays && isPaymentAsPrinted && !fitsAsPrinted) {
            Reading fits = onlyOne(readings, r -> before.stream().anyMatch(b -> follows(b, r)));
            if (fits != null) return placeable(fits.commas());
            if (extraCellInEveryRow && readings.size() > 1) return UNPLACED;
        }
        if (extra == 0 && isPaymentAsPrinted) {
            if (!fitsAsPrinted && money.isOutOfPlace(cells, balance)) return UNPLACED;
            return beside.isEmpty() && !extraCellInEveryRow && readings.stream().anyMatch(this::isAsGoodAsPrinted) ? UNPLACED : 0;
        }

        Reading proven = onlyOne(readings, r -> before.stream().anyMatch(b -> follows(b, r)));
        // Money past the table's end is not a balance restated, though a wrong reading of the row beside may say so.
        if (proven != null && proven.moved().signum() == 0 && extra > 0 && readings.size() > 1) proven = null;
        if (proven == null && !balanceStays) {
            // The next row starting from this one's balance says nothing about this one's amount, so an amount
            // that may be damaged must not pass for a part of the narration on that alone. The row's extra
            // cells say it was moved.
            proven = onlyOne(readings, r -> beside.stream().anyMatch(b -> follows(r, b)));
            if (proven != null && proven.commas() > extra && mayHaveADamagedAmount(cells, proven.commas())) proven = null;
            // Nor does it tell "RENT,1" and 500.00 from an unquoted 1,500.00.
            if (proven != null && oneAmount && mayBeTheEndOfAnAmount(cells, proven.commas())) return UNPLACED;
        }
        if (proven != null) return placeable(proven.commas());

        boolean moneyAsPrinted = money.isIn(cells, 0);
        if (extra == 0) {
            // A row without its balance, whose only sign of having been moved is a blank cell more than the others have.
            boolean restatesABalance = asPrinted != null && (fitsAsPrinted || beside.stream().anyMatch(b -> follows(asPrinted, b)));
            if (!restatesABalance && (hasMoneyWithSomeCommas(cells, longerThanAnyRow)
                    || asPrinted != null && money.isOutOfPlace(cells, balance))) return UNPLACED;
            if (asPrinted != null || !money.isOutOfPlace(cells, balance)) return 0;
            // An amount beside words may still be a payment with a remark in the unused column: when its own balance
            // is where it should be or, in a table without balances, no blank cell was pushed past the end.
            boolean nothingPushed = balance >= 0 ? isAmount(cells, balance) : cells.length <= headedColumns;
            return readings.isEmpty() && nothingPushed ? 0 : UNPLACED;
        }
        List<Reading> likely = readings.stream().filter(r -> r.commas() <= extra).toList();
        boolean mayBeDamaged = mayHaveADamagedAmount(cells, extra);
        if (likely.size() == 1 && isPaymentAsPrinted) {
            return balanceStays && mayBeDamaged || hasDamagedMoneyFurtherOn(cells, extra) || hasMoneyBesideADamagedBalance(cells, extra) ? UNPLACED : 0;
        }
        if (likely.size() == 1 && asPrinted == null) {
            int commas = likely.getFirst().commas();
            // Rows beside it that print their balances speak against it, for it fits neither. A balance that
            // stays where it is may still be the one the next row starts from, as the oldest row's is.
            boolean contradicted = moneyAsPrinted || !beside.isEmpty()
                    && !(balanceStays && beside.stream().anyMatch(b -> follows(likely.getFirst(), b)));
            boolean doubtful = beside.isEmpty() && mayBeAReference(cells, likely.getFirst());
            return contradicted || doubtful || mayBeDamaged || splitsANumber(cells, commas) ? UNPLACED : placeable(commas);
        }
        if (likely.size() > 1 || mayBeDamaged) return UNPLACED;
        // No payment here has everything, as when the bank left the balance out. Kept as printed only if no
        // comma could have put this money where it is.
        if (readings.stream().anyMatch(r -> r.commas() > 0)) return UNPLACED;
        if (hasMoneyWithSomeCommas(cells, Math.max(extra, longerThanAnyRow))) return UNPLACED;
        return (moneyAsPrinted || money.isNone(cells)) && !money.isOutOfPlace(cells, balance) ? 0 : UNPLACED;
    }

    /** For a row with no balance beside it to check against. In whole rupees the other balance could be a code,
     *  which most tables print there; under "Available Balance" it belongs where it is. */
    private boolean isAsGoodAsPrinted(Reading other) {
        return !balanceStays && other.commas() > 0 && other.balance() != null && other.balance().scale() > 0
                && !CsvParser.normalizeHeaderCell(cellAt(header, balance + other.commas())).contains("balance");
    }

    /** Whether a balance beside it says which way {@code read}'s money went. */
    private static boolean isProvenBeside(Reading read, List<List<Reading>> besideRows) {
        return besideRows.stream().filter(row -> row.stream().noneMatch(b -> follows(read, b)))
                .flatMap(List::stream).anyMatch(b -> follows(b, read));
    }

    /** The one row with a dash or a zero before its amount where every other payment has a blank: "PAID,-,75.00"
     *  among rows like "REFUND,,250.00", in a file whose rows end at their last value. -1 when there is none. */
    private int onlyRowThatPrintsItsUnusedCell(List<String[]> payments) {
        int only = -1;
        int blank = 0;
        for (int p = 0; canMove && !oneAmount && p < payments.size(); p++) {
            String[] cells = payments.get(p);
            if (!money.isIn(cells, 0)) continue;
            int unused = money.unusedColumn(cells);
            if (cellAt(cells, unused).isBlank()) blank++;
            else if (only >= 0 || unused != money.leftmost()) return -1;
            else only = p;
        }
        return blank > 0 ? only : -1;
    }

    /** Whether some number of commas gives a payment whose amount is there and cannot be read. */
    private boolean hasDamagedMoneyFurtherOn(String[] cells, int mostCommas) {
        for (int commas = 1; oneAmount && canMove && balance >= 0 && commas <= Math.min(mostCommas, MOST_COMMAS); commas++) {
            if (money.isDamaged(cells, commas) && isAmount(cells, balanceWith(commas)) && !readsACode(cells, commas)) return true;
        }
        return false;
    }

    /** Whether some number of commas gives a payment whose balance is there and cannot be read. */
    private boolean hasMoneyBesideADamagedBalance(String[] cells, int mostCommas) {
        for (int commas = 1; oneAmount && canMove && balance >= 0 && commas <= Math.min(mostCommas, MOST_COMMAS); commas++) {
            if (money.isIn(cells, commas) && !readsACode(cells, commas) && isDamaged(cells, balanceWith(commas))) return true;
        }
        return false;
    }

    private boolean hasMoneyWithSomeCommas(String[] cells, int mostCommas) {
        for (int commas = 1; canMove && commas <= Math.min(mostCommas, MOST_COMMAS); commas++) {
            if (money.isIn(cells, commas) && !readsACode(cells, commas)) return true;
        }
        return false;
    }

    /** For the only row there is, with a cell more than the table: whether the amount this reading gives is written
     *  as no amount beside its balance is, "000123" or "123" beside "350.00". The balance may then be the amount,
     *  moved, and the bank may have left the balance out. */
    private boolean mayBeAReference(String[] cells, Reading read) {
        String amount = cellAt(cells, money.amountColumn(cells, read.commas())).trim();
        return canMove && cells.length > header.length && read.balance() != null
                && (A_CODE.matcher(amount).matches() || read.moved().scale() <= 0 && read.balance().scale() > 0);
    }

    private int placeable(int commas) {
        return commas > 0 && narration < 0 ? UNPLACED : commas;
    }

    private List<Reading> readingsOf(String[] cells) {
        int most = !canMove ? 0 : balance < 0 ? cellsPastTheTable(cells)
                : printedLength(cells) - 1 - (balanceStays ? money.leftmost() : balance);
        List<Reading> readings = new ArrayList<>();
        for (int commas = 0; commas <= Math.clamp(most, 0, MOST_COMMAS); commas++) {
            BigDecimal left = balance < 0 ? null : money.signed(cells, commas, number(cellAt(cells, balanceWith(commas))));
            if (balance >= 0 && left == null || commas > 0 && readsACode(cells, commas)) continue;
            if (money.isIn(cells, commas)) {
                BigDecimal moved = money.moved(cells, commas);
                // Two balances side by side, as "Balance, Available Balance", are not a payment.
                if (commas > 0 && left != null && !balanceStays && mayRestateItsBalance && moved.abs().compareTo(left.abs()) == 0) continue;
                readings.add(new Reading(commas, moved, left));
            } else if (commas == 0 && left != null && money.isNone(cells)) {
                readings.add(new Reading(0, BigDecimal.ZERO, left));
            }
        }
        return readings;
    }

    private int balanceWith(int commas) {
        return balanceStays ? balance : balance + commas;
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
        int from = narration >= 0 ? narration + 1 : money.leftmost();
        String[] read = new String[header.length];
        Arrays.fill(read, "");
        System.arraycopy(cells, 0, read, 0, from);
        for (int c = from; c < header.length; c++) {
            if (dateColumns[c] && isDate(cellAt(cells, c))) read[c] = cells[c];
        }
        read[money.reportedUnder()] = String.join(UNPLACED_SEPARATOR, Arrays.asList(cells).subList(from, cells.length));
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

    /** Whether the amount read with {@code commas} commas could be all but the start of one: "500.00" after "RENT,1". */
    private boolean mayBeTheEndOfAnAmount(String[] cells, int commas) {
        int amount = money.amountColumn(cells, commas);
        return commas > 0 && BEFORE_A_THOUSANDS_COMMA.matcher(cellAt(cells, amount - 1).trim()).matches()
                && LAST_OF_AN_AMOUNT.matcher(cellAt(cells, amount).trim()).matches();
    }

    /** Whether {@code commas} commas would make money of a branch's code. */
    private boolean readsACode(String[] cells, int commas) {
        return Stream.concat(money.columns().stream().map(c -> c + commas), Stream.of(balance < 0 ? -1 : balanceWith(commas)))
                .anyMatch(column -> A_CODE.matcher(cellAt(cells, column).trim()).matches());
    }

    /** Whether some number of commas, or none, leaves a balance in its place, nothing on one side and a value
     *  with digits that is no amount on the other: "7S.00", which must not pass for a part of the narration. */
    private boolean mayHaveADamagedAmount(String[] cells, int mostCommas) {
        for (int commas = 0; balance >= 0 && commas <= (canMove ? mostCommas : 0); commas++) {
            String left = cellAt(cells, balanceWith(commas)).trim();
            if (number(left) == null || A_CODE.matcher(left).matches()) continue;
            if (money.isDamaged(cells, commas)) return true;
        }
        return false;
    }

    /** Asked only of cells with a digit: this is called many times for every row, mostly on words. */
    static BigDecimal number(String cell) {
        return cell.chars().anyMatch(Character::isDigit) ? CsvParser.parseNumeric(cell) : null;
    }

    static boolean isDamaged(String[] cells, int column) {
        String cell = cellAt(cells, column);
        return isWords(cells, column) && cell.chars().anyMatch(Character::isDigit) && !isDate(cell);
    }

    /** Without its sign, as the amount is staged: the heading says which way the money went. */
    static BigDecimal amountAt(String[] cells, int column) {
        return number(cellAt(cells, column)).abs();
    }

    static boolean isAmount(String[] cells, int column) {
        BigDecimal value = number(cellAt(cells, column));
        return value != null && value.signum() != 0;
    }

    static boolean isNothing(String[] cells, int column) {
        BigDecimal value = number(cellAt(cells, column));
        return value != null ? value.signum() == 0 : isUnused(cellAt(cells, column));
    }

    static boolean isWords(String[] cells, int column) {
        return !isUnused(cellAt(cells, column)) && number(cellAt(cells, column)) == null;
    }

    /** Blank, or what a bank prints for "nothing here": a dash, "NA" or "Nil". */
    static boolean isUnused(String cell) {
        return cell.chars().noneMatch(Character::isLetterOrDigit) || NOTHING_HERE.matcher(cell.trim()).matches();
    }

    /** Whether the row has a date under one of the header's date headings. */
    static boolean isDated(String[] header, String[] cells) {
        return isDated(dateColumns(header), cells);
    }

    /** As above, for a caller with many rows: reading a heading costs more than reading a cell. */
    static boolean isDated(boolean[] dateColumns, String[] cells) {
        for (int c = 0; c < dateColumns.length; c++) {
            if (dateColumns[c] && isDate(cellAt(cells, c))) return true;
        }
        return false;
    }

    static boolean[] dateColumns(String[] header) {
        boolean[] dateColumns = new boolean[header.length];
        for (int c = 0; c < header.length; c++) dateColumns[c] = CsvParser.isDateHeading(header[c]);
        return dateColumns;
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
