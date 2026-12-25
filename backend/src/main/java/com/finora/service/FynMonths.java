package com.finora.service;

import java.time.YearMonth;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** The months a typed question is about, from what the AI passed on. The AI gives a year only when the person
 *  did: which October is meant depends on the records, which it does not have. */
final class FynMonths {

    record Range(YearMonth from, YearMonth to) {}

    private static final Pattern MONTH = Pattern.compile("(?:(\\d{4})-)?(\\d{1,2})");
    /** How many Octobers back to look for one with records. */
    private static final int YEARS_BACK = 5;

    private FynMonths() {}

    /**
     * @param from       "2026-10", "10" or empty; {@code to} the same. Both empty: the dashboard's month
     * @param hasRecords whether anything is held for a month
     * @return null when either is not a month
     */
    static Range resolve(Object from, Object to, YearMonth dashboard, YearMonth now, Predicate<YearMonth> hasRecords) {
        String first = text(from);
        String last = text(to);
        if (first.isEmpty() && last.isEmpty()) return new Range(dashboard, dashboard);
        if (first.isEmpty()) first = last;
        if (last.isEmpty()) last = first;
        Matcher f = MONTH.matcher(first);
        Matcher l = MONTH.matcher(last);
        if (!f.matches() || !l.matches() || !isMonth(f) || !isMonth(l)) return null;

        int lastMonth = Integer.parseInt(l.group(2));
        YearMonth end = l.group(1) != null ? YearMonth.of(Integer.parseInt(l.group(1)), lastMonth)
                : newest(lastMonth, now, hasRecords);
        int firstMonth = Integer.parseInt(f.group(2));
        // "November to January": the November before that January, whatever year has the most records.
        YearMonth start = f.group(1) != null ? YearMonth.of(Integer.parseInt(f.group(1)), firstMonth)
                : latest(firstMonth, end);
        return new Range(start, end);
    }

    private static YearMonth newest(int month, YearMonth now, Predicate<YearMonth> hasRecords) {
        YearMonth latest = latest(month, now);
        for (int back = 0; back < YEARS_BACK; back++) {
            if (hasRecords.test(latest.minusYears(back))) return latest.minusYears(back);
        }
        return latest;
    }

    /** The last such month that is not after {@code end}. */
    private static YearMonth latest(int month, YearMonth end) {
        YearMonth same = YearMonth.of(end.getYear(), month);
        return same.isAfter(end) ? same.minusYears(1) : same;
    }

    private static boolean isMonth(Matcher m) {
        int month = Integer.parseInt(m.group(2));
        return month >= 1 && month <= 12 && (m.group(1) == null || Integer.parseInt(m.group(1)) >= 1);
    }

    private static String text(Object value) {
        return value == null ? "" : value.toString().trim();
    }
}
