package com.finora.imports.convert;

import com.finora.dto.ImportDto.UnparseableRow;
import com.finora.imports.UnparseableReasons;

import java.util.List;
import java.util.regex.Pattern;

/**
 * How many of a section's unread lines look like a transaction, so the converter can tell the
 * visitor that the file leaves something out. In the app those lines are shown for review; the
 * converter used to drop them and say nothing.
 *
 * <p>Most unread lines are not transactions: on the local real statements (2026-12-29) every one was
 * a footer or the summary printed under the table, and saying a payment might be missing there would
 * be wrong. So a line counts only when one of its cells is a date and nothing else (digits a scan or
 * a font swapped for letters included), its amount was there and unreadable or another cell holds a
 * figure other than zero, and it is not worded as a balance or a total.
 */
final class UnreadTransactionLines {

    private static final Pattern DATE_CELL = Pattern.compile(
            "[0-9OoIlSBZ]{1,4}[-/. ][0-9OoIlSBZ]{1,2}[-/. ][0-9OoIlSBZ]{2,4}"
                    + "|[0-9OoIlSBZ]{1,2}[-/. ]?[A-Za-z]{3,9}[-/., ]{0,2}[0-9OoIlSBZ]{2,4}");
    private static final Pattern SUMMARY_WORDING = Pattern.compile(
            "(?i)\\b(?:opening|closing)\\s+bal|\\b(?:brought|carried)\\s+forward\\b|\\bb/f\\b|\\bc/f\\b|\\btotals?\\b");
    private static final Pattern A_FIGURE = Pattern.compile("[1-9]");

    private UnreadTransactionLines() {}

    static int count(List<UnparseableRow> unread) {
        if (unread == null) return 0;
        return (int) unread.stream().filter(UnreadTransactionLines::looksLikeATransaction).count();
    }

    private static boolean looksLikeATransaction(UnparseableRow line) {
        if (line == null || line.raw() == null) return false;
        boolean date = false;
        // An amount cell of "ERR" has no digit in it, and is still a payment.
        boolean figure = UnparseableReasons.saysAmountUnreadable(line.reason());
        for (String cell : line.raw().values()) {
            if (cell == null) continue;
            String text = cell.trim();
            if (SUMMARY_WORDING.matcher(text).find()) return false;
            if (!date && text.length() <= 20 && DATE_CELL.matcher(text).matches()) date = true;
            else if (A_FIGURE.matcher(text).find()) figure = true;
        }
        return date && figure;
    }
}
