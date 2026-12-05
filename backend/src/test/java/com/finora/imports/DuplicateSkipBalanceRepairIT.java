package com.finora.imports;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.ImportDto.ConfirmRequest;
import com.finora.dto.ImportDto.ConfirmResponse;
import com.finora.dto.ImportDto.ConfirmedRow;
import com.finora.dto.ImportDto.StagedRow;
import com.finora.entity.Account;
import com.finora.entity.ImportSession;
import com.finora.entity.StatementImport;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.MerchantLearningEventRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.UserRepository;
import com.finora.service.StatementImportService;
import com.finora.transactions.TransactionDto;
import com.finora.transactions.TransactionService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.support.EncodedResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ScriptUtils;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.BiConsumer;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V357, the one-off repair of imports that skipped duplicate rows before #2736 and so never had
 * their stated closing balance applied.
 *
 * <p>Flyway has already applied V357 to the test database, so the file is executed here a second
 * time against fixtures built through the real import. The runtime now applies these statements
 * ABSOLUTE, so the state V357 exists to correct is re-created by hand from the runtime's own
 * result: ADDITIVE, no pre-set snapshot, coverage through the earlier statement's end, and the
 * balance moved only by the rows after it -- what ImportService wrote before #2736.
 *
 * <p>The scenario has the shape of the case found in production (2026-12-05), with synthetic
 * figures: a second statement that starts before the first, covers it, adds one row inside the
 * first statement's dates, and one after it. The repaired state must equal what the fixed import
 * writes for the same two statements.
 */
class DuplicateSkipBalanceRepairIT extends AbstractIntegrationTest {

    @Autowired private ImportService importService;
    @Autowired private ImportSessionService importSessionService;
    @Autowired private StatementImportService statementImportService;
    @Autowired private TransactionService transactionService;
    @Autowired private AccountRepository accountRepository;
    @Autowired private StatementImportRepository statementImportRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private MerchantLearningEventRepository learningEventRepository;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private DataSource dataSource;

    private static final byte[] FILE =
            "Date,Description,Amount,Type\n2026-12-01,PLACEHOLDER,1.00,DEBIT\n".getBytes(StandardCharsets.UTF_8);

    private final List<UUID> createdUserIds = new ArrayList<>();

    @AfterEach
    void removeQueuedLearningEvents() {
        if (createdUserIds.isEmpty()) return;
        learningEventRepository.deleteAll(learningEventRepository.findAll().stream()
                .filter(e -> createdUserIds.contains(e.getUserId()))
                .toList());
        createdUserIds.clear();
    }

    private static LocalDate nov(int day) {
        return LocalDate.of(2026, 11, day);
    }

    private record Line(LocalDate date, String description, String amount, String type,
                        boolean flagged, boolean include) {
        StagedRow staged() {
            return new StagedRow(date, description, new BigDecimal(amount), type, "Other", "rule", null,
                    flagged, null, null);
        }

        ConfirmedRow confirmed() {
            return new ConfirmedRow(date, description, new BigDecimal(amount), type, "Other", include,
                    "rule", null, flagged, null, null, false);
        }
    }

    private static Line in(LocalDate date, String description, String amount, String type) {
        return new Line(date, description, amount, type, false, true);
    }

    private static Line alreadyThere(LocalDate date, String description, String amount, String type) {
        return new Line(date, description, amount, type, true, false);
    }

    // First statement, 10-20 Nov: 8900 - 400 + 5000 = 13500.
    private static final List<Line> FIRST = List.of(
            in(nov(12), "GROCERY STORE", "400.00", "EXPENSE"),
            in(nov(15), "SALARY CREDIT", "5000.00", "INCOME"));
    private static final String FIRST_OPENING = "8900.00";
    private static final String FIRST_CLOSING = "13500.00";

