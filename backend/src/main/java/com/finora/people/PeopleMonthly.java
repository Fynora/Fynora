package com.finora.people;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;

/**
 * People Part 17 PR 3: what the monthly "With people" email shows, worked out when it is sent. Family is
 * never in it. {@code lastMonth}: what happened in {@code month}, one row per person and kind, largest
 * first. The open lists are as People shows them today, largest first; totals cover every row, not only
 * the ones an email lists.
 */
public record PeopleMonthly(YearMonth month, List<MonthRow> lastMonth, List<OpenRow> owedToYou, BigDecimal owedToYouTotal,
                            List<OpenRow> youOwe, BigDecimal youOweTotal, List<WaitingRow> reimbursements,
                            BigDecimal reimbursementsTotal) {

    public enum Kind { CAME_BACK, YOU_LENT, YOU_BORROWED, YOU_PAID_BACK }

    public record MonthRow(String personKey, String name, Kind kind, BigDecimal amount) {}

    /** {@code passedDue}: the earliest due date of their open items that has passed, else null. */
    public record OpenRow(String personKey, String name, BigDecimal amount, LocalDate passedDue, LocalDate since) {}

    public record WaitingRow(String employerName, LocalDate billDate, BigDecimal left) {}

    /** Nothing happened and nothing is open: no email. */
    public boolean isEmpty() {
        return lastMonth.isEmpty() && owedToYou.isEmpty() && youOwe.isEmpty() && reimbursements.isEmpty();
    }
}
