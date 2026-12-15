package com.finora.people;

import com.finora.config.EmailProperties;
import com.finora.service.EmailLayout;
import com.finora.service.EmailMessage;
import com.finora.util.Rupees;
import com.finora.util.UserZone;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.stereotype.Component;
import org.springframework.web.util.HtmlUtils;

/**
 * People Part 17 PR 3: the monthly "With people" email, built when it is sent (Sid, 2026-12-11), so names
 * and amounts are never stored in the outbox. Goes only to the user's own verified address (the sender
 * checks); family is never in it (the summary leaves them out).
 */
@Component
public class PeopleMonthlyEmail {

    /** Rows a list shows before "and N more"; the button opens the rest. */
    static final int MAX_ROWS = 10;
    static final String PEOPLE_PATH = "/app/people";

    private static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.ENGLISH);
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH);

    private final PeopleService people;
    private final EmailProperties emailProperties;

    public PeopleMonthlyEmail(PeopleService people, EmailProperties emailProperties) {
        this.people = people;
        this.emailProperties = emailProperties;
    }

    /** The email for {@code month}, or empty when there is nothing to say. */
    public Optional<EmailMessage> build(UUID userId, String to, YearMonth month) {
        PeopleMonthly summary = people.monthlySummary(userId, month, LocalDate.now(UserZone.DEFAULT));
        if (summary.isEmpty()) return Optional.empty();
        return Optional.of(render(to, summary, emailProperties.resolveBaseUrl(null), emailProperties.getSupportFromAddress()));
    }

    static EmailMessage render(String to, PeopleMonthly s, String baseUrl, String supportAddress) {
        String monthName = s.month().format(MONTH);
        String subject = "Your monthly summary of money with people: " + monthName;
        String peopleUrl = baseUrl + PEOPLE_PATH;
        String manageUrl = baseUrl + EmailLayout.NOTIFICATION_SETTINGS_PATH;
        StringBuilder html = new StringBuilder();
        StringBuilder text = new StringBuilder("Your monthly summary of money with people\n").append(monthName).append("\n");
        html.append(p(esc(monthName), "color:#6b6b6b;margin:0 0 16px 0;"));

        if (!s.lastMonth().isEmpty()) {
            heading(html, text, "Last month");
            list(html, text, s.lastMonth(), r -> new String[] {r.name(), phrase(r.kind()), Rupees.format(r.amount())});
        }
        if (!s.owedToYou().isEmpty() || !s.youOwe().isEmpty() || !s.reimbursements().isEmpty()) {
            heading(html, text, "Still to settle");
            if (!s.owedToYou().isEmpty()) {
                sub(html, text, "Owed to you: " + Rupees.format(s.owedToYouTotal()) + " from " + count(s.owedToYou().size()));
                list(html, text, s.owedToYou(), r -> new String[] {r.name(), Rupees.format(r.amount()), when(r)});
            }
            if (!s.youOwe().isEmpty()) {
                sub(html, text, "You owe: " + Rupees.format(s.youOweTotal()) + " to " + count(s.youOwe().size()));
                list(html, text, s.youOwe(), r -> new String[] {r.name(), Rupees.format(r.amount()), when(r)});
            }
            if (!s.reimbursements().isEmpty()) {
                sub(html, text, "Office reimbursements still pending: " + Rupees.format(s.reimbursementsTotal()));
                list(html, text, s.reimbursements(),
                        r -> new String[] {r.employerName(), Rupees.format(r.left()), "bill of " + r.billDate().format(DAY)});
            }
        }
        text.append("\nOpen People: ").append(peopleUrl).append("\n\n")
                .append("You get this because you turned on the monthly email about money with people. ")
                .append("Turn it off in your notification settings: ").append(manageUrl);
        String body = EmailLayout.wrap("Your monthly summary of money with people", html.toString(),
                new EmailLayout.CtaButton("Open People", peopleUrl), EmailLayout.Footer.SUPPORT_LINK, supportAddress, manageUrl);
        return new EmailMessage(to, subject, body, text.toString(), null, null, EmailMessage.Sender.DEFAULT);
    }

    private static String phrase(PeopleMonthly.Kind kind) {
        return switch (kind) {
            case CAME_BACK -> "paid you back";
            case YOU_LENT -> "you lent or split";
            case YOU_BORROWED -> "you borrowed";
            case YOU_PAID_BACK -> "you paid back";
        };
    }

    private static String when(PeopleMonthly.OpenRow r) {
        if (r.passedDue() != null) return "due " + r.passedDue().format(DAY) + ", passed";
        return r.since() == null ? "" : "since " + r.since().format(DAY);
    }

    private static String count(int n) {
        return n == 1 ? "1 person" : n + " people";
    }

    private static void heading(StringBuilder html, StringBuilder text, String title) {
        html.append("<h2 style=\"font-size:16px;margin:24px 0 8px 0;\">").append(esc(title)).append("</h2>");
        text.append("\n").append(title).append("\n").append("-".repeat(title.length())).append("\n");
    }

    private static void sub(StringBuilder html, StringBuilder text, String line) {
        html.append(p("<strong>" + esc(line) + "</strong>", "margin:12px 0 4px 0;"));
        text.append(line).append("\n");
    }

    private static <T> void list(StringBuilder html, StringBuilder text, List<T> rows, Function<T, String[]> cells) {
        html.append("<table role=\"presentation\" style=\"width:100%;border-collapse:collapse;\">");
        for (T row : rows.subList(0, Math.min(MAX_ROWS, rows.size()))) {
            String[] c = cells.apply(row);
            html.append("<tr>");
            for (String cell : c) {
                html.append("<td style=\"padding:4px 8px 4px 0;\">").append(esc(cell)).append("</td>");
            }
            html.append("</tr>");
            text.append("  ").append(String.join("   ", c)).append("\n");
        }
        html.append("</table>");
        if (rows.size() > MAX_ROWS) {
            String more = "and " + (rows.size() - MAX_ROWS) + " more";
            html.append(p(esc(more), "color:#6b6b6b;margin:4px 0;"));
            text.append("  ").append(more).append("\n");
        }
    }

    private static String p(String inner, String style) {
        return "<p style=\"" + style + "\">" + inner + "</p>";
    }

    private static String esc(String s) {
        return HtmlUtils.htmlEscape(s == null ? "" : s);
    }
}
