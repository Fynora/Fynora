package com.finora.imports.migration;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.entity.TransactionRelationship;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.ReconciliationService;
import com.finora.service.TransactionGraphService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.support.EncodedResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ScriptUtils;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.Connection;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V340: card bills already linked to a card statement are marked, and the ones still waiting stop
 * waiting, remembered so an unlink gives the flag back. Flyway has already applied the file to the
 * empty test database, so it runs here again over rows set back to how they stood before it: the
 * links made by a real reconciliation, the new columns reset by SQL. Every value is synthetic.
 */
class V340CardBillLinkReviewIT extends AbstractIntegrationTest {

    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private StatementImportRepository statementImportRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private ReconciliationService reconciliationService;
    @Autowired private TransactionGraphService transactionGraphService;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private DataSource dataSource;

    private static final LocalDate DUE = LocalDate.of(2026, 7, 15);

    private record Card(UUID userId, Account savings) {}

    private Card customerWithABill(String totalDue) {
        User user = new User();
        user.setEmail("v340-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("V340 IT User");
        user.setPhoneVerified(true);
        UUID userId = userRepository.save(user).getId();
        Account savings = account(userId, Account.Type.SAVINGS, null);
        Account card = account(userId, Account.Type.CREDIT_CARD, "XXXXXXXXXXXX4321");
        StatementImport s = new StatementImport();
        s.setUserId(userId);
        s.setAccountId(card.getId());
        s.setFileName("card.pdf");
        s.setSourceFormat("PDF");
        s.setFileContent(new byte[]{1});
        s.setContentHash("v340-it-" + UUID.randomUUID());
        s.setTotalAmountDue(new BigDecimal(totalDue));
        s.setPaymentDueDate(DUE);
        StatementImport statement = statementImportRepository.save(s);
        Transaction charge = txn(userId, card, DUE.minusDays(25), totalDue, "SHOP");
        charge.setStatementImportId(statement.getId());
        transactionRepository.save(charge);
        return new Card(userId, savings);
    }

    private Account account(UUID userId, Account.Type type, String masked) {
        Account a = new Account();
        a.setUserId(userId);
        a.setName(type + " account");
        a.setAccountType(type);
        a.setBalance(BigDecimal.ZERO);
        a.setAccountNumberMasked(masked);
        return accountRepository.save(a);
    }

    private Transaction txn(UUID userId, Account account, LocalDate date, String amount, String description) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(account.getId());
        t.setTxnDate(date);
        t.setAmount(new BigDecimal(amount));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setDescription(description);
        t.setSource(Transaction.Source.CSV_IMPORT);
        return t;
    }

    /** A paid bill, linked by a real reconciliation, then set back to how rows stood before V340. */
    private UUID linkedBill(boolean waiting, boolean transfer) {
        Card c = customerWithABill("2500.00");
        UUID id = transactionRepository.save(txn(c.userId(), c.savings(), DUE.minusDays(5), "2500.00", "NEFT CC PAYMENT")).getId();
        reconciliationService.reconcileForUser(c.userId());
        assertThat(transactionGraphService.ccPaymentFromTransactionIds(
                java.util.List.of(transactionRepository.findById(id).orElseThrow()))).containsExactly(id);
        jdbc.update("""
                UPDATE transactions SET card_bill_linked = FALSE, review_cleared_by_card_bill_link = FALSE,
                       needs_category_review = ?, is_transfer = ? WHERE id = ?
                """, waiting, transfer, id);
        return id;
    }

    private Map<String, Object> state(UUID id) {
        return jdbc.queryForMap("""
                SELECT card_bill_linked, review_cleared_by_card_bill_link, needs_category_review
                FROM transactions WHERE id = ?""", id);
    }

    private void runV340() throws Exception {
        try (Connection connection = dataSource.getConnection()) {
            ScriptUtils.executeSqlScript(connection, new EncodedResource(new ClassPathResource(
                    "db/migration/V340__card_bill_link_review.sql")));
        }
    }

    @Test
    void aLinkedWaitingBill_isMarkedAndStopsWaiting_andASecondRunChangesNothing() throws Exception {
        UUID waiting = linkedBill(true, false);
        UUID notWaiting = linkedBill(false, false);

        runV340();
        assertThat(state(waiting)).containsEntry("card_bill_linked", true)
                .containsEntry("review_cleared_by_card_bill_link", true)
                .containsEntry("needs_category_review", false);
        assertThat(state(notWaiting)).containsEntry("card_bill_linked", true)
                .containsEntry("review_cleared_by_card_bill_link", false)
                .containsEntry("needs_category_review", false);

        Object updatedAt = jdbc.queryForObject("SELECT updated_at FROM transactions WHERE id = ?", Object.class, waiting);
        runV340();
        assertThat(jdbc.queryForObject("SELECT updated_at FROM transactions WHERE id = ?", Object.class, waiting))
                .as("a marked row no longer matches").isEqualTo(updatedAt);
    }

    @Test
    void aLinkedTransferKeepsItsFlag_andARejectedLinkIsLeftAlone() throws Exception {
        UUID transfer = linkedBill(true, true);
        UUID rejected = linkedBill(true, false);
        jdbc.update("UPDATE transaction_relationships SET status = ? WHERE from_transaction_id = ?",
                TransactionRelationship.Status.REJECTED.name(), rejected);

        runV340();
        assertThat(state(transfer)).containsEntry("card_bill_linked", true)
                .containsEntry("review_cleared_by_card_bill_link", false)
                .containsEntry("needs_category_review", true);
        assertThat(state(rejected)).containsEntry("card_bill_linked", false)
                .containsEntry("needs_category_review", true);
    }
}
