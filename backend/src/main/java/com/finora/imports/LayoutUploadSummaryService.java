package com.finora.imports;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;

/**
 * Who has run into a flagged layout since it was flagged, in counts: how many customer uploads, how
 * many customers and files, how many of those customers imported anything afterwards, how many had a
 * day-old account, and whether the send-to-our-team offer (V343) was made and taken.
 *
 * <p>It answers on the review-queue row what used to take a read-only production query: whether a
 * flag is one stuck customer retrying one file, or many customers on a layout that changed. Counts
 * and flags only. No user id, name, email or file name leaves this class.
 *
 * <h2>Since when</h2>
 *
 * <p>The window opens at the upload that raised the current flag, not at {@code review_flagged_at}.
 * An upload's evidence row is written before the layout is flagged, so its {@code created_at} is
 * earlier than the flag time. The start is:
 * <ul>
 *   <li>the earliest upload the flag names, as the source of one of its reasons (V270) or as its
 *       latest upload. The first reason's source is the upload that raised the flag. No clock is
 *       compared, so servers whose clocks differ slightly cannot move it;</li>
 *   <li>for a flag that names no upload (raised before V270), the newest customer upload of the
 *       layout recorded at or before the flag time, which is the one that raised it, or the flag time
 *       when there is none.</li>
 * </ul>
 *
 * <p>Only customer uploads count. An admin's Layout Studio upload never registers or flags a layout.
 */
@Service
public class LayoutUploadSummaryService {

    /** A customer whose account was at most this old at their first upload of the layout counts as new. */
    static final String NEW_ACCOUNT_WINDOW = "24 hours";

    /** At most this many distinct app builds are listed for the offer. */
    static final int OFFER_CLIENT_LIMIT = 5;

    private final JdbcTemplate jdbc;

    public LayoutUploadSummaryService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * @param since                 where the window opens (see the class comment)
     * @param uploads               customer uploads of the layout since then
     * @param failed                of those, how many failed to read (outcome FAILED)
     * @param fromDeletedAccounts   of those, how many belong to an account deleted since; they count
     *                              as uploads but not as customers or files
     * @param customers             distinct customers
     * @param files                 distinct files, by content hash
     * @param newAccounts           customers whose account was at most a day old at their first upload
     *                              of the layout
     * @param importedSince         customers who confirmed an import of any statement after their first
     *                              upload of the layout
     * @param firstUpload           the earliest upload in the window; null when there is none
     * @param lastUpload            the latest upload in the window; null when there is none
     * @param offersMade            uploads on which the send-to-our-team offer was made (V343)
     * @param offersTaken           uploads whose offer the customer took
     * @param offerClients          the distinct app builds the offers went back to, newest first, at most
     *                              {@value #OFFER_CLIENT_LIMIT}: an old phone build shows no offer
     */
    public record UploadSummary(Instant since, long uploads, long failed, long fromDeletedAccounts,
                                long customers, long files, long newAccounts, long importedSince,
                                Instant firstUpload, Instant lastUpload, long offersMade, long offersTaken,
                                List<String> offerClients) {}

    /** The summary for a layout under review; null when the layout is not flagged. */
    @Transactional(readOnly = true)
    public UploadSummary summaryOf(String fingerprint) {
        if (fingerprint == null) return null;
        List<Instant> since = jdbc.query("""
                SELECT COALESCE(
                    (SELECT min(s.created_at) FROM statement_analysis_sessions s
                      WHERE s.reference = r.review_analysis_reference
                         OR s.reference IN (SELECT value FROM
                                jsonb_each_text(COALESCE(r.review_reason_sources, '{}'::jsonb)))),
                    LEAST(r.review_flagged_at,
                          (SELECT max(s.created_at) FROM statement_analysis_sessions s
                            WHERE s.layout_fingerprint = r.fingerprint AND s.source = 'CUSTOMER_IMPORT'
                              AND s.created_at <= r.review_flagged_at)))
                FROM layout_registry r
                WHERE r.fingerprint = ? AND r.needs_review
                """, (rs, i) -> instant(rs.getObject(1, OffsetDateTime.class)), fingerprint);
        if (since.isEmpty() || since.get(0) == null) return null;
        Instant start = since.get(0);
        OffsetDateTime from = start.atOffset(ZoneOffset.UTC);

        UploadSummary counts = jdbc.queryForObject("""
                WITH uploads AS (
                    SELECT user_id, content_hash, outcome, created_at, review_offered_at, review_offer_accepted_at
                    FROM statement_analysis_sessions
                    WHERE layout_fingerprint = ? AND source = 'CUSTOMER_IMPORT' AND created_at >= ?
                ), per_customer AS (
                    SELECT user_id, min(created_at) AS first_at FROM uploads
                    WHERE user_id IS NOT NULL GROUP BY user_id
                )
                SELECT count(*) AS uploads,
                       count(*) FILTER (WHERE outcome = 'FAILED') AS failed,
                       count(*) FILTER (WHERE user_id IS NULL) AS deleted,
                       count(DISTINCT user_id) AS customers,
                       count(DISTINCT content_hash) AS files,
                       (SELECT count(*) FROM per_customer pc JOIN users u ON u.id = pc.user_id
                         WHERE u.created_at >= pc.first_at - CAST(? AS INTERVAL)) AS new_accounts,
                       (SELECT count(*) FROM per_customer pc
                         WHERE EXISTS (SELECT 1 FROM statement_imports si
                                        WHERE si.user_id = pc.user_id AND si.created_at >= pc.first_at)) AS imported,
                       min(created_at) AS first_at,
                       max(created_at) AS last_at,
                       count(*) FILTER (WHERE review_offered_at IS NOT NULL) AS offered,
                       count(*) FILTER (WHERE review_offer_accepted_at IS NOT NULL) AS taken
                FROM uploads
                """, (rs, i) -> new UploadSummary(start, rs.getLong("uploads"), rs.getLong("failed"),
                        rs.getLong("deleted"), rs.getLong("customers"), rs.getLong("files"),
                        rs.getLong("new_accounts"), rs.getLong("imported"), instant(rs.getObject("first_at", OffsetDateTime.class)),
                        instant(rs.getObject("last_at", OffsetDateTime.class)), rs.getLong("offered"), rs.getLong("taken"), List.of()),
                fingerprint, from, NEW_ACCOUNT_WINDOW);

        List<String> clients = jdbc.queryForList("""
                SELECT review_offer_client FROM statement_analysis_sessions
                WHERE layout_fingerprint = ? AND source = 'CUSTOMER_IMPORT' AND created_at >= ?
                  AND review_offered_at IS NOT NULL AND review_offer_client IS NOT NULL
                GROUP BY review_offer_client
                ORDER BY max(review_offered_at) DESC
                LIMIT ?
                """, String.class, fingerprint, from, OFFER_CLIENT_LIMIT);

        return new UploadSummary(counts.since(), counts.uploads(), counts.failed(), counts.fromDeletedAccounts(),
                counts.customers(), counts.files(), counts.newAccounts(), counts.importedSince(),
                counts.firstUpload(), counts.lastUpload(), counts.offersMade(), counts.offersTaken(),
                List.copyOf(clients));
    }

    private static Instant instant(OffsetDateTime t) {
        return t == null ? null : t.toInstant();
    }
}