    // Second statement, 1-25 Nov, covering the first: 9000 - 100 - 400 + 5000 - 50 - 300 = 13150.
    // TEA STALL (16 Nov) is inside the first statement's dates but not in it; BOOKS is after it.
    private static final List<Line> SECOND = List.of(
            in(nov(3), "COFFEE SHOP", "100.00", "EXPENSE"),
            alreadyThere(nov(12), "GROCERY STORE", "400.00", "EXPENSE"),
            alreadyThere(nov(15), "SALARY CREDIT", "5000.00", "INCOME"),
            in(nov(16), "TEA STALL", "50.00", "EXPENSE"),
            in(nov(22), "BOOKS", "300.00", "EXPENSE"));
    private static final String SECOND_OPENING = "9000.00";
    private static final String SECOND_CLOSING = "13150.00";
    /** What ImportService wrote before #2736: the first closing plus BOOKS, the one row after 20 Nov. */
    private static final String BUGGY_BALANCE = "13200.00";

    private record Case(User user, Account account, StatementImport first, StatementImport second) {}

    private User user() {
        User user = new User();
        user.setEmail("dup-skip-repair-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Duplicate Skip Repair User");
        user.setPhoneVerified(true);
        User saved = userRepository.save(user);
        createdUserIds.add(saved.getId());
        return saved;
    }

