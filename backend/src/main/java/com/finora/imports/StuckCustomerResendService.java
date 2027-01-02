package com.finora.imports;

import com.finora.config.EmailProperties;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.original.OriginalStatementViewService;
import com.finora.notification.api.NotificationService;
import com.finora.notification.domain.NotificationCategory;
import com.finora.notification.domain.NotificationChannel;
import com.finora.notification.domain.NotificationPriority;
import com.finora.notification.api.NotificationRequest;
import com.finora.notification.domain.NotificationType;
import com.finora.notification.api.NotificationPreferenceResolver;
import com.finora.service.AuditService;
import com.finora.service.DashboardCustomerCounts;
import com.finora.service.ResendRequestEmail;
import com.finora.util.UserZone;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * "Ask the customer to resend" on a stuck-customer row of "Needs a decision" (item 4 of the admin
 * layout list, decided by Sid on 2026-12-04): one email, from support@, asking the customer to
 * upload the statement again and send it to the team through the app's review offer, worded by
 * {@link ResendRequestEmail}.
 *
 * <p>Safeguards, all enforced here rather than trusted to the page:
 * <ul>
 *   <li>Only for an open episode the list still shows (not handled, the customer has imported
 *       nothing since), and only for an active customer by {@link DashboardCustomerCounts#CUSTOMER}:
 *       never staff, an internal account, a suspended or stepped-away account, or one being
 *       deleted.</li>
 *   <li>Only to a verified email address (V93), as the lockout notice and sign-in codes do: anyone
 *       can register with an address that is not theirs and leave it unverified, and this email
 *       names a failed bank-statement upload.</li>
 *   <li>Not when the customer has switched statement emails off (FINANCIAL, EMAIL), which is the
 *       outbox's own rule; the admin is told instead of being shown a send that would vanish.</li>
 *   <li>At most one request per customer and file, or customer and layout, every {@link #COOLDOWN}.
 *       A per-customer lock makes two admins clicking at once send one email.</li>
 *   <li>A reason of 15 to 500 characters ({@link OriginalStatementViewService#validReason}), kept
 *       for the team and never sent.</li>
 *   <li>Audited as {@code IMPORT_RESEND_REQUESTED} with the customer as {@code subjectUserId}, which
 *       puts it on the customer's admin page.</li>
 * </ul>
 *
 * <p>No name, email or file leaves this class towards the page: the preview greets
 * {@value ResendRequestEmail#NAME_PLACEHOLDER}.
 */
@Service
public class StuckCustomerResendService {

    /** How long after a request another one for the same customer and file, or layout, is refused. */
    static final Duration COOLDOWN = Duration.ofDays(7);

    /** Why a request cannot be sent now. */
    public enum Blocked {
        /** Not an active customer: staff, internal, suspended, stepped away or being deleted. */
        NOT_REACHABLE,
        /** The account's email address was never verified, so it may not be the customer's. */
        EMAIL_UNVERIFIED,
        /** The customer has switched statement emails off. */
        EMAILS_OFF,
        /** Asked within the last {@link #COOLDOWN} for this file or layout. */
        RECENTLY_ASKED
    }

    /**
     * What the admin sees before sending.
     *
     * @param email         the email, greeting {@value ResendRequestEmail#NAME_PLACEHOLDER}
     * @param blocked       why it cannot be sent now, or null when it can
     * @param lastAskedAt   the latest request for this file or layout within the cooldown, or null
     */
    public record ResendPreview(ResendRequestEmail.ResendEmailContent email, Blocked blocked, Instant lastAskedAt) {}

    /** The request that was queued. */
    public record ResendSent(UUID requestId, Instant requestedAt, boolean markedHandled) {}

    private final JdbcTemplate jdbc;
    private final NotificationService notifications;
    private final NotificationPreferenceResolver preferences;
    private final StuckCustomerService stuckCustomers;
    private final AuditService auditService;
    private final EmailProperties emailProperties;

    public StuckCustomerResendService(JdbcTemplate jdbc, NotificationService notifications,
                                      NotificationPreferenceResolver preferences, StuckCustomerService stuckCustomers,
                                      AuditService auditService, EmailProperties emailProperties) {
        this.jdbc = jdbc;
        this.notifications = notifications;
        this.preferences = preferences;
        this.stuckCustomers = stuckCustomers;
        this.auditService = auditService;
        this.emailProperties = emailProperties;
    }

    /** The email as it would go out, and whether it can. 404 when the episode is not on the list. */
    @Transactional(readOnly = true)
    public ResendPreview preview(UUID episodeId) {
        Target t = target(episodeId);
        Instant lastAsked = lastAskedWithinCooldown(t);
        return new ResendPreview(
                ResendRequestEmail.content(ResendRequestEmail.NAME_PLACEHOLDER, t.failedOn(), importUrl()),
                blocked(t, lastAsked), lastAsked);
    }

    /**
     * Queues the email. 404 when the episode is not on the list; 409 with the reason when it cannot
     * be sent now; 400 for a reason outside 15 to 500 characters.
     *
     * @param markHandled also mark the episode handled, as the "Handled" button does
     */
    @Transactional
    public ResendSent request(UUID episodeId, UUID actingAdminId, String rawReason, boolean markHandled) {
        String reason = OriginalStatementViewService.validReason(rawReason);
        Target first = target(episodeId);
        // One customer at a time: a second admin's request waits here, then sees the first one's
        // row and is refused, so two clicks at the same moment send one email.
        jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", rs -> null,
                "import-resend:" + first.userId());
        Target t = target(episodeId);
        Instant lastAsked = lastAskedWithinCooldown(t);
        Blocked blocked = blocked(t, lastAsked);
        if (blocked != null) throw new ApiException(HttpStatus.CONFLICT, refusal(blocked));

        Instant now = Instant.now();
        UUID requestId = jdbc.queryForObject("""
                INSERT INTO import_resend_requests
                    (user_id, episode_id, content_hash, layout_fingerprint, requested_by, reason, requested_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                RETURNING id
                """, UUID.class, t.userId(), episodeId, t.contentHash(), t.layout(), actingAdminId, reason,
                now.atOffset(ZoneOffset.UTC));

        Map<String, String> params = new HashMap<>();
        String firstName = ResendRequestEmail.firstNameOf(t.fullName());
        if (firstName != null) params.put("firstName", firstName);
        params.put("failedOn", t.failedOn().toString());
        List<UUID> queued = notifications.request(NotificationRequest.of(t.userId(),
                NotificationType.IMPORT_RESEND_REQUESTED, NotificationCategory.FINANCIAL, NotificationPriority.NORMAL,
                "IMPORT_RESEND_REQUEST_" + requestId, Set.of(NotificationChannel.EMAIL), params));
        // NotificationService never throws: an empty list is a request it did not queue. Undo the
        // row and say so, rather than record an email that will never go out.
        if (queued.isEmpty()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, ErrorCode.INTERNAL_ERROR,
                    "The email could not be queued. Nothing was sent; try again in a minute.");
        }

        Map<String, Object> audit = new HashMap<>();
        audit.put("actorId", String.valueOf(actingAdminId));
        audit.put("subjectUserId", t.userId().toString());
        audit.put("reason", reason);
        audit.put("requestId", requestId.toString());
        audit.put("reference", t.lastReference());
        if (t.layout() != null) audit.put("layout", t.layout());
        auditService.record(actingAdminId, "IMPORT_RESEND_REQUESTED", "StuckCustomerEpisode", episodeId, audit);

        boolean handled = markHandled && stuckCustomers.markHandled(episodeId, actingAdminId);
        return new ResendSent(requestId, now, handled);
    }

    private String importUrl() {
        return emailProperties.resolveBaseUrl(null) + "/app/imports/new";
    }

    private Blocked blocked(Target t, Instant lastAsked) {
        if (!t.customer() || !User.STATUS_ACTIVE.equals(t.status())) return Blocked.NOT_REACHABLE;
        if (!t.emailVerified()) return Blocked.EMAIL_UNVERIFIED;
        if (!preferences.isEnabled(t.userId(), NotificationCategory.FINANCIAL, NotificationChannel.EMAIL)) {
            return Blocked.EMAILS_OFF;
        }
        if (lastAsked != null) return Blocked.RECENTLY_ASKED;
        return null;
    }

    static String refusal(Blocked blocked) {
        return switch (blocked) {
            case NOT_REACHABLE -> "This customer can't be emailed: the account isn't an active customer account.";
            case EMAIL_UNVERIFIED -> "This customer hasn't verified their email address, so it may not be theirs. No email is sent to an unverified address.";
            case EMAILS_OFF -> "This customer has turned off statement emails, so no email was sent.";
            case RECENTLY_ASKED -> "This customer was already asked to resend this statement, or another of the same layout, in the last 7 days.";
        };
    }

    /** The latest request for this customer and file, or layout, within the cooldown; null if none. */
    private Instant lastAskedWithinCooldown(Target t) {
        OffsetDateTime at = jdbc.queryForObject("""
                SELECT max(requested_at) FROM import_resend_requests
                WHERE user_id = ? AND requested_at > ?
                  AND (content_hash = ? OR (layout_fingerprint IS NOT NULL AND layout_fingerprint = ?))
                """, OffsetDateTime.class, t.userId(), Instant.now().minus(COOLDOWN).atOffset(ZoneOffset.UTC),
                t.contentHash(), t.layout());
        return at == null ? null : at.toInstant();
    }

    /**
     * The episode as the list shows it, with what the email and the checks need. Throws 404 for an
     * episode that is not open or whose customer has imported since, as the "Handled" button does.
     */
    private Target target(UUID episodeId) {
        List<Target> found = jdbc.query("""
                SELECT e.user_id, e.content_hash, u.full_name, u.status, u.email_verified, u.timezone,
                       (%s) AS customer,
                       last.reference, last.created_at, last.layout_fingerprint
                FROM stuck_customer_episodes e
                JOIN users u ON u.id = e.user_id
                CROSS JOIN LATERAL (
                    SELECT s.reference, s.created_at, s.layout_fingerprint
                    FROM statement_analysis_sessions s
                    WHERE s.user_id = e.user_id AND s.content_hash = e.content_hash
                      AND s.source = 'CUSTOMER_IMPORT' AND s.outcome = 'FAILED'
                      AND s.created_at >= e.first_failed_at
                    ORDER BY s.created_at DESC, s.reference DESC LIMIT 1) last
                WHERE e.id = ? AND e.closed_at IS NULL
                  AND NOT EXISTS (SELECT 1 FROM statement_imports si
                                   WHERE si.user_id = e.user_id AND si.created_at >= e.first_failed_at)
                """.formatted(DashboardCustomerCounts.CUSTOMER), (rs, i) -> new Target(
                        rs.getObject("user_id", UUID.class),
                        rs.getString("content_hash"),
                        rs.getString("full_name"),
                        rs.getString("status"),
                        rs.getBoolean("email_verified"),
                        rs.getBoolean("customer"),
                        rs.getString("reference"),
                        rs.getObject("created_at", OffsetDateTime.class).toInstant()
                                .atZone(UserZone.of(rs.getString("timezone"))).toLocalDate(),
                        rs.getString("layout_fingerprint")),
                episodeId);
        if (found.isEmpty()) throw new ApiException(ErrorCode.NOT_FOUND);
        return found.get(0);
    }

    private record Target(UUID userId, String contentHash, String fullName, String status, boolean emailVerified, boolean customer,
                          String lastReference, LocalDate failedOn, String layout) {}
}
