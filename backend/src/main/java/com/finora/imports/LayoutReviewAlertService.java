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
import org.springframework.stereotype.Service;
import org.springframework.web.util.HtmlUtils;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

import java.util.List;
import java.util.Map;

/**
 * Emails every admin holding {@code LAYOUT_REGISTRY_MANAGE} when a statement layout is newly
 * flagged for review -- see {@link LayoutReviewService}.
 *
 * <p>Carries the layout fingerprint, the reasons and the analysis reference, and nothing about the
 * upload itself: not the file name (real statement file names embed card and account numbers), not
 * the user, not a single transaction. The link opens the admin portal, where the analysis session
 * is behind the portal's own permissions. Same direct-to-{@link EmailProvider} pattern as
 * {@code HeldItemAdminAlertService}, for the same reason: this is "everyone holding permission X",
 * which the per-user notification preferences system has no shape for.
 */
@Service
public class LayoutReviewAlertService {

    private static final Logger log = LoggerFactory.getLogger(LayoutReviewAlertService.class);

    static final String LAYOUT_REGISTRY_MANAGE = "LAYOUT_REGISTRY_MANAGE";

    /** Plain-language explanation per reason code, so the email reads without the codebase open. */
    private static final Map<String, String> REASON_TEXT = Map.of(
            "NEW_LAYOUT", "A statement layout Fynora has not seen before",
            "VERIFICATION_NOT_PASSED", "A verification check did not pass (warning or failure)",
            "BLANK_DESCRIPTIONS", "Most transactions staged with no description",
            "STAGING_FAILED", "The layout was recognised but staging failed",
            "IDENTITY_CONFLICT", "The layout was seen as a different bank or account type than before",
            "HOLDER_NAME_UNREADABLE", "The account holder's name could not be read (the statement still imported, with no holder)");

    private final UserRepository userRepository;
    private final EmailProvider emailProvider;
    private final EmailProperties emailProperties;

    public LayoutReviewAlertService(UserRepository userRepository, EmailProvider emailProvider,
                                    EmailProperties emailProperties) {
        this.userRepository = userRepository;
        this.emailProvider = emailProvider;
        this.emailProperties = emailProperties;
    }

    /** Runs on {@code layoutReviewAlertExecutor}, never on the upload request -- see that bean. */
    @org.springframework.scheduling.annotation.Async("layoutReviewAlertExecutor")
    public void alertLayoutNeedsReview(String fingerprint, List<String> reasons, String analysisReference,
                                       String profile, List<String> findingLines,
                                       LayoutAlertTier tier) {
        deliver(fingerprint, reasons, analysisReference, profile, findingLines, tier, false);
    }

    /**
     * A layout whose every reason an operator had already acknowledged has now come back with a
     * result that is not explained as harmless. The layout is not re-flagged; this one email says
     * so. Runs on {@code layoutReviewAlertExecutor}, like {@link #alertLayoutNeedsReview}.
     */
    @org.springframework.scheduling.annotation.Async("layoutReviewAlertExecutor")
    public void alertAcknowledgedLayoutRecurred(String fingerprint, List<String> reasons, String analysisReference,
                                                String profile, List<String> findingLines,
                                                LayoutAlertTier tier) {
        deliver(fingerprint, reasons, analysisReference, profile, findingLines, tier, true);
    }

