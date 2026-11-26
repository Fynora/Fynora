package com.finora.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;

import java.sql.Date;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * What the global rules do today, counted from the decision each customer transaction records
 * ({@code transactions.decision_source = 'GLOBAL_RULE'} and {@code decision_rule_id}). Only
 * ASSIGN_CATEGORY and MARK_INVESTMENT rules record a decision; a row a customer re-categorised
 * since is MANUAL and counts for no rule, and a deleted rule's rows have a NULL id (ON DELETE SET
 * NULL, V17), so they count for no rule either.
 *
 * <p>A customer transaction: a USER-scope account that is not deleted, a row not deleted, on an
 * account not deleted, not a duplicate, not replaced by a later statement (SUPERSEDED), dated no
 * later than today.
 */
@Component
public class RuleStatsQuery {

    /** Transactions a rule sets today, the customers they belong to, and those dated in the window. */
    public record RuleStats(long transactions, long customers, long last30) {}

    /** Customer transactions dated in the window: those a global rule set, and all of them. */
    public record Totals(long setByGlobalRulesLast30, long allLast30) {}

    /** The customer-transaction joins (aliases t, u, a) and conditions ({@code :today}), shared with
     *  the admin rule preview so both count the same rows. */
    static final String CUSTOMER_JOINS = """
            FROM transactions t
            JOIN users u ON u.id = t.user_id AND u.account_scope = 'USER' AND u.deleted_at IS NULL
            JOIN accounts a ON a.id = t.account_id AND a.deleted_at IS NULL
            """;
    static final String CUSTOMER_WHERE = """
            WHERE t.deleted_at IS NULL AND t.is_duplicate_of IS NULL
              AND t.reconciliation_status <> 'SUPERSEDED' AND t.txn_date <= :today
            """;
    private static final String CUSTOMER_ROWS = CUSTOMER_JOINS + CUSTOMER_WHERE;

    private final NamedParameterJdbcTemplate jdbc;

    public RuleStatsQuery(JdbcTemplate jdbcTemplate) {
        this.jdbc = new NamedParameterJdbcTemplate(jdbcTemplate);
    }

    /** Per global rule that sets at least one customer transaction; a rule absent from the map sets none. */
    public Map<UUID, RuleStats> perRule(LocalDate today, LocalDate since) {
        Map<UUID, RuleStats> out = new HashMap<>();
        jdbc.query("SELECT t.decision_rule_id AS rule_id, COUNT(*) AS n, COUNT(DISTINCT t.user_id) AS customers, "
                        + "COUNT(*) FILTER (WHERE t.txn_date >= :since) AS recent "
                        + CUSTOMER_ROWS
                        + " AND t.decision_source = 'GLOBAL_RULE' AND t.decision_rule_id IS NOT NULL"
                        + " GROUP BY t.decision_rule_id",
                params(today, since),
                rs -> {
                    out.put(rs.getObject("rule_id", UUID.class),
                            new RuleStats(rs.getLong("n"), rs.getLong("customers"), rs.getLong("recent")));
                });
        return out;
    }

    public Totals totals(LocalDate today, LocalDate since) {
        return jdbc.queryForObject("SELECT COUNT(*) FILTER (WHERE t.decision_source = 'GLOBAL_RULE'"
                        + " AND t.decision_rule_id IS NOT NULL) AS by_rules, COUNT(*) AS all_rows "
                        + CUSTOMER_ROWS + " AND t.txn_date >= :since",
                params(today, since),
                (rs, i) -> new Totals(rs.getLong("by_rules"), rs.getLong("all_rows")));
    }

    /** The reporting day V338 (customer changes counted) was applied, if it has a history row. */
    public java.util.Optional<LocalDate> overridesCountedSince(java.time.ZoneId zone) {
        java.time.OffsetDateTime at = jdbc.getJdbcTemplate().queryForObject(
                "SELECT max(installed_on)::timestamptz FROM flyway_schema_history WHERE version = '338' AND success",
                java.time.OffsetDateTime.class);
        return java.util.Optional.ofNullable(at).map(t -> t.atZoneSameInstant(zone).toLocalDate());
    }

    private static MapSqlParameterSource params(LocalDate today, LocalDate since) {
        return new MapSqlParameterSource().addValue("today", Date.valueOf(today)).addValue("since", Date.valueOf(since));
    }
}
