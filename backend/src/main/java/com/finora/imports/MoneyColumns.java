package com.finora.imports;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.IntStream;

import static com.finora.imports.CommaMovedRows.A_CODE;
import static com.finora.imports.CommaMovedRows.NARRATIONS;
import static com.finora.imports.CommaMovedRows.amountAt;
import static com.finora.imports.CommaMovedRows.cellAt;
import static com.finora.imports.CommaMovedRows.isAmount;
import static com.finora.imports.CommaMovedRows.isDated;
import static com.finora.imports.CommaMovedRows.isNothing;
import static com.finora.imports.CommaMovedRows.isUnused;
import static com.finora.imports.CommaMovedRows.isWords;
import static com.finora.imports.CommaMovedRows.number;

/** Where a table prints a payment's money and which way it went, for {@link CommaMovedRows}. {@code commas} is how
 *  many commas in the narration the row is read with. */
sealed interface MoneyColumns {

    /** "S4.00", "7S.00": the paise of an amount, in a cell that is not one. */
    Pattern DAMAGED_MONEY = Pattern.compile("\\.\\d{2}(?!\\d)");

    Pattern DIGIT = Pattern.compile("\\d");

    /** The first column that a comma in the narration moves. */
    int leftmost();
    /** The amount columns as headed. */
    List<Integer> columns();
    /** The column that holds the row's amount. */
    int amountColumn(String[] cells, int commas);
    /** The heading an unplaced row is reported under. */
    int reportedUnder();
    /** Whether the cells are those of one payment. */
    boolean isIn(String[] cells, int commas);
    /** The payment, negative for money out. */
    BigDecimal moved(String[] cells, int commas);
    /** Whether the row, as printed, states no payment. */
    boolean isNone(String[] cells);
    /** Whether the cells are those of one payment whose amount has digits and cannot be read. */
    boolean isDamaged(String[] cells, int commas);
    /** Whether the row, as printed, has an amount beside something that does not belong there. */
    boolean isOutOfPlace(String[] cells, int balance);
    /** The amount column the row, as printed, leaves empty; -1 when there is no second one. */
    int unusedColumn(String[] cells);
    /** The balance with the sign its own marker column gives it. */
    BigDecimal signed(String[] cells, int commas, BigDecimal balance);

    /** One column for money out and one for money in, of which a payment fills one. */
    record TwoSides(int debit, int credit) implements MoneyColumns {
        @Override public int leftmost() { return Math.min(debit, credit); }
        @Override public List<Integer> columns() { return List.of(debit, credit); }
        @Override public int reportedUnder() { return debit; }

        @Override public int amountColumn(String[] cells, int commas) {
            return (isAmount(cells, debit + commas) ? debit : credit) + commas;
        }

        @Override public boolean isIn(String[] cells, int commas) {
            int out = debit + commas;
            int in = credit + commas;
            return isAmount(cells, out) && isNothing(cells, in) || isNothing(cells, out) && isAmount(cells, in);
        }

        @Override public BigDecimal moved(String[] cells, int commas) {
            BigDecimal amount = amountAt(cells, amountColumn(cells, commas));
            return isAmount(cells, debit + commas) ? amount.negate() : amount;
        }

        @Override public boolean isNone(String[] cells) { return isNothing(cells, debit) && isNothing(cells, credit); }

        @Override public boolean isDamaged(String[] cells, int commas) {
            int out = debit + commas;
            int in = credit + commas;
            return CommaMovedRows.isDamaged(cells, out) && isNothing(cells, in) || isNothing(cells, out) && CommaMovedRows.isDamaged(cells, in);
        }

        @Override public boolean isOutOfPlace(String[] cells, int balance) {
            return isWords(cells, debit) && isAmount(cells, credit) || isAmount(cells, debit) && isWords(cells, credit);
        }

        @Override public int unusedColumn(String[] cells) { return isAmount(cells, debit) ? credit : debit; }
        @Override public BigDecimal signed(String[] cells, int commas, BigDecimal balance) { return balance; }
    }

