package com.finora.service;

import com.finora.activation.ReportingDay;
import com.finora.dto.AdminDtos.RulePreviewDto;
import com.finora.entity.CategoryRule;
import com.finora.entity.Transaction;
import com.finora.exception.ApiException;
import com.finora.rules.RuleDto;
import com.finora.util.LikePatterns;
import com.finora.util.MerchantNames;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.sql.Date;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/**
 * "What would this rule have caught?" for a rule typed in the admin form, over customers' existing
 * transactions (the rows RuleStatsQuery counts). Read-only; nothing is saved or changed, and a new
 * global rule only sorts transactions categorised after it is saved.
 *
 * <p>SQL narrows the rows to candidates that could match (always a superset), then every candidate
 * is checked with the rule engine's own matching code (RuleEngineService.matchesFields), reading the
 * same fields categorisation reads: the description, the merchant's name (or, for a row with no
 * merchant, the name taken from the description, as CategorizationService.merchantNameForRules
 * does), the account type, the amount and the direction. So the preview never disagrees with the
 * engine. Counts only: no customer, no transaction leaves this class.
 */
@Service
public class AdminRulePreviewService {

    static final int MIN_CUSTOMERS = AdminRuleOverviewService.MIN_CUSTOMERS;
    /** Candidate rows checked at most; beyond that the figures are lower bounds ({@code capped}). */
    static final int SCAN_CAP = 100_000;

    private final RuleEngineService ruleEngine;
    private final ReportingDay reportingDay;
    private final NamedParameterJdbcTemplate jdbc;

    public AdminRulePreviewService(RuleEngineService ruleEngine, ReportingDay reportingDay, JdbcTemplate jdbcTemplate) {
        this.ruleEngine = ruleEngine;
        this.reportingDay = reportingDay;
        this.jdbc = new NamedParameterJdbcTemplate(jdbcTemplate);
    }

    public RulePreviewDto preview(RuleDto.PreviewRequest req) {
        CategoryRule rule = ruleEngine.globalProbe(req.field(), req.operator(), req.comparisonValue(),
                req.amountMin(), req.amountMax());
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("today", Date.valueOf(reportingDay.today()))
                .addValue("cap", SCAN_CAP + 1);
        String sql = "SELECT t.user_id, t.description, t.amount, t.txn_type, a.account_type, m.canonical_name, "
                + "(t.needs_category_review OR t.category_id IS NULL) AS to_sort, t.category_manually_set AS chosen "
                + RuleStatsQuery.CUSTOMER_JOINS
                + "LEFT JOIN merchants m ON m.id = t.merchant_id "
                + RuleStatsQuery.CUSTOMER_WHERE
                + " AND " + candidates(rule, params)
                + " LIMIT :cap";

        Set<UUID> customers = new HashSet<>();
        long[] counts = new long[4]; // scanned, matched, toSort, chosen
        jdbc.query(sql, params, rs -> {
            if (++counts[0] > SCAN_CAP) return;
            String description = rs.getString("description");
            String merchant = rs.getString("canonical_name");
            if (merchant == null && description != null && !description.isBlank()) {
                merchant = MerchantNames.forNarration(description);
            }
            Transaction.Type direction = parseType(rs.getString("txn_type"));
            if (!ruleEngine.matchesFields(rule, description, rs.getBigDecimal("amount"), merchant,
                    rs.getString("account_type"), direction)) return;
            counts[1]++;
            customers.add(rs.getObject("user_id", UUID.class));
            if (rs.getBoolean("to_sort")) counts[2]++;
            if (rs.getBoolean("chosen")) counts[3]++;
        });
        int n = customers.size();
        boolean few = n > 0 && n < MIN_CUSTOMERS;
        return new RulePreviewDto(counts[1], few ? null : (long) n, few, counts[2], counts[3], counts[0] > SCAN_CAP);
    }

    /** A SQL condition every row the rule could match meets (a superset; the engine decides). */
    private static String candidates(CategoryRule rule, MapSqlParameterSource params) {
        StringBuilder where = new StringBuilder("true");
        if (rule.getAmountMin() != null) {
            where.append(" AND t.amount >= :amountMin");
            params.addValue("amountMin", rule.getAmountMin());
        }
        if (rule.getAmountMax() != null) {
            where.append(" AND t.amount <= :amountMax");
            params.addValue("amountMax", rule.getAmountMax());
        }
        String value = rule.getComparisonValue().trim();
        switch (rule.getOperator()) {
            // GT, LT and BETWEEN compare the amount whatever the field (RuleEngineService.matches).
            case GT -> { where.append(" AND t.amount > :v"); params.addValue("v", amount(value)); }
            case LT -> { where.append(" AND t.amount < :v"); params.addValue("v", amount(value)); }
            case BETWEEN -> {
                String[] parts = value.split(",");
                if (parts.length != 2) throw new ApiException(HttpStatus.BAD_REQUEST, "BETWEEN needs two amounts, like 1000,5000");
                BigDecimal a = amount(parts[0]), b = amount(parts[1]);
                where.append(" AND t.amount BETWEEN :lo AND :hi");
                params.addValue("lo", a.min(b)).addValue("hi", a.max(b));
            }
            case CONTAINS, EQUALS, STARTS_WITH -> {
                String lower = value.toLowerCase(Locale.ROOT);
                params.addValue("like", "%" + LikePatterns.escape(lower) + "%");
                // A payee, and a merchant name taken from a description, can differ from the bank
                // text in punctuation and spacing: there, look for each word in order.
                params.addValue("words", "%" + String.join("%", Arrays.stream(lower.split("[^\\p{L}\\p{N}]+"))
                        .filter(w -> !w.isEmpty()).map(LikePatterns::escape).toList()) + "%");
                switch (rule.getField()) {
                    case DESCRIPTION -> where.append(" AND lower(t.description) LIKE :like ESCAPE '\\'");
                    case PAYEE -> where.append(" AND lower(t.description) LIKE :words ESCAPE '\\'");
                    case ACCOUNT_TYPE -> where.append(" AND lower(a.account_type) LIKE :like ESCAPE '\\'");
                    case AMOUNT -> {
                        if (rule.getOperator() == CategoryRule.Operator.EQUALS) {
                            where.append(" AND t.amount = :v");
                            params.addValue("v", amount(value));
                        }
                    }
                    case MERCHANT -> where.append(" AND (lower(m.canonical_name) LIKE :like ESCAPE '\\'"
                            + " OR (t.merchant_id IS NULL AND lower(t.description) LIKE :words ESCAPE '\\'))");
                }
            }
        }
        return where.toString();
    }

    private static BigDecimal amount(String value) {
        try {
            return new BigDecimal(value.trim());
        } catch (NumberFormatException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Amount must be a number: " + value.trim());
        }
    }

    private static Transaction.Type parseType(String type) {
        try {
            return type == null ? null : Transaction.Type.valueOf(type);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
