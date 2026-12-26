package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.AuditLog;
import com.finora.entity.Category;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.entity.TransactionRelationship;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.AuditLogRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRelationshipRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.RefundLinkRecheckJob.Mode;
import com.finora.service.RefundLinkRecheckJob.Result;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Refund links made before a link needed evidence, judged again by the rule in force now, against the
 * real database. Each test runs the job for its own customer: the test database is shared.
 */
class RefundLinkRecheckIT extends AbstractIntegrationTest {

    private static final LocalDate JUNE = LocalDate.of(2026, 6, 10);
    private static final LocalDate JULY = LocalDate.of(2026, 7, 5);

    @Autowired private RefundLinkRecheckJob job;
    @Autowired private ReconciliationService reconciliation;
    @Autowired private TransactionGraphService graph;
    @Autowired private ReportService reports;
    @Autowired private UserRepository users;
    @Autowired private AccountRepository accounts;
    @Autowired private TransactionRepository transactions;
    @Autowired private TransactionRelationshipRepository edges;
    @Autowired private AuditLogRepository audits;
    @Autowired private StatementImportRepository statements;
    @Autowired private CategoryRepository categories;
    @Autowired private JdbcTemplate jdbc;

    private UUID userId;
    private UUID accountId;

    @BeforeEach
    void aCustomerWithAnAccount() {
        User u = new User();
        u.setEmail("refund-recheck-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant");
        u.setFullName("Refund Recheck IT");
        u.setAccountScope(User.SCOPE_USER);
        userId = users.save(u).getId();
        accountId = newAccount();
    }

    private UUID newAccount() {
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Refund Recheck IT " + UUID.randomUUID());
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        return accounts.save(a).getId();
    }