    /**
     * One amount column. Which way the money went is said by a column of its own ("Type", "Dr/Cr"), by the amount
     * ("75.00 Cr", "+75.00"), or by nothing, and is read here as the row itself will be read.
     *
     * @param narration the narration to the left of the amount, or -1: a comma in it moves only what is right of it
     * @param types the columns {@link TransactionNormalizer#statedDirection} reads
     * @param statingTypes those that say which way the money went in this file, and not "UPI" or "NEFT"
     * @param otherMoney columns past the amount where most rows have money too, as charges or a second balance
     * @param balanceMarker the balance's own "Dr / Cr" column, or -1
     * @param balancesAreSigned whether most balances are printed as "9000.00 Cr"
     * @param directions which payments were money in, by what their cells say: a file has few that differ
     */
    record OneAmount(String[] header, int amount, int narration, List<Integer> types, Set<Integer> statingTypes,
                     Set<Integer> otherMoney, int balanceMarker, boolean balancesAreSigned,
                     Map<List<String>, Boolean> directions) implements MoneyColumns {

        static OneAmount of(String[] header, int amount, List<String[]> allRows, int headerIdx) {
            boolean[] dateColumns = CommaMovedRows.dateColumns(header);
            List<String[]> rows = allRows.subList(headerIdx + 1, allRows.size()).stream().filter(cells -> isDated(dateColumns, cells)).toList();
            int narration = -1;
            int balanceMarker = -1;
            List<Integer> types = new ArrayList<>();
            for (int c = 0; c < header.length; c++) {
                if (CsvParser.isRepeatedBalanceDirectionColumn(header, c)) balanceMarker = c;
                else if (TransactionNormalizer.isDirectionHeading(header[c])) types.add(c);
                if (narration < 0 && c < amount && NARRATIONS.contains(CsvParser.normalizeHeaderCell(header[c]))) narration = c;
            }
            Set<Integer> statingTypes = new HashSet<>();
            for (int type : types) {
                int directions = 0;
                int otherWords = 0;
                for (String[] cells : rows) {
                    if (statesADirection(cellAt(cells, type))) directions++;
                    else if (isWords(cells, type)) otherWords++;
                }
                // The only row there is may have a piece of its narration there.
                if (directions > otherWords && rows.size() > 1) statingTypes.add(type);
            }
            Set<Integer> otherMoney = new HashSet<>();
            for (int c = amount + 1; c < header.length; c++) {
                int column = c;
                long printed = rows.stream().filter(cells -> isAmount(cells, column) && amountAt(cells, column).scale() > 0).count();
                if (printed * 2 > rows.size()) otherMoney.add(c);
            }
            int balance = IntStream.range(0, header.length)
                    .filter(c -> BalanceColumns.isBalanceHeading(CsvParser.normalizeHeaderCell(header[c]))).findFirst().orElse(-1);
            long signed = rows.stream().filter(cells -> CsvParser.detectSignFromRawAmount(cellAt(cells, balance)) != null).count();
            return new OneAmount(header, amount, narration, types, statingTypes, otherMoney, balanceMarker, signed * 2 > rows.size(), new HashMap<>());
        }

        private static boolean statesADirection(String cell) {
            return "expense".equalsIgnoreCase(cell.trim())
                    || !cell.isBlank() && TransactionNormalizer.statedDirection(Map.of("type", cell), "", null) != null;
        }

        private int moved(int column, int commas) { return column > narration ? column + commas : column; }

        @Override public int leftmost() {
            return types.stream().filter(t -> t > narration).reduce(amount, Math::min);
        }

        @Override public List<Integer> columns() { return List.of(amount); }
        @Override public int amountColumn(String[] cells, int commas) { return amount + commas; }
        @Override public int reportedUnder() { return amount; }
        @Override public boolean isIn(String[] cells, int commas) { return isAmount(cells, amount + commas) && hasItsType(cells, commas); }

        /** Whether each type column has what the file prints there: never a figure, unless it is the amount again, as
         *  one card export prints it. */
        private boolean hasItsType(String[] cells, int commas) {
            for (int type : types) {
                String cell = cellAt(cells, moved(type, commas));
                if (isUnused(cell)) continue;
                BigDecimal number = number(cell);
                if (number != null && isAmount(cells, amount + commas) && number.abs().compareTo(amountAt(cells, amount + commas)) == 0) continue;
                if (cell.chars().anyMatch(Character::isDigit) || statingTypes.contains(type) && !statesADirection(cell)) return false;
            }
            return true;
        }

        @Override public BigDecimal moved(String[] cells, int commas) {
            String printed = cellAt(cells, amount + commas);
            // The sign of the amount may say it, and its digits never do.
            List<String> says = new ArrayList<>(List.of(DIGIT.matcher(printed).replaceAll("9")));
            for (int type : types) says.add(cellAt(cells, moved(type, commas)));
            BigDecimal moved = amountAt(cells, amount + commas);
            return directions.computeIfAbsent(says, unseen -> isMoneyIn(cells, commas, printed)) ? moved : moved.negate();
        }

        private boolean isMoneyIn(String[] cells, int commas, String printed) {
            Map<String, String> row = new HashMap<>();
            for (int type : types) row.putIfAbsent(header[type], cellAt(cells, moved(type, commas)));
            row.put(header[amount], printed);
            for (String heading : header) {
                if ("reward point header".equals(CsvParser.normalizeHeaderCell(heading))) row.put(heading, "");
            }
            return Boolean.TRUE.equals(TransactionNormalizer.statedDirection(row, printed, null));
        }

        @Override public boolean isNone(String[] cells) { return isNothing(cells, amount) && hasItsType(cells, 0); }

        @Override public boolean isDamaged(String[] cells, int commas) {
            return CommaMovedRows.isDamaged(cells, amount + commas) && hasItsType(cells, commas);
        }

        /** A number where the type belongs, or money further on in a row without its balance. */
        @Override public boolean isOutOfPlace(String[] cells, int balance) {
            if (CommaMovedRows.isWords(cells, amount)) return false;
            if (types.stream().anyMatch(t -> t > narration && isAmount(cells, t)) && !hasItsType(cells, 0)) return true;
            if (!isAmount(cells, amount) && IntStream.range(amount + 1, cells.length)
                    .anyMatch(c -> c != balance && DAMAGED_MONEY.matcher(cellAt(cells, c)).find() && CommaMovedRows.isDamaged(cells, c))) return true;
            if (isSigned(cellAt(cells, amount))) return false;
            if (balance >= 0 && number(cellAt(cells, balance)) != null) return hasSignedMoneyFurtherOn(cells, balance);
            boolean wordsForBalance = balance >= 0 && isWords(cells, balance) && !CommaMovedRows.isDamaged(cells, balance);
            for (int c = amount + 1; c < cells.length; c++) {
                if (c == balance || otherMoney.contains(c) || !isAmount(cells, c) || A_CODE.matcher(cellAt(cells, c).trim()).matches()) continue;
                if (wordsForBalance || isSigned(cellAt(cells, c)) || amountAt(cells, c).scale() > 0) return true;
            }
            return false;
        }

        /** "75.00 Cr" to the right of an amount without a sign, or under the balance of a row without an amount in
         *  a file whose balances have none. */
        private boolean hasSignedMoneyFurtherOn(String[] cells, int balance) {
            for (int c = amount + 1; c < cells.length; c++) {
                boolean mayBeSigned = c == balance ? balancesAreSigned || isAmount(cells, amount)
                        : c < header.length && CsvParser.normalizeHeaderCell(header[c]).contains("balance");
                if (!mayBeSigned && isAmount(cells, c) && CsvParser.detectSignFromRawAmount(cellAt(cells, c)) != null) return true;
            }
            return false;
        }

        private static boolean isSigned(String amount) {
            return amount.trim().startsWith("-") || CsvParser.detectSignFromRawAmount(amount) != null;
        }

        @Override public int unusedColumn(String[] cells) { return -1; }

        @Override public BigDecimal signed(String[] cells, int commas, BigDecimal balance) {
            if (balance == null || balanceMarker < 0) return balance;
            return TransactionNormalizer.withBalanceDirection(
                    Map.of(CsvParser.BALANCE_DIRECTION_KEY, cellAt(cells, moved(balanceMarker, commas))), balance);
        }
    }
}