    private Account account(User owner) {
        Account account = new Account();
        account.setUserId(owner.getId());
        account.setName("Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(new BigDecimal("1000.00"));
        return accountRepository.save(account);
    }

    private StatementImport confirm(User user, Account account, List<Line> lines, String opening, String closing,
                                    LocalDate periodStart, LocalDate periodEnd) throws Exception {
        ImportSession session = importSessionService.createSession(
                user.getId(), "statement.csv", FILE, lines.stream().map(Line::staged).toList(), null);
        ConfirmResponse response = importService.confirmSession(user.getId(), new ConfirmRequest(
                session.getId(), lines.stream().map(Line::confirmed).toList(), account.getId(), null,
                new BigDecimal(opening), new BigDecimal(closing), null, periodStart, periodEnd, null, null));
        return statementImportRepository.findById(response.statementImportId()).orElseThrow();
    }

    /** Both statements through today's import, which applies the second ABSOLUTE. */
    private Case importedTheFixedWay() throws Exception {
        return importedTheFixedWay(user());
    }

    private Case importedTheFixedWay(User user) throws Exception {
        Account account = account(user);
        StatementImport first = confirm(user, account, FIRST, FIRST_OPENING, FIRST_CLOSING, nov(10), nov(20));
        assertThat(first.getBalanceApplicationMode()).isEqualTo(StatementImport.BalanceApplicationMode.ABSOLUTE);
        StatementImport second = confirm(user, account, SECOND, SECOND_OPENING, SECOND_CLOSING, nov(1), nov(25));
        assertThat(second.getBalanceApplicationMode()).isEqualTo(StatementImport.BalanceApplicationMode.ABSOLUTE);
        assertThat(balanceOf(account)).isEqualByComparingTo(SECOND_CLOSING);
        return new Case(user, account, first, second);
    }

    /** The same two statements, left as ImportService left them before #2736. */
    private Case importedTheOldWay() throws Exception {
        return putBackTheOldState(importedTheFixedWay());
    }

    private Case putBackTheOldState(Case c) {
        jdbc.update("""
                UPDATE statement_imports
                   SET balance_application_mode = 'ADDITIVE', balance_before_absolute_set = NULL,
                       previous_absolute_set_statement_id = NULL, balance_covered_through = ?
                 WHERE id = ?""", nov(20), c.second().getId());
        jdbc.update("UPDATE accounts SET balance = ?, last_absolute_set_statement_id = ? WHERE id = ?",
                new BigDecimal(BUGGY_BALANCE), c.first().getId(), c.account().getId());
        return c;
    }

    private Map<String, Object> row(String table, UUID id) {
        return jdbc.queryForMap("SELECT * FROM " + table + " WHERE id = ?", id);
    }

    /** Numbers compared by value (13500 vs 13500.00), bytes by content, and the two bookkeeping
     *  columns dropped. */
    private static Map<String, Object> withoutBookkeeping(Map<String, Object> row) {
        Map<String, Object> out = new TreeMap<>();
        row.forEach((column, value) -> {
            if (column.equals("version") || column.equals("updated_at")) return;
            out.put(column, value instanceof BigDecimal d ? d.stripTrailingZeros()
                    : value instanceof byte[] bytes ? java.util.HexFormat.of().formatHex(bytes)
                    : value);
        });
        return out;
    }

    private void runV357() throws Exception {
        try (Connection connection = dataSource.getConnection()) {
            ScriptUtils.executeSqlScript(connection, new EncodedResource(
                    new ClassPathResource("db/migration/V357__duplicate_skip_balance_repair.sql")));
        }
    }

    private BigDecimal balanceOf(Account account) {
        return accountRepository.findById(account.getId()).orElseThrow().getBalance();
    }

    private StatementImport reload(StatementImport statement) {
        return statementImportRepository.findById(statement.getId()).orElseThrow();
    }

    private long version(String table, UUID id) {
        return jdbc.queryForObject("SELECT version FROM " + table + " WHERE id = ?", Long.class, id);
    }

    private int auditRows(Account account) {
        return jdbc.queryForObject("SELECT count(*) FROM audit_logs WHERE action = 'DUPLICATE_SKIP_BALANCE_REPAIR' "
                + "AND entity_id = ?", Integer.class, account.getId());
    }

    private static LocalDate todayInIndia() {
        return LocalDate.now(ZoneId.of("Asia/Kolkata"));
    }

    private void snapshot(User user, LocalDate day, String assets) {
        jdbc.update("""
                INSERT INTO net_worth_snapshots (id, user_id, snapshot_date, total_assets, total_liabilities, net_worth)
                VALUES (gen_random_uuid(), ?, ?, ?, 0, ?)
                ON CONFLICT (user_id, snapshot_date) DO UPDATE
                   SET total_assets = EXCLUDED.total_assets, net_worth = EXCLUDED.net_worth""",
                user.getId(), day, new BigDecimal(assets), new BigDecimal(assets));
    }

    private BigDecimal snapshotOn(User user, LocalDate day, String column) {
        return jdbc.queryForObject("SELECT " + column + " FROM net_worth_snapshots WHERE user_id = ? AND snapshot_date = ?",
                BigDecimal.class, user.getId(), day);
    }

    private void milestone(User user, String type, String createdAtSql) {
        jdbc.update("INSERT INTO timeline_events (user_id, event_type, bucket, importance, permanent, title, "
                + "occurred_at, created_at) VALUES (?, ?, 'MILESTONE', 'HIGH', true, 'Synthetic milestone', now(), "
                + createdAtSql + ")", user.getId(), type);
    }

    private List<String> milestones(User user) {
        return jdbc.queryForList("SELECT event_type FROM timeline_events WHERE user_id = ? AND event_type LIKE 'NET_WORTH%' "
                + "ORDER BY event_type", String.class, user.getId());
    }

    @Test
    @DisplayName("the repaired import ends in exactly the state today's import writes for the same statements")
    void repairsToTheFixedImportsState() throws Exception {
        Case fixed = importedTheFixedWay();
        StatementImport fixedSecond = reload(fixed.second());

        Case c = importedTheFixedWay();
        Map<String, Object> importAsFixed = row("statement_imports", c.second().getId());
        Map<String, Object> accountAsFixed = row("accounts", c.account().getId());
        putBackTheOldState(c);
        long accountVersion = version("accounts", c.account().getId());
        long importVersion = version("statement_imports", c.second().getId());
        assertThat(balanceOf(c.account())).isEqualByComparingTo(BUGGY_BALANCE);

        runV357();

        StatementImport repaired = reload(c.second());
        Account account = accountRepository.findById(c.account().getId()).orElseThrow();
        System.out.println("[V357 probe] before=" + BUGGY_BALANCE + " after=" + account.getBalance()
                + " mode=" + repaired.getBalanceApplicationMode()
                + " beforeSet=" + repaired.getBalanceBeforeAbsoluteSet());
        assertThat(account.getBalance()).isEqualByComparingTo(SECOND_CLOSING);
        assertThat(account.getLastAbsoluteSetStatementId()).isEqualTo(c.second().getId());
        assertThat(repaired.getBalanceApplicationMode()).isEqualTo(fixedSecond.getBalanceApplicationMode());
        assertThat(repaired.getBalanceBeforeAbsoluteSet())
                .isEqualByComparingTo(fixedSecond.getBalanceBeforeAbsoluteSet())
                .isEqualByComparingTo(FIRST_CLOSING);
        assertThat(repaired.getPreviousAbsoluteSetStatementId()).isEqualTo(c.first().getId());
        assertThat(fixedSecond.getPreviousAbsoluteSetStatementId()).isEqualTo(fixed.first().getId());
        assertThat(repaired.getBalanceCoveredThrough()).isEqualTo(fixedSecond.getBalanceCoveredThrough()).isNull();
        assertThat(version("accounts", c.account().getId())).isEqualTo(accountVersion + 1);
        assertThat(version("statement_imports", c.second().getId())).isEqualTo(importVersion + 1);
        assertThat(auditRows(c.account())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT (metadata->>'balanceMovedBy')::numeric FROM audit_logs "
                        + "WHERE action = 'DUPLICATE_SKIP_BALANCE_REPAIR' AND entity_id = ?",
                BigDecimal.class, c.account().getId())).isEqualByComparingTo("-50.00");
        // Every column, not only the ones named above: only version and updated_at may differ from
        // the state the fixed import wrote before it was put back to the old one.
        assertThat(withoutBookkeeping(row("statement_imports", c.second().getId())))
                .isEqualTo(withoutBookkeeping(importAsFixed));
        assertThat(withoutBookkeeping(row("accounts", c.account().getId())))
                .isEqualTo(withoutBookkeeping(accountAsFixed));
        // The control was never touched.
        assertThat(balanceOf(fixed.account())).isEqualByComparingTo(SECOND_CLOSING);
        assertThat(auditRows(fixed.account())).isZero();
    }