    private Transaction row(UUID account, Transaction.Type type, LocalDate date, String amount, String text, String shop) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(account);
        t.setTxnDate(date);
        t.setAmount(new BigDecimal(amount));
        t.setTxnType(type);
        t.setDescription(text);
        t.setMerchant(shop);
        t.setSource(Transaction.Source.CSV_IMPORT);
        t.setCounterpartyType(CounterpartyType.BUSINESS);
        t.setCounterpartyKey("name:" + shop.toLowerCase());
        return transactions.save(t);
    }

    private Transaction bought(LocalDate date, String amount, String shop) {
        return row(accountId, Transaction.Type.EXPENSE, date, amount, "UPI " + shop, shop);
    }

    private Transaction refunded(LocalDate date, String amount, String shop) {
        return row(accountId, Transaction.Type.INCOME, date, amount, "REFUND " + shop, shop);
    }

    /** A link as the earlier rule left it: no evidence recorded. */
    private void oldLink(Transaction credit, Transaction purchase) {
        Map<String, Object> why = Map.of("type", "REFUND", "matchedTransaction", purchase.getId().toString(),
                "reason", Map.of("refundKeyword", true, "sameMerchant", false));
        Transaction c = read(credit);
        c.setRefundOfTransactionId(purchase.getId());
        c.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        c.setReconciliationExplanation(why);
        transactions.save(c);
        graph.linkAll(List.of(new TransactionGraphService.PendingEdge(userId, credit.getId(), purchase.getId(),
                TransactionRelationship.RelationshipType.REFUND, credit.getAmount(), 70, 50,
                TransactionRelationship.Status.CANDIDATE, TransactionRelationship.DetectionMethod.RULE_ENGINE, why)));
    }

    private Transaction read(Transaction t) { return transactions.findById(t.getId()).orElseThrow(); }

    private UUID linkOf(Transaction t) { return read(t).getRefundOfTransactionId(); }

    private Object evidenceOf(Transaction t) {
        return ((Map<?, ?>) read(t).getReconciliationExplanation().get("reason")).get("evidence");
    }

    private List<TransactionRelationship> edgesOf(Transaction credit) {
        return edges.findByUserIdOrderByCreatedAtAsc(userId).stream()
                .filter(e -> e.getFromTransactionId().equals(credit.getId())).toList();
    }

    private List<AuditLog> recorded(Transaction credit) {
        return audits.findByEntityIdOrderByCreatedAtAsc(credit.getId()).stream()
                .filter(a -> a.getAction().equals("REFUND_LINK_RECHECKED")).toList();
    }

    private BigDecimal spent(YearMonth month) {
        return reports.spendByMonth(userId, month, month).get(0).spending();
    }

    private Result apply() { return job.recheck(userId, Mode.APPLY).orElseThrow(); }

    // ---- what happens to a link ----

    @Test
    void aProvenLinkStays_andIsMarkedWithItsEvidence() {
        Transaction purchase = bought(JUNE, "500.00", "Clothes Shop");
        Transaction credit = refunded(JULY, "500.00", "Clothes Shop");
        oldLink(credit, purchase);

        Result result = apply();

        assertThat(result).isEqualTo(new Result(1, 0, 0, 0, 0, 0, 0, null));
        assertThat(linkOf(credit)).isEqualTo(purchase.getId());
        assertThat(evidenceOf(credit)).isEqualTo("SAME_SHOP");
        assertThat(edgesOf(credit)).singleElement()
                .satisfies(e -> assertThat(e.getToTransactionId()).isEqualTo(purchase.getId()));
        assertThat(recorded(credit)).isEmpty();
    }

    @Test
    void aLinkToTheWrongPurchaseMoves_andTheMonthsFollow() {
        Transaction rent = bought(JUNE, "9000.00", "House Rentals");
        Transaction food = bought(JULY.minusDays(2), "300.00", "Lunch Place");
        Transaction credit = refunded(JULY, "300.00", "Lunch Place");
        oldLink(credit, rent);
        assertThat(spent(YearMonth.of(2026, 6))).isEqualByComparingTo("8700.00");
        assertThat(spent(YearMonth.of(2026, 7))).isEqualByComparingTo("300.00");

        Result result = apply();

        assertThat(linkOf(credit)).isEqualTo(food.getId());
        assertThat(spent(YearMonth.of(2026, 6))).isEqualByComparingTo("9000.00");
        assertThat(spent(YearMonth.of(2026, 7))).isEqualByComparingTo("0.00");
        assertThat(result.moved()).isEqualTo(1);
        assertThat(result.monthsChanged()).isEqualTo(2);
        assertThat(result.biggestMonthPercent()).isEqualTo(100);
        assertThat(edgesOf(credit)).singleElement()
                .satisfies(e -> assertThat(e.getToTransactionId()).isEqualTo(food.getId()));
        assertThat(recorded(credit)).singleElement().satisfies(a -> assertThat(a.getMetadata())
                .containsEntry("previousPurchaseId", rent.getId().toString())
                .containsEntry("previousStatus", "REFUND")
                .containsEntry("purchaseId", food.getId().toString()));
    }

    @Test
    void aLinkNothingProvesIsRemoved_andStillLowersSpendingInItsOwnMonth() {
        Transaction rent = bought(JUNE, "9000.00", "House Rentals");
        bought(JULY.minusDays(2), "1000.00", "Book Store");
        Transaction credit = refunded(JULY, "300.00", "Lunch Place");
        oldLink(credit, rent);

        Result result = apply();

        assertThat(result.removed()).isEqualTo(1);
        Transaction now = read(credit);
        assertThat(now.getRefundOfTransactionId()).isNull();
        assertThat(now.getReconciliationStatus()).isEqualTo(Transaction.ReconciliationStatus.OK);
        assertThat(now.getReconciliationExplanation()).isNull();
        assertThat(now.getRefundRejectedAt()).as("the customer said nothing").isNull();
        assertThat(edgesOf(credit)).isEmpty();
        assertThat(spent(YearMonth.of(2026, 6))).isEqualByComparingTo("9000.00");
        assertThat(spent(YearMonth.of(2026, 7))).isEqualByComparingTo("700.00");
        assertThat(recorded(credit)).singleElement()
                .satisfies(a -> assertThat(a.getMetadata()).containsEntry("purchaseId", null));
    }

    @Test
    void twoRefundsForOnePurchase_neverGiveBackMoreThanItCost() {
        Transaction purchase = bought(JUNE, "500.00", "Clothes Shop");
        Transaction first = refunded(JUNE.plusDays(3), "300.00", "Clothes Shop");
        Transaction second = refunded(JUNE.plusDays(5), "200.00", "Clothes Shop");
        Transaction third = refunded(JUNE.plusDays(7), "100.00", "Clothes Shop");
        for (Transaction credit : List.of(first, second, third)) oldLink(credit, purchase);

        Result result = apply();

        assertThat(result.stayed()).isEqualTo(2);
        assertThat(result.removed()).isEqualTo(1);
        assertThat(List.of(first, second, third).stream().filter(c -> linkOf(c) != null)
                .map(Transaction::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add)).isLessThanOrEqualTo(new BigDecimal("500.00"));
    }

    @Test
    void roomFreedByAWrongLink_letsAnotherRefundLink_andThatIsRecorded() {
        Transaction purchase = bought(JUNE, "500.00", "Clothes Shop");
        Transaction wrong = refunded(JUNE.plusDays(3), "500.00", "Lunch Place");
        oldLink(wrong, purchase);
        Transaction right = refunded(JUNE.plusDays(5), "500.00", "Clothes Shop");

        Result result = apply();

        assertThat(linkOf(wrong)).isNull();
        assertThat(linkOf(right)).isEqualTo(purchase.getId());
        assertThat(result.newlyLinked()).isEqualTo(1);
        assertThat(recorded(right)).singleElement()
                .satisfies(a -> assertThat(a.getMetadata()).containsEntry("previousPurchaseId", null));
    }

    // ---- what is never touched ----

    @Test
    void aLinkTheCustomerMadeIsLeftAlone() {
        Transaction rent = bought(JUNE, "9000.00", "House Rentals");
        Transaction credit = read(refunded(JULY, "300.00", "Lunch Place"));
        reconciliation.confirmRefund(userId, credit, rent);
        transactions.save(credit);

        assertThat(job.recheck(userId, Mode.APPLY)).isEmpty();
        assertThat(job.customersWithOldLinks()).doesNotContain(userId);
        assertThat(linkOf(credit)).isEqualTo(rent.getId());
    }

    @Test
    void anOldLinkTheCustomerConfirmedInTheLinkHistoryIsLeftAlone() {
        Transaction rent = bought(JUNE, "9000.00", "House Rentals");
        Transaction credit = refunded(JULY, "300.00", "Lunch Place");
        oldLink(credit, rent);
        jdbc.update("UPDATE transaction_relationships SET status = 'USER_CONFIRMED' WHERE from_transaction_id = ?", credit.getId());

        assertThat(job.recheck(userId, Mode.APPLY)).isEmpty();
        assertThat(linkOf(credit)).isEqualTo(rent.getId());
    }

    @Test
    void aDeletedAccountsLinksAreLeftAlone() {
        Transaction rent = bought(JUNE, "9000.00", "House Rentals");
        Transaction credit = refunded(JULY, "300.00", "Lunch Place");
        oldLink(credit, rent);
        jdbc.update("UPDATE accounts SET deleted_at = now() WHERE id = ?", accountId);

        assertThat(job.customersWithOldLinks()).doesNotContain(userId);
        assertThat(job.recheck(userId, Mode.APPLY)).isEmpty();
        assertThat(linkOf(credit)).isEqualTo(rent.getId());
    }

    /** The pass leaves a replaced statement's rows out, so a link released there would never be judged. */
    @Test
    void aReplacedStatementsLinksAreLeftAlone() {
        Transaction rent = bought(JUNE, "9000.00", "House Rentals");
        Transaction credit = refunded(JULY, "300.00", "Lunch Place");
        oldLink(credit, rent);
        UUID replacement = statement();
        UUID replaced = statement();
        jdbc.update("UPDATE statement_imports SET superseded_by = ? WHERE id = ?", replacement, replaced);
        jdbc.update("UPDATE transactions SET statement_import_id = ? WHERE id = ?", replaced, credit.getId());

        assertThat(job.recheck(userId, Mode.APPLY)).isEmpty();
        assertThat(linkOf(credit)).isEqualTo(rent.getId());
    }

    private UUID statement() {
        StatementImport s = new StatementImport();
        s.setUserId(userId);
        s.setAccountId(accountId);
        s.setFileName("made-up.csv");
        s.setFileContent(new byte[] {1});
        return statements.save(s).getId();
    }

    // ---- trial, skip, failure, twice ----

    @Test
    void trialSavesNothing_andReportsWhatApplyThenDoes() {
        Transaction rent = bought(JUNE, "9000.00", "House Rentals");
        bought(JULY.minusDays(2), "300.00", "Lunch Place");
        Transaction credit = refunded(JULY, "300.00", "Lunch Place");
        oldLink(credit, rent);
        assertThat(job.customersWithOldLinks()).contains(userId);
        String before = everythingStored();

        Result trial = job.recheck(userId, Mode.TRIAL).orElseThrow();

        assertThat(everythingStored()).isEqualTo(before);
        assertThat(trial.moved()).isEqualTo(1);
        assertThat(apply()).isEqualTo(trial);
        assertThat(everythingStored()).isNotEqualTo(before);
    }

    @Test
    void whenMoreThanRefundLinksWouldChange_theCustomerIsSkipped() {
        Transaction rent = bought(JUNE, "9000.00", "House Rentals");
        Transaction credit = refunded(JULY, "300.00", "Lunch Place");
        oldLink(credit, rent);
        // Two copies of one row that no pass has looked at yet: matching marks one a duplicate.
        UUID other = newAccount();
        row(other, Transaction.Type.EXPENSE, JUNE, "77.00", "UPI 111111111111 Tea Stall", "Tea Stall");
        row(other, Transaction.Type.EXPENSE, JUNE, "77.00", "UPI 111111111111 Tea Stall", "Tea Stall");
        String before = everythingStored();

        Result result = apply();

        assertThat(result.skippedBecause()).isEqualTo("other payments would change");
        assertThat(everythingStored()).isEqualTo(before);
        assertThat(recorded(credit)).isEmpty();
    }

    /** Money put into investments has its status changed by the pass, and nothing else. */
    @Test
    void aChangeOfStatusAloneIsEnoughToSkipTheCustomer() {
        oldLink(refunded(JULY, "300.00", "Lunch Place"), bought(JUNE, "9000.00", "House Rentals"));
        Category investments = new Category();
        investments.setUserId(userId);
        investments.setName(ReconciliationService.INVESTMENTS_CATEGORY);
        Transaction fund = bought(JUNE, "1000.00", "Index Fund");
        fund.setCategoryId(categories.save(investments).getId());
        transactions.save(fund);
        String before = everythingStored();

        assertThat(apply().skippedBecause()).isEqualTo("other payments would change");
        assertThat(everythingStored()).isEqualTo(before);
    }

    @Test
    void aFailureHalfwayLeavesTheCustomerAsTheyWere() {
        Transaction rent = bought(JUNE, "9000.00", "House Rentals");
        Transaction credit = refunded(JULY, "300.00", "Lunch Place");
        oldLink(credit, rent);
        String before = everythingStored();
        jdbc.execute("CREATE FUNCTION refuse_recheck() RETURNS trigger AS $$ BEGIN "
                + "IF NEW.action = 'REFUND_LINK_RECHECKED' AND NEW.user_id = '" + userId + "' THEN RAISE EXCEPTION 'refused'; END IF; "
                + "RETURN NEW; END $$ LANGUAGE plpgsql");
        jdbc.execute("CREATE TRIGGER refuse_recheck BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION refuse_recheck()");
        try {
            assertThatThrownBy(() -> job.recheck(userId, Mode.APPLY)).isInstanceOf(RuntimeException.class);
        } finally {
            jdbc.execute("DROP TRIGGER refuse_recheck ON audit_logs");
            jdbc.execute("DROP FUNCTION refuse_recheck()");
        }
        assertThat(everythingStored()).isEqualTo(before);
    }

    @Test
    void aSecondRunFindsNothingToDo() {
        Transaction shop = bought(JUNE, "500.00", "Clothes Shop");
        oldLink(refunded(JULY, "500.00", "Clothes Shop"), shop);
        oldLink(refunded(JULY, "40.00", "Lunch Place"), bought(JUNE, "9000.00", "House Rentals"));
        apply();
        String after = everythingStored();

        assertThat(job.recheck(userId, Mode.APPLY)).isEqualTo(Optional.empty());
        assertThat(job.customersWithOldLinks()).doesNotContain(userId);
        assertThat(everythingStored()).isEqualTo(after);
    }

    /** This customer's payments, links and audit rows, as stored. */
    private String everythingStored() {
        return jdbc.queryForObject("""
                SELECT concat((SELECT string_agg(t::text, '|' ORDER BY t.id) FROM transactions t WHERE t.user_id = ?),
                              (SELECT string_agg(r::text, '|' ORDER BY r.id) FROM transaction_relationships r WHERE r.user_id = ?),
                              (SELECT string_agg(a::text, '|' ORDER BY a.id) FROM audit_logs a WHERE a.user_id = ?),
                              (SELECT string_agg(c::text, '|' ORDER BY c.id) FROM accounts c WHERE c.user_id = ?))
                """, String.class, userId, userId, userId, userId);
    }
}
