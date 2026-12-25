package com.finora.sealedpass;

import com.finora.activation.ReportingDay;
import com.finora.service.FeatureFlagService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;

/**
 * The sealed pass totals for the admin referral page (design: "What we measure"). Read-only counts;
 * user ids only join the tables here and never leave.
 *
 * <p>Passes sent or opened by our own test accounts are left out. A friend who has deleted their account
 * still counts as joined and saved, because the pass keeps both dates. Saving again, buying Plus and
 * the ordinary sign-ups can only be read from accounts that still exist.
 */
@Service
public class SealedPassTotalsService {

    /** The design's review point: 20 people joined, or 60 days, whichever is first. */
    static final int REVIEW_CLAIMS = 20;
    static final int REVIEW_DAYS = 60;

    /** Our own accounts' passes are out. NULL people (deleted accounts) are in. */
    private static final String COUNTED = """
            WITH counted AS (
                SELECT p.* FROM sealed_passes p
                 WHERE NOT EXISTS (SELECT 1 FROM users u
                                    WHERE u.id IN (p.sender_user_id, p.claimed_by) AND u.internal_account)
            )
            """;

    private static final String PASSES_SQL = COUNTED + """
            SELECT count(*) AS made,
                   count(opened_at) AS opened,
                   count(not_ready_at) AS not_ready,
                   count(claimed_at) AS claimed,
                   count(*) FILTER (WHERE claimed_at <= ?::timestamptz - INTERVAL '7 days') AS claimed_a_week_ago,
                   count(*) FILTER (WHERE claimed_at <= ?::timestamptz - INTERVAL '7 days'
                                      AND used_at <= claimed_at + INTERVAL '7 days') AS saved_within_a_week,
                   count(used_at) AS saved,
                   count(*) FILTER (WHERE used_at <= ?::timestamptz - INTERVAL '30 days') AS saved_a_month_ago,
                   count(*) FILTER (WHERE used_at <= ?::timestamptz - INTERVAL '30 days' AND EXISTS (
                       SELECT 1 FROM statement_imports s
                        WHERE s.user_id = counted.claimed_by AND s.transactions_imported > 0
                          AND s.imported_at > counted.used_at
                          AND s.imported_at <= counted.used_at + INTERVAL '30 days'
                          AND s.content_hash IS DISTINCT FROM counted.content_hash
                          AND NOT EXISTS (SELECT 1 FROM transactions t
                                           WHERE t.statement_import_id = s.id AND t.source = 'GMAIL_IMPORT'))) AS saved_again,
                   count(*) FILTER (WHERE EXISTS (SELECT 1 FROM payments y
                                                   WHERE y.user_id = counted.claimed_by AND y.status = 'SUCCESS')
                       -- A store purchase leaves no payments row, only the subscription it started.
                       OR EXISTS (SELECT 1 FROM subscriptions b JOIN plans l ON l.id = b.plan_id
                                   WHERE b.user_id = counted.claimed_by AND b.payment_provider = 'REVENUECAT'
                                     AND b.status <> 'TRIAL' AND l.code <> 'FREE')) AS bought,
                   (SELECT count(f.used_at) FROM (SELECT used_at FROM counted WHERE claimed_at IS NOT NULL
                                                   ORDER BY claimed_at, id LIMIT ?) f) AS first_saved,
                   min(created_at) AS first_made
              FROM counted
            """;

    /** Everyone else who signed up in a week (Monday to Sunday, reporting zone) in which a pass was opened. */
    private static final String OTHERS_SQL = COUNTED + """
            , weeks AS (
                SELECT DISTINCT date_trunc('week', claimed_at AT TIME ZONE ?) AS week FROM counted WHERE claimed_at IS NOT NULL
            )
            SELECT count(*) AS joined,
                   count(*) FILTER (WHERE EXISTS (
                       SELECT 1 FROM statement_imports s
                        WHERE s.user_id = u.id AND s.transactions_imported > 0
                          AND s.imported_at <= u.created_at + INTERVAL '7 days'
                          AND NOT EXISTS (SELECT 1 FROM transactions t
                                           WHERE t.statement_import_id = s.id AND t.source = 'GMAIL_IMPORT'))) AS saved
              FROM users u
             WHERE u.account_scope = 'USER' AND u.internal_account = false
               AND u.status NOT IN ('PENDING_DELETION', 'DELETED')
               AND u.created_at <= ?::timestamptz - INTERVAL '7 days'
               AND date_trunc('week', u.created_at AT TIME ZONE ?) IN (SELECT week FROM weeks)
               AND NOT EXISTS (SELECT 1 FROM sealed_passes p WHERE p.claimed_by = u.id)
            """;

    private final JdbcTemplate jdbc;
    private final FeatureFlagService flags;
    private final ReportingDay reportingDay;

    public SealedPassTotalsService(JdbcTemplate jdbc, FeatureFlagService flags, ReportingDay reportingDay) {
        this.jdbc = jdbc;
        this.flags = flags;
        this.reportingDay = reportingDay;
    }

    @Transactional(readOnly = true)
    public SealedPassTotalsDto totals() {
        OffsetDateTime now = reportingDay.now().atZone(reportingDay.zone()).toOffsetDateTime();
        String zone = reportingDay.zone().getId();
        int[] others = jdbc.queryForObject(OTHERS_SQL,
                (rs, n) -> new int[] {rs.getInt("joined"), rs.getInt("saved")}, zone, now, zone);
        return jdbc.queryForObject(PASSES_SQL, (rs, n) -> {
            OffsetDateTime firstMade = rs.getObject("first_made", OffsetDateTime.class);
            return new SealedPassTotalsDto(flags.isEnabled(SealedPass.FLAG), rs.getInt("made"), rs.getInt("opened"),
                    rs.getInt("not_ready"), rs.getInt("claimed"), rs.getInt("claimed_a_week_ago"),
                    rs.getInt("saved_within_a_week"), rs.getInt("saved"), rs.getInt("saved_a_month_ago"),
                    rs.getInt("saved_again"), rs.getInt("bought"), others[0], others[1], rs.getInt("first_saved"),
                    firstMade == null ? null : firstMade.atZoneSameInstant(reportingDay.zone()).toLocalDate().plusDays(REVIEW_DAYS));
        }, now, now, now, now, REVIEW_CLAIMS);
    }
}