    @Test
    @DisplayName("a second run changes nothing")
    void secondRunIsANoOp() throws Exception {
        Case c = importedTheOldWay();
        runV357();
        long accountVersion = version("accounts", c.account().getId());

        runV357();

        assertThat(balanceOf(c.account())).isEqualByComparingTo(SECOND_CLOSING);
        assertThat(version("accounts", c.account().getId())).isEqualTo(accountVersion);
        assertThat(auditRows(c.account())).isEqualTo(1);
    }

    @Test
    @DisplayName("deleting the repaired statement afterwards returns the balance to the first statement's closing")
    void deleteRepairedStatementRestoresTheFirstClosing() throws Exception {
        Case c = importedTheOldWay();
        runV357();

        statementImportService.delete(c.user().getId(), c.second().getId(), c.user().getId());

        Account account = accountRepository.findById(c.account().getId()).orElseThrow();
        assertThat(account.getBalance()).isEqualByComparingTo(FIRST_CLOSING);
        assertThat(account.getLastAbsoluteSetStatementId()).isEqualTo(c.first().getId());
    }

    @Test
    @DisplayName("deleting the earlier statement afterwards leaves the repaired balance")
    void deleteEarlierStatementLeavesTheRepairedBalance() throws Exception {
        Case c = importedTheOldWay();
        runV357();

        statementImportService.delete(c.user().getId(), c.first().getId(), c.user().getId());

        assertThat(balanceOf(c.account())).isEqualByComparingTo(SECOND_CLOSING);
    }

    @Test
    @DisplayName("net-worth snapshots from the import's day on move with the balance; earlier ones do not")
    void snapshotsFromTheImportDayOnAreCorrected() throws Exception {
        Case c = importedTheOldWay();
        LocalDate today = todayInIndia();
        snapshot(c.user(), today.minusDays(1), "1000.00");
        snapshot(c.user(), today, BUGGY_BALANCE);
        snapshot(c.user(), today.plusDays(1), BUGGY_BALANCE);

        runV357();

        assertThat(snapshotOn(c.user(), today.minusDays(1), "net_worth")).isEqualByComparingTo("1000.00");
        assertThat(snapshotOn(c.user(), today, "total_assets")).isEqualByComparingTo(SECOND_CLOSING);
        assertThat(snapshotOn(c.user(), today, "net_worth")).isEqualByComparingTo(SECOND_CLOSING);
        assertThat(snapshotOn(c.user(), today.plusDays(1), "net_worth")).isEqualByComparingTo(SECOND_CLOSING);
        assertThat(jdbc.queryForObject("SELECT (metadata->>'snapshotsCorrected')::int FROM audit_logs "
                        + "WHERE action = 'DUPLICATE_SKIP_BALANCE_REPAIR' AND entity_id = ?",
                Integer.class, c.account().getId())).isEqualTo(2);
    }

