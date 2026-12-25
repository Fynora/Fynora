package com.finora.service;

import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/** Dates and months as a Fyn answer writes them. A month always carries its year: "October" asked in
 *  January is last year's. */
final class FynDates {

    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("d MMMM", Locale.ENGLISH);
    private static final DateTimeFormatter DAY_AND_YEAR = DateTimeFormatter.ofPattern("d MMMM yyyy", Locale.ENGLISH);
    private static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("MMMM", Locale.ENGLISH);
    private static final DateTimeFormatter MONTH_AND_YEAR = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.ENGLISH);

    private FynDates() {}

    /** "20 December 2026". */
    static String full(LocalDate day) { return DAY_AND_YEAR.format(day); }

    /** "October 2026", "August to October 2026" or "November 2026 to January 2027". */
    static String months(YearMonth from, YearMonth to) {
        if (from.equals(to)) return MONTH_AND_YEAR.format(to);
        return (from.getYear() == to.getYear() ? MONTH : MONTH_AND_YEAR).format(from) + " to " + MONTH_AND_YEAR.format(to);
    }

    /** "8 December", or "8 December 2025" when that is not the current year. */
    static String day(LocalDate day, LocalDate today) {
        return (day.getYear() == today.getYear() ? DAY : DAY_AND_YEAR).format(day);
    }

    /** "5 November", "5 to 12 November" or "28 October to 3 November". */
    static String days(LocalDate from, LocalDate to, LocalDate today) {
        if (from.equals(to)) return day(to, today);
        if (YearMonth.from(from).equals(YearMonth.from(to))) return from.getDayOfMonth() + " to " + day(to, today);
        return (from.getYear() == to.getYear() ? DAY.format(from) : DAY_AND_YEAR.format(from)) + " to "
                + (from.getYear() == to.getYear() ? day(to, today) : DAY_AND_YEAR.format(to));
    }
}
