package com.finora.imports;

import com.finora.config.EmailProperties;
import com.finora.entity.User;
import com.finora.repository.UserRepository;
import com.finora.service.EmailLayout;
import com.finora.service.EmailMessage;
import com.finora.service.EmailProvider;
import com.finora.service.EmailResult;
import com.finora.util.EmailMasking;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.web.util.HtmlUtils;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;

/**
 * Emails every admin holding {@code IMPORT_TRIAGE_MANAGE} once when a customer becomes stuck on an
 * upload ({@link StuckCustomerService}): one email per episode, not one per failed upload.
 *
 * <p>Carries the number of failed reads and how long they went on, the latest failure code, the
 * layout and the upload references, and nothing that identifies the customer or the statement: no
 * name, email, file name or file hash. The links open admin pages that sit behind their own
 * permissions. Same direct-to-{@link EmailProvider} pattern as {@link LayoutReviewAlertService}.
 */
@Service
public class StuckCustomerAlertService {

    private static final Logger log = LoggerFactory.getLogger(StuckCustomerAlertService.class);

    static final String IMPORT_TRIAGE_MANAGE = "IMPORT_TRIAGE_MANAGE";

    private final UserRepository userRepository;
    private final EmailProvider emailProvider;
    private final EmailProperties emailProperties;

    public StuckCustomerAlertService(UserRepository userRepository, EmailProvider emailProvider,
                                     EmailProperties emailProperties) {
        this.userRepository = userRepository;
        this.emailProvider = emailProvider;
        this.emailProperties = emailProperties;
    }

    /** Runs on {@code layoutReviewAlertExecutor}, never on the upload request. */
    @Async("layoutReviewAlertExecutor")
    public void alertCustomerStuck(StuckCustomerService.Opened opened) {
        String base = adminBaseUrl();
        String span = spanWords(Duration.between(opened.firstFailedAt(), opened.lastFailedAt()));
        String subject = "Customer stuck on an upload — " + opened.attempts() + " failed reads of one file in " + span;

        StringBuilder references = new StringBuilder();
        for (String reference : opened.references()) {
            references.append("<li><a href=\"").append(adminLink(base, "/import-trace", "ref", reference)).append("\">")
                    .append(escape(reference)).append("</a></li>");
        }
        String layoutLine = opened.layout() == null || opened.layout().isBlank()
                ? "<li><strong>Layout:</strong> none located</li>"
                : "<li><strong>Layout:</strong> <a href=\"" + adminLink(base, "/layout-intelligence", "layout", opened.layout())
                        + "\">" + escape(opened.layout()) + "</a></li>";
        String html = "<p>A customer has tried the same file " + opened.attempts() + " times in " + escape(span)
                + " and it failed to read each time. They have imported nothing since the first attempt.</p>"
                + "<ul>"
                + "<li><strong>Latest failure:</strong> " + escape(opened.lastFailureCode() == null ? "not recorded" : opened.lastFailureCode()) + "</li>"
                + layoutLine
                + (opened.newAccount() ? "<li><strong>New account:</strong> created at most a day before the first attempt</li>" : "")
                + "</ul>"
                + "<p><strong>The uploads:</strong></p><ul>" + references + "</ul>"
                + "<p><a href=\"" + escape(base + "/needs-a-decision") + "\">Open Needs a decision</a>, "
                + "where you can mark it handled once someone has dealt with it.</p>";

        List<User> recipients = userRepository.findByPermissionNameAndAccountScope(IMPORT_TRIAGE_MANAGE, User.SCOPE_ADMIN);
        if (recipients.isEmpty()) {
            log.warn("No admin holds {} -- no stuck-customer alert sent", IMPORT_TRIAGE_MANAGE);
            return;
        }
        for (User recipient : recipients) {
            try {
                EmailResult result = emailProvider.send(EmailMessage.html(recipient.getEmail(), subject,
                        EmailLayout.staffAlert(subject, html, emailProperties.resolveBaseUrl(null))));
                if (!result.success()) {
                    log.warn("Stuck-customer alert to {} failed: {}",
                            EmailMasking.mask(recipient.getEmail()), result.failureReason());
                }
            } catch (RuntimeException e) {
                log.warn("Stuck-customer alert to {} threw", EmailMasking.mask(recipient.getEmail()), e);
            }
        }
    }

    /** "47 s", "6 min": the failures fall within {@link StuckCustomerService#WINDOW}, so no larger unit. */
    static String spanWords(Duration span) {
        long seconds = Math.max(0, span.toSeconds());
        if (seconds < 90) return seconds + " s";
        return Math.round(seconds / 60.0) + " min";
    }

    /** Same reasoning as {@link LayoutReviewAlertService}: never fall back to the user app. */
    private String adminBaseUrl() {
        String base = emailProperties.getAdminAppBaseUrl();
        if (base == null || base.isBlank()) {
            log.warn("ADMIN_APP_BASE_URL is not configured -- stuck-customer alert emails will link with "
                    + "no domain until it is set");
            return "";
        }
        return base;
    }

    private static String adminLink(String base, String path, String param, String value) {
        return escape(base + path + "?" + param + "=" + URLEncoder.encode(value, StandardCharsets.UTF_8));
    }

    private static String escape(String value) {
        return value == null ? "" : HtmlUtils.htmlEscape(value);
    }
}