    @Test
    @DisplayName("two repaired accounts of one customer move their shared daily snapshot by both corrections")
    void twoRepairedAccountsShareOneSnapshot() throws Exception {
        User user = user();
        Case one = putBackTheOldState(importedTheFixedWay(user));
        Case two = putBackTheOldState(importedTheFixedWay(user));
        LocalDate today = todayInIndia();
        snapshot(user, today, "26400.00"); // both accounts at BUGGY_BALANCE

        runV357();

        assertThat(balanceOf(one.account())).isEqualByComparingTo(SECOND_CLOSING);
        assertThat(balanceOf(two.account())).isEqualByComparingTo(SECOND_CLOSING);
        assertThat(snapshotOn(user, today, "total_assets")).isEqualByComparingTo("26300.00");
        assertThat(snapshotOn(user, today, "net_worth")).isEqualByComparingTo("26300.00");
        assertThat(auditRows(one.account())).isEqualTo(1);
        assertThat(auditRows(two.account())).isEqualTo(1);
    }

    @Test
    @DisplayName("a milestone the wrong balance produced is removed; one still reached, or older, stays")
    void milestonesOnlyTheWrongBalanceReachedAreRemoved() throws Exception {
        // Every figure shifted up by the same amount, so the wrong balance (100025) reaches 100K and
        // the right one (99975) does not; both stay above 10K.
        Case c = importedTheOldWay();
        BigDecimal shift = new BigDecimal("86825.00");
        jdbc.update("UPDATE accounts SET balance = balance + ? WHERE id = ?", shift, c.account().getId());
        jdbc.update("UPDATE statement_imports SET closing_balance = closing_balance + ? WHERE id = ?",
                shift, c.first().getId());
        jdbc.update("UPDATE statement_imports SET opening_balance = opening_balance + ?, "
                + "closing_balance = closing_balance + ? WHERE id = ?", shift, shift, c.second().getId());
        snapshot(c.user(), todayInIndia(), "100025.00");
        milestone(c.user(), "NET_WORTH_10K", "now()");
        milestone(c.user(), "NET_WORTH_100K", "now()");

        runV357();

        assertThat(balanceOf(c.account())).isEqualByComparingTo("99975.00");
        assertThat(snapshotOn(c.user(), todayInIndia(), "net_worth")).isEqualByComparingTo("99975.00");
        assertThat(milestones(c.user())).containsExactly("NET_WORTH_10K");
        assertThat(jdbc.queryForObject("SELECT (metadata->>'milestonesRemoved')::int FROM audit_logs "
                        + "WHERE action = 'DUPLICATE_SKIP_BALANCE_REPAIR' AND entity_id = ?",
                Integer.class, c.account().getId())).isEqualTo(1);
    }

    @Test
    @DisplayName("a milestone recorded before the import is not the wrong balance's doing and stays")
    void milestoneOlderThanTheImportStays() throws Exception {
        Case c = importedTheOldWay();
        milestone(c.user(), "NET_WORTH_100K", "now() - interval '1 day'");

        runV357();

        assertThat(balanceOf(c.account())).isEqualByComparingTo(SECOND_CLOSING);
        assertThat(milestones(c.user())).containsExactly("NET_WORTH_100K");
    }

