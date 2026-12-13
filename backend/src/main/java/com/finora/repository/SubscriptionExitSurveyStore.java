package com.finora.repository;

import com.finora.entity.ClientPlatform;
import com.finora.entity.SubscriptionExitSurvey;
import com.finora.entity.SubscriptionExitSurvey.EndedReason;
import com.finora.entity.SubscriptionExitSurvey.Provider;
import com.finora.entity.SubscriptionExitSurvey.Reason;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * {@code subscription_exit_surveys} (V375), and the one rule for "this customer has no paid plan running" that both
 * finding an ending and showing the card use.
 *
 * <p>Plain SQL: every change is one conditional UPDATE, so the database decides which of two devices got there first.
 */
@Repository
public class SubscriptionExitSurveyStore {

    /**
     * A subscription row ({@code s}) with no paid plan running. ACTIVE only, so a paused plan and one whose payment is
     * being retried do not count as ended. The provider is cleared whenever paid access ends; the one case where it
     * stays is a refunded store purchase, which is put on Free at once (RevenueCatWebhookDispatcher
     * .endAccessIfCurrentPeriodRefunded).
     */
    static final String NO_PAID_PLAN_RUNNING = """
            s.deleted_at IS NULL AND s.status = 'ACTIVE'
            AND (s.payment_provider IS NULL OR s.payment_provider = 'ADMIN_GRANT'
                 OR s.plan_id = (SELECT id FROM plans WHERE code = 'FREE'))
            """;

    /** A real customer ({@code u}): not staff, not deleted, not one of our own test accounts. */
    static final String REAL_CUSTOMER =
            "u.account_scope = 'USER' AND u.status <> 'DELETED' AND NOT u.internal_account ";

    /** The waiting time before showing {@code :showing} is over. The first showing never waits. */
    private static final String WAIT_IS_OVER = "(:showing = 1 OR x.last_dismissed_at <= :remindBefore)";

    /** A paid-until date that has passed with no paid plan running, and no row for it yet. */
    public record EndedPlan(UUID userId, UUID subscriptionId, LocalDate paidUntil) {}

    private final NamedParameterJdbcTemplate jdbc;

