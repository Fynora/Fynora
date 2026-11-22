package com.finora.service;

import com.finora.dto.AdminDtos.MerchantCatalogFilter;
import com.finora.dto.AdminDtos.MerchantCatalogSort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;

import java.sql.Date;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;

/**
 * The admin merchant catalog in one SQL statement: purchases per merchant row, customers' rows
 * grouped by name, the summary, the filtered and sorted list, and one page of it. Postgres does the
 * grouping, so the server only ever holds one page, however many merchant rows there are.
 *
 * <p>Built from fixed fragments, one SQL text per filter and sort (the same choice as
 * AdminUserListQuery, for the same reason: each combination gets its own plan). Only bound
 * parameters reach the SQL.
 *
 * <p>A <b>purchase</b> is an expense row on a merchant that is not deleted, a duplicate, a linked
 * transfer, a replaced statement's row (SUPERSEDED), a card-bill payment matched in the transaction
 * graph (TransactionGraphService.ccPaymentFromTransactionIds' rule: a CC_PAYMENT edge from it, not
 * REJECTED, not superseded), on a deleted account, or dated after today. Customers only: account
 * scope USER, not deleted. Names are grouped by {@code lower(btrim(canonical_name))}; a name shows
 * the spelling on most rows with purchases, then the first in byte order, so it never flickers.
 */
@Component
public class MerchantCatalogQuery {

    /** One listed name. {@code key} is the grouping key; {@code lastSeen} null without purchases. */
    public record Row(String key, String name, long customers, long purchases, long toSort,
                      LocalDate lastSeen, int spellings) {}

    /** Whole-platform figures: names with purchases, and of those the ones first seen since the month
     *  start; {@code hidden}, the names the filter would list but for the customer floor (never
     *  narrowed by the search, which would tell whether a hidden name contains the search text);
     *  merchant rows with purchases and how many are unconfirmed; starter names with purchases. */
    public record Summary(long namesInUse, long newThisMonth, long hidden, long merchantsInUse,
                          long unconfirmedInUse, long startersInUse) {}

    public record Result(Summary summary, List<Row> rows, long total) {}

    /** Purchases per merchant row, customers' rows grouped by name, and each name's figures: the
     *  shared start of the catalog statement and of {@link #searchNames}, so both read one rule. */
    private static final String NAMES = """
        WITH purchases AS (
          SELECT t.merchant_id, COUNT(*) AS n,
                 COUNT(*) FILTER (WHERE t.needs_category_review OR t.category_id IS NULL) AS to_sort,
                 MAX(t.txn_date) AS last_seen
          FROM transactions t
          JOIN accounts a ON a.id = t.account_id AND a.deleted_at IS NULL
          WHERE t.deleted_at IS NULL AND t.merchant_id IS NOT NULL AND t.txn_type = 'EXPENSE'
            AND t.is_duplicate_of IS NULL AND t.is_transfer = false AND t.reconciliation_status <> 'SUPERSEDED'
            AND t.txn_date <= :today
            AND NOT EXISTS (SELECT 1 FROM transaction_relationships r
                            WHERE r.from_transaction_id = t.id AND r.relationship_type = 'CC_PAYMENT'
                              AND r.status <> 'REJECTED' AND r.superseded_by IS NULL)
          GROUP BY t.merchant_id
        ),
        merchant_rows AS (
          SELECT lower(btrim(m.canonical_name)) AS k, btrim(m.canonical_name) AS spelling, m.user_id,
                 m.lifecycle_status, m.created_at,
                 COALESCE(p.n, 0) AS n, COALESCE(p.to_sort, 0) AS to_sort, p.last_seen
          FROM merchants m
          JOIN users u ON u.id = m.user_id AND u.account_scope = 'USER' AND u.deleted_at IS NULL
          LEFT JOIN purchases p ON p.merchant_id = m.id
        ),
        spelling_ranks AS (
          SELECT k, spelling,
                 ROW_NUMBER() OVER (PARTITION BY k
                                    ORDER BY COUNT(*) FILTER (WHERE n > 0) DESC, spelling COLLATE "C") AS spelling_rank,
                 COUNT(*) OVER (PARTITION BY k) AS spellings
          FROM merchant_rows GROUP BY k, spelling
        ),
        names AS (
          SELECT r.k, s.spelling AS name, s.spellings,
                 COUNT(DISTINCT r.user_id) FILTER (WHERE r.n > 0) AS customers,
                 SUM(r.n) AS purchases, SUM(r.to_sort) AS to_sort,
                 MAX(r.last_seen) AS last_seen, MIN(r.created_at) AS first_seen
          FROM merchant_rows r JOIN spelling_ranks s ON s.k = r.k AND s.spelling_rank = 1
          GROUP BY r.k, s.spelling, s.spellings
        )
        """;

    private static final String BASE = NAMES + """
        ,
        summary AS (
          SELECT COUNT(*) FILTER (WHERE purchases > 0) AS names_in_use,
                 COUNT(*) FILTER (WHERE purchases > 0 AND first_seen >= :monthStart) AS new_this_month,
                 COUNT(*) FILTER (WHERE purchases > 0 AND customers < :minCustomers AND %s) AS hidden,
                 COUNT(*) FILTER (WHERE purchases > 0 AND k IN (:starters)) AS starters_in_use
          FROM names
        ),
        row_summary AS (
          SELECT COUNT(*) FILTER (WHERE n > 0) AS merchants_in_use,
                 COUNT(*) FILTER (WHERE n > 0 AND lifecycle_status <> 'APPROVED') AS unconfirmed_in_use
          FROM merchant_rows
        ),
        listed AS (SELECT * FROM names WHERE %s),
        page AS (
          SELECT l.*, ROW_NUMBER() OVER (ORDER BY %s) AS ord FROM listed l
          ORDER BY ord LIMIT :limit OFFSET :offset
        )
        SELECT s.names_in_use, s.new_this_month, s.hidden, s.starters_in_use,
               rs.merchants_in_use, rs.unconfirmed_in_use, (SELECT COUNT(*) FROM listed) AS total,
               p.k, p.name, p.customers, p.purchases, p.to_sort, p.last_seen, p.spellings
        FROM summary s CROSS JOIN row_summary rs LEFT JOIN page p ON true
        ORDER BY p.ord
        """;

