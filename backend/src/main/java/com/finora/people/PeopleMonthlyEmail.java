package com.finora.people;

import com.finora.config.EmailProperties;
import com.finora.service.EmailBody;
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
        String heading = "Your monthly summary of money with people";
        EmailBody body = new EmailBody().p(monthName);

        if (!s.lastMonth().isEmpty()) {
            body.heading("Last month");
            list(body, s.lastMonth(), r -> new EmailBody.Row(r.name(), phrase(r.kind()), Rupees.format(r.amount())));
        }
        if (!s.owedToYou().isEmpty() || !s.youOwe().isEmpty() || !s.reimbursements().isEmpty()) {
            body.heading("Still to settle");
            if (!s.owedToYou().isEmpty()) {
                body.small("Owed to you: " + Rupees.format(s.owedToYouTotal()) + " from " + count(s.owedToYou().size()));
                list(body, s.owedToYou(), r -> new EmailBody.Row(r.name(), when(r), Rupees.format(r.amount())));
            }
            if (!s.youOwe().isEmpty()) {
                body.small("You owe: " + Rupees.format(s.youOweTotal()) + " to " + count(s.youOwe().size()));
                list(body, s.youOwe(), r -> new EmailBody.Row(r.name(), when(r), Rupees.format(r.amount())));
            }
            if (!s.reimbursements().isEmpty()) {
                body.small("Office reimbursements still pending: " + Rupees.format(s.reimbursementsTotal()));
                list(body, s.reimbursements(), r -> new EmailBody.Row(r.employerName(),
                        "bill of " + r.billDate().format(DAY), Rupees.format(r.left())));
            }
        }
        body.button("Open People", peopleUrl)
                .small("You get this because you turned on the monthly email about money with people.");
        EmailLayout.Rendered email = EmailLayout.render(new EmailLayout.Frame(EmailLayout.Kind.PEOPLE,
                "Your summary for " + monthName + ".", EmailLayout.Footer.SUPPORT_LINK, baseUrl, supportAddress,
                baseUrl + EmailLayout.NOTIFICATION_SETTINGS_PATH), heading, body);
        return new EmailMessage(to, subject, email.html(), email.text(), null, null, EmailMessage.Sender.DEFAULT);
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

    private static <T> void list(EmailBody body, List<T> rows, Function<T, EmailBody.Row> row) {
        body.rows(rows.stream().limit(MAX_ROWS).map(row).toList());
        if (rows.size() > MAX_ROWS) body.small("and " + (rows.size() - MAX_ROWS) + " more");
    }
}