    /** Each rule, broken alone on an otherwise repairable case, leaves everything as it was. */
    private void assertLeftAlone(BiConsumer<Case, JdbcTemplate> breakOneRule, String expectedBalance) throws Exception {
        Case c = importedTheOldWay();
        breakOneRule.accept(c, jdbc);
        BigDecimal before = balanceOf(c.account());

        runV357();

        assertThat(balanceOf(c.account())).isEqualByComparingTo(before).isEqualByComparingTo(expectedBalance);
        assertThat(reload(c.second()).getBalanceApplicationMode())
                .isEqualTo(StatementImport.BalanceApplicationMode.ADDITIVE);
        assertThat(auditRows(c.account())).isZero();
    }

    @Test
    @DisplayName("left alone: the ledger misses the closing balance by one paisa")
    void leftAlone_arithmeticOffByOnePaisa() throws Exception {
        assertLeftAlone((c, db) -> db.update("UPDATE statement_imports SET closing_balance = closing_balance - 0.01 "
                + "WHERE id = ?", c.second().getId()), BUGGY_BALANCE);
    }

    @Test
    @DisplayName("left alone: the balance was changed after the import")
    void leftAlone_balanceChangedSince() throws Exception {
        assertLeftAlone((c, db) -> db.update("UPDATE accounts SET balance = balance + 1.00 WHERE id = ?",
                c.account().getId()), "13201.00");
    }

    @Test
    @DisplayName("left alone: a balance was typed after the import")
    void leftAlone_balanceTypedSince() throws Exception {
        assertLeftAlone((c, db) -> db.update("UPDATE accounts SET balance_typed_at = now() + interval '1 minute' "
                + "WHERE id = ?", c.account().getId()), BUGGY_BALANCE);
    }

    @Test
    @DisplayName("left alone: the account has a row dated after the statement")
    void leftAlone_rowAfterThePeriod() throws Exception {
        assertLeftAlone((c, db) -> {
            // Two manual rows that cancel out, so only the 'nothing newer' rule is broken.
            transactionService.create(c.user().getId(), new TransactionDto.CreateRequest(c.account().getId(),
                    "Other", nov(27), "REFUND IN", new BigDecimal("10.00"), "INCOME", null, null));
            transactionService.create(c.user().getId(), new TransactionDto.CreateRequest(c.account().getId(),
                    "Other", nov(27), "SNACK OUT", new BigDecimal("10.00"), "EXPENSE", null, null));
        }, BUGGY_BALANCE);
    }

    @Test
    @DisplayName("left alone: a later statement exists on the account")
    void leftAlone_laterStatement() throws Exception {
        // The earlier statement now ends after the repaired one: still earlier-imported, still
        // overlapping, still the anchor -- only 'nothing newer' is broken.
        assertLeftAlone((c, db) -> db.update("UPDATE statement_imports SET statement_period_end = ? WHERE id = ?",
                nov(28), c.first().getId()), BUGGY_BALANCE);
    }

    @Test
    @DisplayName("left alone: the balance anchor is not an earlier ABSOLUTE statement")
    void leftAlone_noAnchor() throws Exception {
        assertLeftAlone((c, db) -> db.update("UPDATE accounts SET last_absolute_set_statement_id = NULL WHERE id = ?",
                c.account().getId()), BUGGY_BALANCE);
    }

    @Test
    @DisplayName("left alone: a duplicate mark is held by the account's anchor")
    void leftAlone_anchoredDuplicateMark() throws Exception {
        assertLeftAlone((c, db) -> db.update("UPDATE transactions SET duplicate_balance_anchor_id = ? "
                + "WHERE statement_import_id = ? AND description = 'GROCERY STORE'",
                c.first().getId(), c.first().getId()), BUGGY_BALANCE);
    }

    @Test
    @DisplayName("left alone: a credit card, whose place in net worth SQL cannot work out")
    void leftAlone_creditCard() throws Exception {
        assertLeftAlone((c, db) -> db.update("UPDATE accounts SET account_type = 'CREDIT_CARD' WHERE id = ?",
                c.account().getId()), BUGGY_BALANCE);
    }

    @Test
    @DisplayName("left alone: nothing was skipped on the review screen")
    void leftAlone_nothingSkipped() throws Exception {
        assertLeftAlone((c, db) -> db.update("UPDATE statement_imports SET transactions_skipped = 0 WHERE id = ?",
                c.second().getId()), BUGGY_BALANCE);
    }
}