    private static final String NAME_ORDER = "lower(l.name) COLLATE \"C\"";

    private final NamedParameterJdbcTemplate jdbc;

    public MerchantCatalogQuery(JdbcTemplate jdbcTemplate) {
        this.jdbc = new NamedParameterJdbcTemplate(jdbcTemplate);
    }

    /**
     * One page of names for {@code filter} (IN_USE, NEEDS_SORTING or NEW_THIS_MONTH: names at least
     * {@code minCustomers} customers bought from), or, for STARTER_UNUSED, every starter name that
     * has merchant rows (the caller picks the unused ones). {@code q} is matched as plain text inside
     * the shown name, ignoring case.
     */
    public Result run(MerchantCatalogFilter filter, MerchantCatalogSort sort, String q, LocalDate today,
                      Instant monthStart, int minCustomers, double needsSortingPct, Collection<String> starterKeys,
                      int limit, long offset) {
        // What the filter asks for besides the customer floor; the floor splits listed from hidden.
        List<String> asked = new ArrayList<>();
        switch (filter) {
            case NEEDS_SORTING -> asked.add("to_sort * 100.0 >= :needsSortingPct * purchases");
            case NEW_THIS_MONTH -> asked.add("first_seen >= :monthStart");
            default -> { }
        }
        String hidden = asked.isEmpty() ? "true" : String.join(" AND ", asked);
        List<String> where = new ArrayList<>();
        if (filter == MerchantCatalogFilter.STARTER_UNUSED) {
            where.add("k IN (:starters)");
        } else {
            where.add("customers >= :minCustomers");
            where.addAll(asked);
        }
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("today", Date.valueOf(today))
                .addValue("monthStart", OffsetDateTime.ofInstant(monthStart, ZoneOffset.UTC))
                .addValue("minCustomers", minCustomers)
                .addValue("needsSortingPct", needsSortingPct)
                .addValue("starters", starterKeys)
                .addValue("limit", limit)
                .addValue("offset", offset);
        if (q != null && !q.isBlank() && filter != MerchantCatalogFilter.STARTER_UNUSED) {
            where.add("lower(name) LIKE :pattern ESCAPE '\\'");
            params.addValue("pattern", "%" + likeEscape(q.trim().toLowerCase(Locale.ROOT)) + "%");
        }
        String sql = BASE.formatted(hidden, String.join(" AND ", where), order(sort));

        List<Row> rows = new ArrayList<>();
        Summary[] summary = new Summary[1];
        long[] total = new long[1];
        jdbc.query(sql, params, rs -> {
            if (summary[0] == null) {
                summary[0] = new Summary(rs.getLong("names_in_use"), rs.getLong("new_this_month"), rs.getLong("hidden"),
                        rs.getLong("merchants_in_use"), rs.getLong("unconfirmed_in_use"), rs.getLong("starters_in_use"));
                total[0] = rs.getLong("total");
            }
            String key = rs.getString("k");
            if (key == null) return; // the one row a page with no names comes back as
            Date lastSeen = rs.getDate("last_seen");
            rows.add(new Row(key, rs.getString("name"), rs.getLong("customers"), rs.getLong("purchases"),
                    rs.getLong("to_sort"), lastSeen == null ? null : lastSeen.toLocalDate(), rs.getInt("spellings")));
        });
        return new Result(summary[0], rows, total[0]);
    }

    /**
     * Shown names at least {@code minCustomers} customers bought from whose shown name contains
     * {@code q} as plain text, ignoring case: A to Z, at most {@code limit}. The admin global search's
     * merchant results, so it finds exactly the names the catalog lists and never a name too few
     * customers paid (which can be a person paid by UPI, not a shop). Blank {@code q} finds nothing.
     */
    public List<String> searchNames(String q, LocalDate today, int minCustomers, int limit) {
        if (q == null || q.isBlank()) return List.of();
        String sql = NAMES + """
            SELECT name FROM names
            WHERE customers >= :minCustomers AND lower(name) LIKE :pattern ESCAPE '\\'
            ORDER BY lower(name) COLLATE "C"
            LIMIT :limit
            """;
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("today", Date.valueOf(today))
                .addValue("minCustomers", minCustomers)
                .addValue("pattern", "%" + likeEscape(q.trim().toLowerCase(Locale.ROOT)) + "%")
                .addValue("limit", limit);
        return jdbc.queryForList(sql, params, String.class);
    }

    private static String order(MerchantCatalogSort sort) {
        String first = switch (sort) {
            case CUSTOMERS -> "l.customers DESC, ";
            case PURCHASES -> "l.purchases DESC, ";
            case TO_SORT -> "(CASE WHEN l.purchases = 0 THEN 0 ELSE l.to_sort::float8 / l.purchases END) DESC, ";
            case LAST_SEEN -> "l.last_seen DESC NULLS LAST, ";
            case NAME -> "";
        };
        return first + NAME_ORDER;
    }

    /** {@code q} as plain text inside a LIKE pattern: its own %, _ and \ match themselves. */
    static String likeEscape(String q) {
        return q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }
}
