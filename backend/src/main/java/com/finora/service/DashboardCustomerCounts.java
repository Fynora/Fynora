package com.finora.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Every customer-only count the admin home shows, behind one shared definition of a customer.
 *
 * <p>The home page used to count everyone but the bootstrap account, so staff accounts, the
 * accounts an admin marks internal (testers, store-review sign-ups) and their imports and
 * transactions sat in its figures, while Activation left them out: the same label showed two
 * numbers. {@link #CUSTOMER} is Activation's rule ({@code ActivationFunnelService}): a USER-scope
 * account, not marked internal, not pending deletion or deleted, plus the bootstrap guard the
 * sign-ups-by-source query uses.
 *
 * <p>These are native queries, so the {@code @SQLRestriction("deleted_at IS NULL")} on the
 * Transaction, StatementImport and Account entities does not apply by itself: the live counts add
 * {@code deleted_at IS NULL} explicitly. The "ever" counts behind the funnel do not, on purpose --
 * a customer who imported once has reached that step even if the import was later deleted, the
 * same rule as {@code StatementImportRepository.countDistinctUsersEverActivated}.
 *
 * <p>Every window is half-open: {@code from} inclusive, {@code to} exclusive, so a row at exactly
 * midnight belongs to one day only.
 */
@Component
public class DashboardCustomerCounts {

    public static final String CUSTOMER = "u.account_scope = 'USER' AND u.internal_account = false"
            + " AND u.status NOT IN ('PENDING_DELETION', 'DELETED')"
            + " AND u.email <> '" + BootstrapService.BOOTSTRAP_IDENTIFIER.replace("'", "''") + "'";

    private final JdbcTemplate jdbc;

    public DashboardCustomerCounts(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private long count(String sql, Object... args) {
        Long n = jdbc.queryForObject(sql, Long.class, args);
        return n == null ? 0 : n;
    }

    /** java.time only (FG-019 bans java.sql.Timestamp); the driver binds OffsetDateTime directly. */
    private static OffsetDateTime ts(Instant instant) {
        return OffsetDateTime.ofInstant(instant, ZoneOffset.UTC);
    }

    @Transactional(readOnly = true)
    public long customers() {
        return count("SELECT COUNT(*) FROM users u WHERE " + CUSTOMER);
    }

    @Transactional(readOnly = true)
    public long customersCreatedBetween(Instant from, Instant to) {
        return count("SELECT COUNT(*) FROM users u WHERE " + CUSTOMER
                + " AND u.created_at >= ? AND u.created_at < ?", ts(from), ts(to));
    }

    @Transactional(readOnly = true)
    public long activeCustomersOn(LocalDate day) {
        return count("SELECT COUNT(*) FROM user_activity_days d JOIN users u ON u.id = d.user_id WHERE "
                + CUSTOMER + " AND d.activity_date = ?", day);
    }

    /** Customers created before {@code createdBefore} with no activity day on or after {@code sinceDay}. */
    @Transactional(readOnly = true)
    public long customersInactiveSince(LocalDate sinceDay, Instant createdBefore) {
        return count("SELECT COUNT(*) FROM users u WHERE " + CUSTOMER
                + " AND u.created_at < ? AND NOT EXISTS (SELECT 1 FROM user_activity_days d"
                + " WHERE d.user_id = u.id AND d.activity_date >= ?)", ts(createdBefore), sinceDay);
    }

    @Transactional(readOnly = true)
    public long customersWithStatus(String status) {
        return count("SELECT COUNT(*) FROM users u WHERE " + CUSTOMER + " AND u.status = ?", status);
    }

    @Transactional(readOnly = true)
    public long customersLockedOutAt(Instant now) {
        return count("SELECT COUNT(*) FROM users u WHERE " + CUSTOMER + " AND u.locked_until > ?", ts(now));
    }

    @Transactional(readOnly = true)
    public long customerTransactionsCreatedBetween(Instant from, Instant to) {
        return count("SELECT COUNT(*) FROM transactions t JOIN users u ON u.id = t.user_id WHERE " + CUSTOMER
                + " AND t.deleted_at IS NULL AND t.created_at >= ? AND t.created_at < ?", ts(from), ts(to));
    }

    @Transactional(readOnly = true)
    public long customerImportsBetween(Instant from, Instant to) {
        return count("SELECT COUNT(*) FROM statement_imports s JOIN users u ON u.id = s.user_id WHERE " + CUSTOMER
                + " AND s.deleted_at IS NULL AND s.imported_at >= ? AND s.imported_at < ?", ts(from), ts(to));
    }

    /**
     * Counts per {@code zone} day for {@code [from, to)}, one grouped query. Only days with rows come
     * back; the caller fills the empty ones. {@code column} is a timestamptz, so
     * {@code AT TIME ZONE} gives the wall-clock time in {@code zone} and a row at exactly local
     * midnight lands on the new day.
     */
    private Map<LocalDate, Long> byDay(String fromJoin, String column, Instant from, Instant to, ZoneId zone) {
        String sql = "SELECT (" + column + " AT TIME ZONE ?)::date AS day, COUNT(*) AS n " + fromJoin
                + " AND " + column + " >= ? AND " + column + " < ? GROUP BY day";
        Map<LocalDate, Long> out = new LinkedHashMap<>();
        jdbc.query(sql, rs -> {
            out.put(rs.getObject("day", LocalDate.class), rs.getLong("n"));
        }, zone.getId(), ts(from), ts(to));
        return out;
    }

    /** {@link #customersCreatedBetween} per reporting-zone day. */
    @Transactional(readOnly = true)
    public Map<LocalDate, Long> customersCreatedByDay(Instant from, Instant to, ZoneId zone) {
        return byDay("FROM users u WHERE " + CUSTOMER, "u.created_at", from, to, zone);
    }

    /** {@link #customerImportsBetween} per reporting-zone day. */
    @Transactional(readOnly = true)
    public Map<LocalDate, Long> customerImportsByDay(Instant from, Instant to, ZoneId zone) {
        return byDay("FROM statement_imports s JOIN users u ON u.id = s.user_id WHERE " + CUSTOMER
                + " AND s.deleted_at IS NULL", "s.imported_at", from, to, zone);
    }

    /** {@link #customerTransactionsCreatedBetween} per reporting-zone day. */
    @Transactional(readOnly = true)
    public Map<LocalDate, Long> customerTransactionsByDay(Instant from, Instant to, ZoneId zone) {
        return byDay("FROM transactions t JOIN users u ON u.id = t.user_id WHERE " + CUSTOMER
                + " AND t.deleted_at IS NULL", "t.created_at", from, to, zone);
    }

    @Transactional(readOnly = true)
    public long customerImportsWithSkippedRowsBetween(Instant from, Instant to) {
        return count("SELECT COUNT(*) FROM statement_imports s JOIN users u ON u.id = s.user_id WHERE " + CUSTOMER
                + " AND s.deleted_at IS NULL AND s.transactions_skipped > 0"
                + " AND s.imported_at >= ? AND s.imported_at < ?", ts(from), ts(to));
    }

    @Transactional(readOnly = true)
    public long customerTransactionsNeedingCategoryReview() {
        return count("SELECT COUNT(*) FROM transactions t JOIN users u ON u.id = t.user_id WHERE " + CUSTOMER
                + " AND t.deleted_at IS NULL AND t.needs_category_review = true");
    }

    @Transactional(readOnly = true)
    public long customerTransactionsFlaggedDuplicate() {
        return count("SELECT COUNT(*) FROM transactions t JOIN users u ON u.id = t.user_id WHERE " + CUSTOMER
                + " AND t.deleted_at IS NULL AND t.is_duplicate_of IS NOT NULL");
    }

    /** Deleted imports count: reaching the step is a permanent fact once it happened. */
    @Transactional(readOnly = true)
    public long customersEverImported() {
        return count("SELECT COUNT(DISTINCT s.user_id) FROM statement_imports s JOIN users u ON u.id = s.user_id WHERE "
                + CUSTOMER);
    }

    /**
     * Customers whose first-ever import falls in {@code [from, to)}: each customer counts once, in
     * the period of their earliest import. Deleted imports count, as {@link #customersEverImported}
     * -- a customer whose first import was later deleted still reached the step then.
     */
    @Transactional(readOnly = true)
    public long customersFirstImportedBetween(Instant from, Instant to) {
        return count("SELECT COUNT(*) FROM (SELECT s.user_id, MIN(s.imported_at) AS first_import"
                + " FROM statement_imports s JOIN users u ON u.id = s.user_id WHERE " + CUSTOMER
                + " GROUP BY s.user_id) f WHERE f.first_import >= ? AND f.first_import < ?", ts(from), ts(to));
    }

    /** Deleted budgets count, as {@link #customersEverImported}. */
    @Transactional(readOnly = true)
    public long customersEverBudgeted() {
        return count("SELECT COUNT(DISTINCT b.user_id) FROM budgets b JOIN users u ON u.id = b.user_id WHERE "
                + CUSTOMER);
    }

    /** Deleted goals count, as {@link #customersEverImported}. */
    @Transactional(readOnly = true)
    public long customersEverSetGoal() {
        return count("SELECT COUNT(DISTINCT g.user_id) FROM goals g JOIN users u ON u.id = g.user_id WHERE "
                + CUSTOMER);
    }

    @Transactional(readOnly = true)
    public long customerAccounts() {
        return count("SELECT COUNT(*) FROM accounts a JOIN users u ON u.id = a.user_id WHERE " + CUSTOMER
                + " AND a.deleted_at IS NULL");
    }

    @Transactional(readOnly = true)
    public long customerTransactions() {
        return count("SELECT COUNT(*) FROM transactions t JOIN users u ON u.id = t.user_id WHERE " + CUSTOMER
                + " AND t.deleted_at IS NULL");
    }

    @Transactional(readOnly = true)
    public long customerImports() {
        return count("SELECT COUNT(*) FROM statement_imports s JOIN users u ON u.id = s.user_id WHERE " + CUSTOMER
                + " AND s.deleted_at IS NULL");
    }

    /** Customers that look like store-review robots ({@link StoreReviewRobotRule}). */
    @Transactional(readOnly = true)
    public long suspectedStoreReviewRobots() {
        return count("SELECT COUNT(*) FROM users u WHERE " + StoreReviewRobotRule.PREDICATE);
    }
}