    private void deliver(String fingerprint, List<String> reasons, String analysisReference,
                         String profile, List<String> findingLines,
                         LayoutAlertTier tier, boolean acknowledgedRecurrence) {
        boolean urgent = tier != LayoutAlertTier.DIGEST;
        String base = adminBaseUrl();
        String subject = (urgent ? "[URGENT] " : "")
                + (acknowledgedRecurrence ? "Acknowledged statement layout came back — " : "Statement layout needs review — ")
                + fingerprint;
        StringBuilder reasonItems = new StringBuilder();
        for (String reason : reasons) {
            reasonItems.append("<li>").append(escape(describe(reason))).append("</li>");
        }
        // The reference opens its trace; Layout Studio holds the same upload's evidence row.
        String referenceLine = analysisReference == null || analysisReference.isBlank()
                ? "" : "<li><strong>Analysis:</strong> "
                        + "<a href=\"" + adminLink(base, "/import-trace", "ref", analysisReference) + "\">"
                        + escape(analysisReference) + "</a> (<a href=\""
                        + adminLink(base, "/layout-studio", "ref", analysisReference) + "\">Layout Studio</a>)</li>";
        String profileLine = profile == null || profile.isBlank()
                ? "<li><strong>Grouped as:</strong> not grouped (bank or account type not detected)</li>"
                : "<li><strong>Grouped as:</strong> " + escape(profile) + "</li>";
        StringBuilder findingItems = new StringBuilder();
        if (findingLines != null) {
            for (String line : findingLines) findingItems.append("<li>").append(escape(line)).append("</li>");
        }
        String findingsBlock = findingItems.length() == 0 ? ""
                : "<p><strong>What the check found:</strong></p><ul>" + findingItems + "</ul>";
        String intro = acknowledgedRecurrence
                ? "<p>A statement layout you had already acknowledged came back with a result that is not "
                  + "explained as harmless. It was not flagged again, because these reasons were acknowledged.</p>"
                : "<p>A statement layout was flagged for review while a statement was being staged.</p>";
        String html = intro
                + "<ul>"
                + "<li><strong>Layout:</strong> " + escape(fingerprint) + "</li>"
                + profileLine
                + "<li><strong>Priority:</strong> " + (urgent
                        ? "Urgent — not explained as harmless"
                        : "Routine — a new layout or a fully explained warning") + "</li>"
                + referenceLine
                + "</ul>"
                + "<p><strong>Why:</strong></p><ul>" + reasonItems + "</ul>"
                + findingsBlock
                // Opens on this layout: its review-queue row, or for an acknowledged one (not in the
                // queue) its row in All layouts -- the page decides from the queue it loads.
                + "<p><a href=\"" + adminLink(base, "/layout-intelligence", "layout", fingerprint) + "\">"
                + (acknowledgedRecurrence
                        ? "Open this layout in Layout Intelligence (it is not in the review queue)"
                        : "Open this layout in the review queue")
                + "</a></p>";

        List<User> recipients = userRepository.findByPermissionNameAndAccountScope(LAYOUT_REGISTRY_MANAGE, User.SCOPE_ADMIN);
        if (recipients.isEmpty()) {
            log.warn("No admin holds {} -- no layout review alert sent for {}", LAYOUT_REGISTRY_MANAGE, fingerprint);
            return;
        }
        for (User recipient : recipients) {
            try {
                EmailResult result = emailProvider.send(EmailMessage.html(recipient.getEmail(), subject,
                        EmailLayout.staffAlert(subject, html, emailProperties.resolveBaseUrl(null))));
                if (!result.success()) {
                    log.warn("Layout review alert to {} failed: {}",
                            EmailMasking.mask(recipient.getEmail()), result.failureReason());
                }
            } catch (RuntimeException e) {
                log.warn("Layout review alert to {} threw", EmailMasking.mask(recipient.getEmail()), e);
            }
        }
    }

    /** "VERIFICATION_NOT_PASSED:BALANCE_CHAIN" reads as the base text plus the rule's name. */
    static String describe(String reason) {
        int colon = reason.indexOf(':');
        if (colon < 0) return REASON_TEXT.getOrDefault(reason, reason);
        String base = reason.substring(0, colon);
        return REASON_TEXT.getOrDefault(base, base) + " — " + reason.substring(colon + 1);
    }

        /** Same reasoning as HeldItemAdminAlertService.adminBaseUrl: never fall back to the user app. */
    private String adminBaseUrl() {
        String base = emailProperties.getAdminAppBaseUrl();
        if (base == null || base.isBlank()) {
            log.warn("ADMIN_APP_BASE_URL is not configured -- layout review alert emails will link with "
                    + "no domain until it is set");
            return "";
        }
        return base;
    }

    /**
     * An admin page opened on one thing, e.g. {@code /import-trace?ref=SA-…}. The admin portal reads
     * these parameters back (admin-portal/src/lib/adminLinks.ts builds the same addresses). The
     * value is URL-encoded and the whole address HTML-escaped for the href attribute.
     */
    private static String adminLink(String base, String path, String param, String value) {
        return escape(base + path + "?" + param + "="
                + URLEncoder.encode(value, StandardCharsets.UTF_8));
    }

    private static String escape(String value) {
        return value == null ? "" : HtmlUtils.htmlEscape(value);
    }
}
