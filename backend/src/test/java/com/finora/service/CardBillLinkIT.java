package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.entity.TransactionRelationship;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRelationshipRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Card bills named by their issuer, and what a link to the card statement does to a bill's review
 * flag, against real Postgres. Found 2026-11-27 (break-test of #2570): "UPI/ICICI Bank Cred/..."
 * and net banking's ".../ICICI BANK CREDIT CA/..." were filed as Transfer but never linked to the
 * card statement unless paid to the exact amount through a "cred" rail, so they stayed in spending
 * beside the card's own purchases; and a linked bill kept "needs review". Every value is synthetic.
 */
class CardBillLinkIT extends AbstractIntegrationTest {

    @Autowired private ReconciliationService reconciliationService;
    @Autowired private TransactionGraphService transactionGraphService;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private TransactionRelationshipRepository relationshipRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private StatementImportRepository statementImportRepository;
    @Autowired private UserRepository userRepository;

    private static final LocalDate DUE = LocalDate.of(2026, 7, 15);

    private record Fixture(UUID userId, Account savings, Account card, StatementImport statement, Transaction charge) {}

    private Fixture fixture(String totalDue) {
        User user = new User();
        user.setEmail("card-bill-link-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Card Bill Link IT User");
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
        s.setContentHash("card-bill-link-it-" + UUID.randomUUID());
        s.setTotalAmountDue(new BigDecimal(totalDue));
        s.setPaymentDueDate(DUE);
        StatementImport statement = statementImportRepository.save(s);

        Transaction charge = txn(userId, card, DUE.minusDays(25), totalDue, "SHOP");
        charge.setStatementImportId(statement.getId());
        charge = transactionRepository.save(charge);
        return new Fixture(userId, savings, card, statement, charge);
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

    private Transaction save(Transaction t) {
        return transactionRepository.save(t);
    }

    /** Payments whose live CC_PAYMENT edges point at this statement's charge. */
    private Set<UUID> livePaymentsFor(Fixture f) {
        return relationshipRepository.findByUserIdAndRelationshipTypeAndSupersededByIsNull(
                        f.userId(), TransactionRelationship.RelationshipType.CC_PAYMENT)
                .stream()
                .filter(e -> e.getStatus() != TransactionRelationship.Status.REJECTED)
                .filter(e -> e.getToTransactionId().equals(f.charge().getId()))
                .map(TransactionRelationship::getFromTransactionId)
                .collect(java.util.stream.Collectors.toSet());
    }

    private boolean linked(Transaction payment) {
        return !transactionGraphService.ccPaymentFromTransactionIds(List.of(payment)).isEmpty();
    }

    private Transaction reload(Transaction t) {
        return transactionRepository.findById(t.getId()).orElseThrow();
    }

    @Test
    void issuerNamedBills_linkToTheCardStatement_andLeaveSpending_paidInFullOrInPart() {
        String[][] shapes = {
                {"1500.00", "UPI/ICICI Bank Cred/100000000001/Sent using Paytm"},
                {"2500.00", "BIL/100000000001/ICICI BANK CREDIT CA/100000000002"},
                {"1500.00", "BIL/100000000001/ICICI BANK CREDIT CA/100000000002"},
                {"2500.00", "UPI/HDFC Bank Credit Card/100000000001/Payment"},
        };
        for (String[] shape : shapes) {
            Fixture f = fixture("2500.00");
            Transaction payment = save(txn(f.userId(), f.savings(), DUE.minusDays(5), shape[0], shape[1]));
            reconciliationService.reconcileForUser(f.userId());
            assertThat(linked(payment)).as(shape[1] + " paying " + shape[0]).isTrue();
        }
    }

    @Test
    void withTwoCards_anIssuerNamedPartPaymentNamingNeither_staysUnlinked() {
        Fixture f = fixture("2500.00");
        account(f.userId(), Account.Type.CREDIT_CARD, "XXXXXXXXXXXX9876");
        Transaction part = save(txn(f.userId(), f.savings(), DUE.minusDays(5), "1500.00",
                "UPI/ICICI Bank Cred/100000000001/Sent using Paytm"));
        reconciliationService.reconcileForUser(f.userId());
        assertThat(linked(part)).as("it could be paying either card").isFalse();
    }

    @Test
    void anIssuerNamedPaymentThatIsNotNearTheBill_staysUnlinked() {
        Fixture f = fixture("2500.00");
        Transaction early = save(txn(f.userId(), f.savings(), DUE.minusDays(90), "1500.00",
                "UPI/ICICI Bank Cred/100000000001/Sent using Paytm"));
        reconciliationService.reconcileForUser(f.userId());
        assertThat(linked(early)).as("outside the bill's window").isFalse();
    }

    @Test
    void aWaitingBill_stopsWaitingWhenLinked_andWaitsAgainWhenItsStatementGoes() {
        Fixture f = fixture("2500.00");
        Transaction bill = txn(f.userId(), f.savings(), DUE.minusDays(5), "2500.00", "NEFT/100000000001/PAYMENT TO CARD 4321");
        bill.setNeedsCategoryReview(true);
        bill = save(bill);

        reconciliationService.reconcileForUser(f.userId());
        Transaction afterLink = reload(bill);
        assertThat(linked(afterLink)).isTrue();
        assertThat(afterLink.isCardBillLinked()).isTrue();
        assertThat(afterLink.isNeedsCategoryReview()).as("out of spending, nothing to ask").isFalse();

        // What StatementImportService.delete does: the charges go, the statement goes, then a reconcile.
        transactionRepository.delete(transactionRepository.findById(f.charge().getId()).orElseThrow());
        statementImportRepository.delete(f.statement());
        reconciliationService.reconcileForUser(f.userId());
        Transaction afterUnlink = reload(bill);
        assertThat(linked(afterUnlink)).isFalse();
        assertThat(afterUnlink.isCardBillLinked()).isFalse();
        assertThat(afterUnlink.isNeedsCategoryReview()).as("spending again, so asked again").isTrue();
    }

    @Test
    void aBillNotWaiting_staysNotWaiting_throughLinkAndUnlink() {
        Fixture f = fixture("2500.00");
        Transaction bill = save(txn(f.userId(), f.savings(), DUE.minusDays(5), "2500.00", "NEFT CC PAYMENT"));
        reconciliationService.reconcileForUser(f.userId());
        assertThat(reload(bill).isCardBillLinked()).isTrue();

        transactionRepository.delete(transactionRepository.findById(f.charge().getId()).orElseThrow());
        statementImportRepository.delete(f.statement());
        reconciliationService.reconcileForUser(f.userId());
        assertThat(reload(bill).isCardBillLinked()).isFalse();
        assertThat(reload(bill).isNeedsCategoryReview()).isFalse();
    }

    @Test
    void aWindowedImportRun_stillUnmarksABillWhoseLinkWentElsewhere() {
        Fixture f = fixture("2500.00");
        Transaction bill = txn(f.userId(), f.savings(), DUE.minusDays(5), "2500.00", "NEFT CC PAYMENT");
        bill.setNeedsCategoryReview(true);
        bill = save(bill);
        reconciliationService.reconcileForUser(f.userId());
        assertThat(reload(bill).isCardBillLinked()).isTrue();

        transactionRepository.delete(transactionRepository.findById(f.charge().getId()).orElseThrow());
        statementImportRepository.delete(f.statement());
        // An import a year later: its window does not reach the bill.
        reconciliationService.reconcileForImport(f.userId(), DUE.plusYears(1), DUE.plusYears(1));
        assertThat(reload(bill).isCardBillLinked()).isFalse();
        assertThat(reload(bill).isNeedsCategoryReview()).isTrue();
    }
}
