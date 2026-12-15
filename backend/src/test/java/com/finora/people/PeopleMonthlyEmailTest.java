package com.finora.people;

import com.finora.service.EmailLayout;
import com.finora.service.EmailMessage;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** People Part 17 PR 3: how the monthly email reads. Invented people and amounts. */
class PeopleMonthlyEmailTest {

    private static final YearMonth MAY = YearMonth.of(2031, 5);
    private static final String BASE = "https://app.example.test";

    private static PeopleMonthly summary(List<PeopleMonthly.MonthRow> last, List<PeopleMonthly.OpenRow> owed,
                                         List<PeopleMonthly.OpenRow> owe, List<PeopleMonthly.WaitingRow> waiting) {
        BigDecimal owedTotal = owed.stream().map(PeopleMonthly.OpenRow::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal oweTotal = owe.stream().map(PeopleMonthly.OpenRow::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal waitTotal = waiting.stream().map(PeopleMonthly.WaitingRow::left).reduce(BigDecimal.ZERO, BigDecimal::add);
        return new PeopleMonthly(MAY, last, owed, owedTotal, owe, oweTotal, waiting, waitTotal);
    }

    private static EmailMessage render(PeopleMonthly s) {
        return PeopleMonthlyEmail.render("user@example.test", s, BASE, "support@example.test");
    }

    private static PeopleMonthly full() {
        return summary(
                List.of(new PeopleMonthly.MonthRow("vpa:asha.test", "Asha Verma", PeopleMonthly.Kind.CAME_BACK, new BigDecimal("1200")),
                        new PeopleMonthly.MonthRow("vpa:ravi.test", "Ravi Menon", PeopleMonthly.Kind.YOU_LENT, new BigDecimal("500"))),
                List.of(new PeopleMonthly.OpenRow("vpa:asha.test", "Asha Verma", new BigDecimal("125000"), LocalDate.of(2031, 5, 12),
                        LocalDate.of(2031, 3, 1))),
                List.of(new PeopleMonthly.OpenRow("vpa:rohit.test", "Rohit Das", new BigDecimal("800"), null, LocalDate.of(2031, 4, 3))),
                List.of(new PeopleMonthly.WaitingRow("Acme Widgets", LocalDate.of(2031, 5, 2), new BigDecimal("4300"))));
    }

    @Test
    void subjectNamesTheMonth() {
        assertThat(render(full()).subject()).isEqualTo("Your monthly summary of money with people: May 2031");
    }

    @Test
    void rowsAndAmountsInHtmlAndText() {
        EmailMessage m = render(full());
        for (String part : List.of(m.html(), m.text())) {
            assertThat(part).contains("Asha Verma", "paid you back", "₹1,200", "Ravi Menon", "you lent or split", "₹500",
                    "₹1,25,000", "due 12 May 2031, passed", "Rohit Das", "₹800", "since 3 Apr 2031",
                    "Acme Widgets", "₹4,300", "bill of 2 May 2031", "Last month", "Still to settle");
        }
    }

    @Test
    void tenRowsThenAndMore() {
        List<PeopleMonthly.OpenRow> owed = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            owed.add(new PeopleMonthly.OpenRow("vpa:p" + (char) ('a' + i) + ".test", "Person " + (char) ('A' + i),
                    new BigDecimal(1000 - i), null, LocalDate.of(2031, 1, 1)));
        }
        EmailMessage m = render(summary(List.of(), owed, List.of(), List.of()));

        assertThat(m.html()).contains("Person J").doesNotContain("Person K").contains("and 2 more");
        assertThat(m.text()).contains("Person J").doesNotContain("Person K").contains("and 2 more");
    }

    @Test
    void emptySectionLeftOut() {
        EmailMessage m = render(summary(List.of(), full().owedToYou(), List.of(), List.of()));

        assertThat(m.html()).doesNotContain("Last month").contains("Still to settle").doesNotContain("You owe")
                .doesNotContain("reimbursements");
        assertThat(m.text()).doesNotContain("Last month").doesNotContain("You owe");
    }

    @Test
    void namesAreEscaped() {
        PeopleMonthly s = summary(List.of(new PeopleMonthly.MonthRow("name:x", "A<b>&c", PeopleMonthly.Kind.CAME_BACK, BigDecimal.TEN)),
                List.of(), List.of(), List.of());

        assertThat(render(s).html()).contains("A&lt;b&gt;&amp;c").doesNotContain("A<b>");
    }

    @Test
    void hasOpenPeopleButtonAndTurnOffLink() {
        EmailMessage m = render(full());

        assertThat(m.html()).contains(BASE + "/app/people", "Open People", BASE + EmailLayout.NOTIFICATION_SETTINGS_PATH);
        assertThat(m.text()).contains(BASE + "/app/people", BASE + EmailLayout.NOTIFICATION_SETTINGS_PATH);
        assertThat(m.to()).isEqualTo("user@example.test");
    }
}
