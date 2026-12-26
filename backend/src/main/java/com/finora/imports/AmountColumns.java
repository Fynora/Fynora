package com.finora.imports;

import java.util.List;

/**
 * The column headings a transaction's amount is read from, as {@link CsvParser#normalizeHeaderCell}
 * writes them. The one place they are named, for finding a CSV's header row ({@link CsvParser}) and
 * for reading its amounts ({@link TransactionNormalizer}).
 *
 * <p>They have a class of their own because those two both need them while their static fields are
 * being set up. Kept in {@code TransactionNormalizer}, which itself needs {@code CsvParser}, they made
 * each class wait for the other, and two threads that used the classes for the first time together
 * could freeze for good. This class must not use either of them in a static field.
 */
final class AmountColumns {

    static final List<String> HEADINGS = List.of("amount", "debit", "credit",
            "dr amount", "cr amount", "debit amount", "credit amount",
            "withdrawal amt", "withdrawal amount", "deposit amt", "deposit amount",
            "deposit", "withdrawal", "deposits", "withdrawals");

    private AmountColumns() {}
}
