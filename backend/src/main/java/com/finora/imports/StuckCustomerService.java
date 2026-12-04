package com.finora.imports;

import com.finora.service.AuditService;
import com.finora.service.DashboardCustomerCounts;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * A customer stuck on an upload: the same file failed to read for them at least
 * {@value #ATTEMPTS} times within {@link #WINDOW}, and they have imported nothing since the first of
 * those failures (V350). Such a customer goes onto the admin "Needs a decision" page, and the
 * admins who triage imports get one email when the episode opens -- while the customer may still be
 * in the app -- instead of finding four separate traces later.
 *
 * <h2>Why only failures</h2>
 *
 * <p>A file is only known on a failed upload: {@code content_hash} is written by
 * {@code ImportService.recordParseFailure} and by nothing else. A read that succeeded put a review
 * screen in front of the customer, which is not being stuck.
 *
 * <h2>How an episode ends</h2>
 *
 * <ul>
 *   <li>The customer imports anything after the episode's first failure: it leaves the list at once
 *       (the list checks), and the row is closed as {@code IMPORTED} when the same file makes them
 *       stuck again. Only failures after their latest import count towards that.</li>
 *   <li>An admin marks it handled ({@link #markHandled}, audited). Failures before that do not open
 *       a new episode: the customer has to fail {@value #ATTEMPTS} more times after it to come back.</li>
 * </ul>
 *
 * <h2>Customers only</h2>
 *
 * <p>Only a customer by {@link DashboardCustomerCounts#CUSTOMER} -- the admin home's rule -- opens an
 * episode or shows on the list: not staff, not an account marked internal (testers, store-review
 * robots), not one pending deletion. A tester retrying a bad file would otherwise email the triage
 * team about a "customer", and home would count them. The list applies the rule at read time, so a
 * customer marked internal or asking for deletion after their episode opened leaves it at once.
 *
 * <p>No user id, name, email, file name or file hash leaves this class: the list carries upload
 * references, failure codes, the layout and times.
 *
 * <h2>Never costs an upload</h2>
 *
 * <p>{@link #onFailedUpload} runs in its own transaction and swallows its own failures, like
 * {@link LayoutReviewService}. The email goes out after that transaction commits, and only from the
 * call whose insert opened the episode.
 */
@Service
public class StuckCustomerService {

    private static final Logger log = LoggerFactory.getLogger(StuckCustomerService.class);

    /** Failed reads of one file that make a customer stuck. */
    static final int ATTEMPTS = 3;

    /** The failures have to fall within this long of each other, counting back from the latest. */
    static final Duration WINDOW = Duration.ofMinutes(10);

    /** A customer whose account was at most this old at the episode's first failure counts as new. */
    static final Duration NEW_ACCOUNT = Duration.ofHours(24);

    /** At most this many open episodes are listed; the list is expected to be a handful. The admin
     *  portal mirrors it (STUCK_LIST_LIMIT) to show "200+" rather than a count it cannot know. */
    static final int LIST_LIMIT = 200;

    private final JdbcTemplate jdbc;
    private final TransactionTemplate ownTransaction;
    private final StuckCustomerAlertService alerts;
    private final AuditService auditService;

    public StuckCustomerService(JdbcTemplate jdbc, PlatformTransactionManager transactionManager,
                                StuckCustomerAlertService alerts, AuditService auditService) {
        this.jdbc = jdbc;
        this.ownTransaction = new TransactionTemplate(transactionManager);
        this.ownTransaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        this.alerts = alerts;
        this.auditService = auditService;
    }

    /**
     * One stuck customer, as the "Needs a decision" page lists it.
     *
     * @param id              the episode, which {@link #markHandled} takes
     * @param firstFailedAt   the episode's first failed read
     * @param lastFailedAt    the latest failed read of the file, the episode's or later
     * @param attempts        failed reads of the file since the episode's first
     * @param lastReference   the latest failed read's upload reference (it opens its trace, which
     *                        groups every upload of the file)
     * @param lastFailureCode its failure code, as Import Trace shows it
     * @param layout          its layout fingerprint; null when no table was located
     * @param newAccount      the account was at most a day old at the first failure
     * @param detectedAt      when the episode opened (the alert's time)
     * @param lastAskedAt     when an admin last asked this customer to resend this file
     *                        ({@link StuckCustomerResendService}), or null
     */
    public record StuckCustomer(UUID id, Instant firstFailedAt, Instant lastFailedAt, long attempts,
                                String lastReference, String lastFailureCode, String layout,
                                boolean newAccount, Instant detectedAt, Instant lastAskedAt) {}

    /** What the alert says about an episode that has just opened. */
    record Opened(long attempts, Instant firstFailedAt, Instant lastFailedAt, String lastFailureCode,
                  String layout, boolean newAccount, List<String> references) {}

    /**
     * Called after a customer's failed upload of {@code contentHash} was recorded as
     * {@code reference}. Opens an episode, and sends its one email, when this failure makes the
     * customer stuck. Never throws.
     */
    public void onFailedUpload(UUID userId, String contentHash, String reference) {
        if (userId == null || contentHash == null || reference == null) return;
        try {
            Opened opened = ownTransaction.execute(status -> detect(userId, contentHash, reference));
            if (opened != null) alerts.alertCustomerStuck(opened);
        } catch (RuntimeException e) {
            log.warn("Could not check whether failed upload {} left its customer stuck", reference, e);
        }
    }

    private Opened detect(UUID userId, String contentHash, String reference) {
        Boolean customer = jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM users u WHERE u.id = ? AND "
                + DashboardCustomerCounts.CUSTOMER + ")", Boolean.class, userId);
        if (!Boolean.TRUE.equals(customer)) return null;

        List<OffsetDateTime> at = jdbc.query("""
                SELECT created_at FROM statement_analysis_sessions
                WHERE reference = ? AND user_id = ? AND content_hash = ?
                  AND source = 'CUSTOMER_IMPORT' AND outcome = 'FAILED'
                """, (rs, i) -> rs.getObject(1, OffsetDateTime.class), reference, userId, contentHash);
        if (at.isEmpty()) return null;
        OffsetDateTime latest = at.get(0);

        // Only failures after the customer's latest import count: one who imported anything since a
        // failure got past it. And failures before an admin last marked this customer and file
        // handled belong to that episode: being stuck again takes ATTEMPTS new ones.
        List<Failure> window = jdbc.query("""
                SELECT reference, created_at, failure_code, layout_fingerprint
                FROM statement_analysis_sessions
                WHERE user_id = ? AND content_hash = ? AND source = 'CUSTOMER_IMPORT' AND outcome = 'FAILED'
                  AND created_at >= ? AND created_at <= ?
                  AND created_at > COALESCE((SELECT max(e.closed_at) FROM stuck_customer_episodes e
                                              WHERE e.user_id = ? AND e.content_hash = ?
                                                AND e.close_reason = 'HANDLED'), '-infinity'::timestamptz)
                  AND created_at > COALESCE((SELECT max(si.created_at) FROM statement_imports si
                                              WHERE si.user_id = ?), '-infinity'::timestamptz)
                ORDER BY created_at, reference
                """, (rs, i) -> new Failure(rs.getString("reference"), rs.getObject("created_at", OffsetDateTime.class),
                        rs.getString("failure_code"), rs.getString("layout_fingerprint")),
                userId, contentHash, latest.minus(WINDOW), latest, userId, contentHash, userId);
        if (window.size() < ATTEMPTS) return null;
        OffsetDateTime first = window.get(0).at();

        // An open episode the customer has since got past by importing: closed, so this one can open.
        jdbc.update("""
                UPDATE stuck_customer_episodes e SET closed_at = ?, close_reason = 'IMPORTED'
                WHERE e.user_id = ? AND e.content_hash = ? AND e.closed_at IS NULL
                  AND EXISTS (SELECT 1 FROM statement_imports si
                               WHERE si.user_id = e.user_id AND si.created_at >= e.first_failed_at)
                """, now(), userId, contentHash);

        List<UUID> inserted = jdbc.queryForList("""
                INSERT INTO stuck_customer_episodes (user_id, content_hash, first_failed_at, detected_at, detected_reference)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (user_id, content_hash) WHERE closed_at IS NULL DO NOTHING
                RETURNING id
                """, UUID.class, userId, contentHash, first, now(), reference);
        if (inserted.isEmpty()) return null;

        Failure last = window.get(window.size() - 1);
        Boolean newAccount = jdbc.queryForObject("""
                SELECT created_at >= ? FROM users WHERE id = ?
                """, Boolean.class, first.minus(NEW_ACCOUNT), userId);
        return new Opened(window.size(), first.toInstant(), last.at().toInstant(), last.failureCode(),
                last.layout(), Boolean.TRUE.equals(newAccount), window.stream().map(Failure::reference).toList());
    }

    /** The open episodes whose customer has imported nothing since, the latest failure first. */
    @Transactional(readOnly = true)
    public List<StuckCustomer> open() {
        return jdbc.query("""
                SELECT e.id, e.first_failed_at, e.detected_at,
                       (u.created_at >= e.first_failed_at - CAST(? AS INTERVAL)) AS new_account,
                       stats.attempts, last.reference, last.created_at AS last_at, last.failure_code,
                       last.layout_fingerprint,
                       (SELECT max(r.requested_at) FROM import_resend_requests r
                         WHERE r.user_id = e.user_id AND r.content_hash = e.content_hash) AS last_asked_at
                FROM stuck_customer_episodes e
                JOIN users u ON u.id = e.user_id
                CROSS JOIN LATERAL (
                    SELECT count(*) AS attempts FROM statement_analysis_sessions s
                    WHERE s.user_id = e.user_id AND s.content_hash = e.content_hash
                      AND s.source = 'CUSTOMER_IMPORT' AND s.outcome = 'FAILED'
                      AND s.created_at >= e.first_failed_at) stats
                CROSS JOIN LATERAL (
                    SELECT s.reference, s.created_at, s.failure_code, s.layout_fingerprint
                    FROM statement_analysis_sessions s
                    WHERE s.user_id = e.user_id AND s.content_hash = e.content_hash
                      AND s.source = 'CUSTOMER_IMPORT' AND s.outcome = 'FAILED'
                      AND s.created_at >= e.first_failed_at
                    ORDER BY s.created_at DESC, s.reference DESC LIMIT 1) last
                WHERE e.closed_at IS NULL
                  AND NOT EXISTS (SELECT 1 FROM statement_imports si
                                   WHERE si.user_id = e.user_id AND si.created_at >= e.first_failed_at)
                  AND (%s)
                ORDER BY last.created_at DESC, e.id
                LIMIT ?
                """.formatted(DashboardCustomerCounts.CUSTOMER), (rs, i) -> new StuckCustomer(
                        rs.getObject("id", UUID.class),
                        rs.getObject("first_failed_at", OffsetDateTime.class).toInstant(),
                        rs.getObject("last_at", OffsetDateTime.class).toInstant(),
                        rs.getLong("attempts"),
                        rs.getString("reference"),
                        rs.getString("failure_code"),
                        rs.getString("layout_fingerprint"),
                        rs.getBoolean("new_account"),
                        rs.getObject("detected_at", OffsetDateTime.class).toInstant(),
                        lastAsked(rs.getObject("last_asked_at", OffsetDateTime.class))),
                NEW_ACCOUNT.toHours() + " hours", LIST_LIMIT);
    }

    /**
     * An admin has dealt with this stuck customer: the episode leaves the list. Audited.
     *
     * @return false when there is no open episode with this id (already handled, or closed by an import)
     */
    @Transactional
    public boolean markHandled(UUID episodeId, UUID actingAdminId) {
        int updated = jdbc.update("""
                UPDATE stuck_customer_episodes
                SET closed_at = ?, close_reason = 'HANDLED', closed_by = ?
                WHERE id = ? AND closed_at IS NULL
                """, now(), actingAdminId, episodeId);
        if (updated == 0) return false;
        auditService.record(actingAdminId, "STUCK_CUSTOMER_HANDLED", "StuckCustomerEpisode", episodeId,
                Map.of("actorId", String.valueOf(actingAdminId)));
        return true;
    }

    /** Account deletion: the customer's episodes and resend requests go (users are anonymized, not
     *  deleted). The requests first: their episode link would only be set to null. */
    @Transactional
    public int forgetUser(UUID userId) {
        int requests = jdbc.update("DELETE FROM import_resend_requests WHERE user_id = ?", userId);
        return requests + jdbc.update("DELETE FROM stuck_customer_episodes WHERE user_id = ?", userId);
    }

    private static Instant lastAsked(OffsetDateTime at) {
        return at == null ? null : at.toInstant();
    }

    /**
     * The application's clock, not the database's: every time these rows are compared with (an
     * upload's, an import's) is set by the application ({@code Instant.now()} on the entity), and
     * comparing across two clocks can put a failure on the wrong side of a "handled" mark.
     */
    private static OffsetDateTime now() {
        return Instant.now().atOffset(java.time.ZoneOffset.UTC);
    }

    private record Failure(String reference, OffsetDateTime at, String failureCode, String layout) {}
}