    public SubscriptionExitSurveyStore(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Candidates only: the date alone does not prove the plan was paid for, see SubscriptionExitSurveyFinder. Only
     * accounts that can sign in: one that is suspended or closed could never answer, and is found if it comes back.
     */
    public List<EndedPlan> findEndedWithoutSurvey(LocalDate oldest, LocalDate today) {
        return jdbc.query("""
                SELECT s.user_id, s.id, s.renewal_date
                FROM subscriptions s JOIN users u ON u.id = s.user_id
                WHERE s.renewal_date BETWEEN :oldest AND :today AND
                """ + NO_PAID_PLAN_RUNNING + " AND " + REAL_CUSTOMER + """
                  AND u.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM subscription_exit_surveys x
                                  WHERE x.user_id = s.user_id AND x.paid_until = s.renewal_date)
                ORDER BY s.renewal_date, s.id
                """,
                new MapSqlParameterSource("oldest", oldest).addValue("today", today),
                (rs, i) -> new EndedPlan(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                        rs.getObject(3, LocalDate.class)));
    }

    /** @return false when this ending already has its row. */
    public boolean insertIfAbsent(UUID userId, LocalDate paidUntil, String planCode, String billingCycle,
                                  Provider provider, EndedReason endedReason) {
        return jdbc.update("""
                INSERT INTO subscription_exit_surveys (user_id, paid_until, plan_code, billing_cycle, provider, ended_reason)
                VALUES (:userId, :paidUntil, :planCode, :billingCycle, :provider, :endedReason)
                ON CONFLICT (user_id, paid_until) DO NOTHING
                """,
                new MapSqlParameterSource("userId", userId).addValue("paidUntil", paidUntil)
                        .addValue("planCode", planCode, Types.VARCHAR).addValue("billingCycle", billingCycle, Types.VARCHAR)
                        .addValue("provider", provider.name()).addValue("endedReason", endedReason.name())) == 1;
    }

    /**
     * The card to show this customer now, or empty. Matching the row's date to the subscription's own is what drops a
     * survey when the customer pays again: the date moves, so the old row no longer matches.
     *
     * @param firstShowingFrom the oldest ending that may still be shown for the first time
     * @param lapsedBefore     a survey first shown before this has run out
     * @param remindBefore     a first "Not now" must be older than this
     */
    public Optional<SubscriptionExitSurvey> findShowable(UUID userId, LocalDate firstShowingFrom, Instant lapsedBefore,
                                                         Instant remindBefore) {
        return jdbc.query("SELECT x.* FROM subscription_exit_surveys x "
                        + "JOIN subscriptions s ON s.user_id = x.user_id AND s.renewal_date = x.paid_until "
                        + "JOIN users u ON u.id = x.user_id WHERE x.user_id = :userId AND "
                        + NO_PAID_PLAN_RUNNING + " AND " + REAL_CUSTOMER + """
                        AND x.answered_at IS NULL AND x.dismissed_count < 2
                        AND (x.dismissed_count = 0 OR x.last_dismissed_at <= :remindBefore)
                        AND CASE WHEN x.first_shown_at IS NULL THEN x.paid_until >= :firstShowingFrom
                                 ELSE x.first_shown_at > :lapsedBefore END
                        ORDER BY x.paid_until DESC LIMIT 1
                        """,
                new MapSqlParameterSource("userId", userId).addValue("firstShowingFrom", firstShowingFrom)
                        .addValue("lapsedBefore", utc(lapsedBefore)).addValue("remindBefore", utc(remindBefore)),
                ROW).stream().findFirst();
    }

    /** The card for showing {@code showing} (1 or 2) is on screen. A repeat, or a showing already closed, does nothing. */
    public boolean markShown(UUID id, UUID userId, int showing, Instant now, Instant remindBefore) {
        return jdbc.update("""
                UPDATE subscription_exit_surveys x
                SET shown_count = GREATEST(x.shown_count, :showing), first_shown_at = COALESCE(x.first_shown_at, :now)
                WHERE x.id = :id AND x.user_id = :userId AND x.answered_at IS NULL AND x.shown_count < :showing
                  AND x.dismissed_count = :showing - 1 AND
                """ + WAIT_IS_OVER, showing(id, userId, showing, now, remindBefore)) == 1;
    }

    /**
     * "Not now" on showing {@code showing}. Naming the showing is what keeps the second one safe: the same press from
     * another device still says 1, and 1 is already closed.
     */
    public boolean dismiss(UUID id, UUID userId, int showing, Instant now, Instant remindBefore) {
        return jdbc.update("""
                UPDATE subscription_exit_surveys x
                SET dismissed_count = :showing, shown_count = GREATEST(x.shown_count, :showing),
                    first_shown_at = COALESCE(x.first_shown_at, :now), last_dismissed_at = :now
                WHERE x.id = :id AND x.user_id = :userId AND x.answered_at IS NULL
                  AND x.dismissed_count = :showing - 1 AND
                """ + WAIT_IS_OVER, showing(id, userId, showing, now, remindBefore)) == 1;
    }

    /** Saves the first answer. @return false when it was already answered (the first answer stands). */
    public boolean answer(UUID id, UUID userId, Reason reason, String comment, ClientPlatform platform,
                          String appVersion, Instant now) {
        return jdbc.update("""
                UPDATE subscription_exit_surveys
                SET answered_at = :now, reason = :reason, comment = :comment, answer_platform = :platform,
                    answer_app_version = :appVersion, first_shown_at = COALESCE(first_shown_at, :now),
                    shown_count = GREATEST(shown_count, 1)
                WHERE id = :id AND user_id = :userId AND answered_at IS NULL
                """,
                new MapSqlParameterSource("id", id).addValue("userId", userId).addValue("now", utc(now))
                        .addValue("reason", reason.name()).addValue("comment", comment, Types.VARCHAR)
                        .addValue("platform", platform.name()).addValue("appVersion", appVersion, Types.VARCHAR)) == 1;
    }

    public boolean existsForUser(UUID id, UUID userId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM subscription_exit_surveys WHERE id = :id AND user_id = :userId)",
                new MapSqlParameterSource("id", id).addValue("userId", userId), Boolean.class));
    }

    public Optional<SubscriptionExitSurvey> findById(UUID id) {
        return jdbc.query("SELECT * FROM subscription_exit_surveys WHERE id = :id",
                new MapSqlParameterSource("id", id), ROW).stream().findFirst();
    }

    /** For the data export, newest first. */
    public List<SubscriptionExitSurvey> findByUserId(UUID userId) {
        return jdbc.query("SELECT * FROM subscription_exit_surveys WHERE user_id = :userId ORDER BY paid_until DESC",
                new MapSqlParameterSource("userId", userId), ROW);
    }

    /** AccountPurgeSweepService. */
    public int deleteByUserId(UUID userId) {
        return jdbc.update("DELETE FROM subscription_exit_surveys WHERE user_id = :userId",
                new MapSqlParameterSource("userId", userId));
    }

    // ---- Retention (SubscriptionExitSurveyRetentionSweep) ----

    /** The customer's words go; the reason they picked stays. @return how many comments were removed. */
    public int deleteCommentsAnsweredBefore(Instant cutoff) {
        return jdbc.update("UPDATE subscription_exit_surveys SET comment = NULL "
                        + "WHERE comment IS NOT NULL AND answered_at < :cutoff",
                new MapSqlParameterSource("cutoff", utc(cutoff)));
    }

    /**
     * Deletes whole rows and adds them to the yearly totals, in one statement: a row is never counted twice or lost,
     * even if two servers run this at once. Only the customers the admin page counts are added to the totals.
     *
     * @return how many rows were deleted.
     */
    public int replaceWithTotalsCreatedBefore(Instant cutoff) {
        Integer deleted = jdbc.queryForObject("""
                WITH gone AS (
                    DELETE FROM subscription_exit_surveys x USING users u
                    WHERE u.id = x.user_id AND x.created_at < :cutoff
                    RETURNING x.paid_until, x.first_shown_at, x.answered_at, x.reason, (""" + REAL_CUSTOMER + """
                    ) AS real_customer
                ), added AS (
                    INSERT INTO subscription_exit_survey_totals AS t (ended_year, measure, total)
                    SELECT EXTRACT(YEAR FROM g.paid_until), m.measure, count(*)
                    FROM gone g CROSS JOIN LATERAL (VALUES
                        ('ELIGIBLE', true), ('SEEN', g.first_shown_at IS NOT NULL),
                        ('RESPONSES', g.answered_at IS NOT NULL), (g.reason, g.reason IS NOT NULL)) AS m(measure, applies)
                    WHERE g.real_customer AND m.applies
                    GROUP BY 1, 2
                    ON CONFLICT (ended_year, measure) DO UPDATE SET total = t.total + EXCLUDED.total
                )
                SELECT count(*) FROM gone
                """, new MapSqlParameterSource("cutoff", utc(cutoff)), Integer.class);
        return deleted == null ? 0 : deleted;
    }

    /** One count kept from deleted rows. {@code measure} is ELIGIBLE, SEEN, RESPONSES or a {@link Reason}. */
    public record YearTotal(int year, String measure, long total) {}

    /** Newest year first, and within a year the largest count first. */
    public List<YearTotal> yearTotals() {
        return jdbc.query("SELECT ended_year, measure, total FROM subscription_exit_survey_totals "
                        + "ORDER BY ended_year DESC, total DESC, measure",
                (rs, i) -> new YearTotal(rs.getInt(1), rs.getString(2), rs.getLong(3)));
    }

    // ---- Admin page ----

    /** The admin page's filters; every one may be null. Dates are the day the paid plan ended, both ends included. */
    public record Filter(LocalDate from, LocalDate to, String planCode, String billingCycle, Provider provider,
                         EndedReason endedReason) {}

    public record Totals(long eligible, long seen, long answered) {}

    /** One value of a column and how many rows have it. */
    public record Count(String value, long total) {}

    private static final String FILTERED = """
            FROM subscription_exit_surveys x JOIN users u ON u.id = x.user_id
            WHERE (CAST(:from AS date) IS NULL OR x.paid_until >= :from)
              AND (CAST(:to AS date) IS NULL OR x.paid_until <= :to)
              AND (CAST(:planCode AS varchar) IS NULL OR x.plan_code = :planCode)
              AND (CAST(:billingCycle AS varchar) IS NULL OR x.billing_cycle = :billingCycle)
              AND (CAST(:provider AS varchar) IS NULL OR x.provider = :provider)
              AND (CAST(:endedReason AS varchar) IS NULL OR x.ended_reason = :endedReason)
              AND\s""" + REAL_CUSTOMER;

    public Totals totals(Filter filter) {
        return jdbc.queryForObject("SELECT count(*), count(x.first_shown_at), count(x.answered_at) " + FILTERED,
                params(filter), (rs, i) -> new Totals(rs.getLong(1), rs.getLong(2), rs.getLong(3)));
    }

    /** What customers picked, most common first. */
    public List<Count> countByReason(Filter filter) {
        return count("x.reason", filter, "AND x.answered_at IS NOT NULL ");
    }

    /** What our records say about every ending in the filter, answered or not. */
    public List<Count> countByEndedReason(Filter filter) {
        return count("x.ended_reason", filter, "");
    }

    private List<Count> count(String column, Filter filter, String and) {
        return jdbc.query("SELECT " + column + ", count(*) " + FILTERED + and + "GROUP BY 1 ORDER BY 2 DESC, 1",
                params(filter), (rs, i) -> new Count(rs.getString(1), rs.getLong(2)));
    }

    /** One page of answers, newest first. {@code reason} null means any. */
    public List<SubscriptionExitSurvey> findAnswers(Filter filter, Reason reason, int page, int size) {
        return jdbc.query("SELECT x.* " + FILTERED + ANSWERED_WITH
                        + "ORDER BY x.answered_at DESC, x.id LIMIT :size OFFSET :offset",
                answered(filter, reason).addValue("size", size).addValue("offset", (long) page * size), ROW);
    }

    public long countAnswers(Filter filter, Reason reason) {
        Long total = jdbc.queryForObject("SELECT count(*) " + FILTERED + ANSWERED_WITH, answered(filter, reason), Long.class);
        return total == null ? 0 : total;
    }

    private static final String ANSWERED_WITH =
            "AND x.answered_at IS NOT NULL AND (CAST(:reason AS varchar) IS NULL OR x.reason = :reason) ";

    private static MapSqlParameterSource answered(Filter filter, Reason reason) {
        return params(filter).addValue("reason", name(reason), Types.VARCHAR);
    }

    private static MapSqlParameterSource params(Filter f) {
        return new MapSqlParameterSource()
                .addValue("from", f.from(), Types.DATE).addValue("to", f.to(), Types.DATE)
                .addValue("planCode", f.planCode(), Types.VARCHAR).addValue("billingCycle", f.billingCycle(), Types.VARCHAR)
                .addValue("provider", name(f.provider()), Types.VARCHAR)
                .addValue("endedReason", name(f.endedReason()), Types.VARCHAR);
    }

    private static MapSqlParameterSource showing(UUID id, UUID userId, int showing, Instant now, Instant remindBefore) {
        return new MapSqlParameterSource("id", id).addValue("userId", userId).addValue("showing", showing)
                .addValue("now", utc(now)).addValue("remindBefore", utc(remindBefore));
    }

    private static String name(Enum<?> value) {
        return value == null ? null : value.name();
    }

    /** The Postgres driver takes OffsetDateTime for TIMESTAMPTZ, not Instant. */
    private static OffsetDateTime utc(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }

    private static final RowMapper<SubscriptionExitSurvey> ROW = (rs, i) -> new SubscriptionExitSurvey(
            rs.getObject("id", UUID.class), rs.getObject("user_id", UUID.class),
            rs.getObject("paid_until", LocalDate.class), rs.getString("plan_code"), rs.getString("billing_cycle"),
            Provider.valueOf(rs.getString("provider")), EndedReason.valueOf(rs.getString("ended_reason")),
            instant(rs, "created_at"), instant(rs, "first_shown_at"), rs.getInt("shown_count"),
            rs.getInt("dismissed_count"), instant(rs, "last_dismissed_at"), instant(rs, "answered_at"),
            rs.getString("reason") == null ? null : Reason.valueOf(rs.getString("reason")), rs.getString("comment"),
            rs.getString("answer_platform") == null ? null : ClientPlatform.valueOf(rs.getString("answer_platform")),
            rs.getString("answer_app_version"));

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        OffsetDateTime value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }
}
