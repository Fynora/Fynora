package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.inflow.InflowDtos;
import com.finora.inflow.InflowKindService;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** The refund pass as the running app wires it: the user's real answers and the V389 mark hold it back. */
class RefundAnswersIT extends AbstractIntegrationTest {

    @Autowired private ReconciliationService reconciliation;
    @Autowired private InflowKindService inflowKinds;
    @Autowired private UserRepository users;
    @Autowired private AccountRepository accounts;
    @Autowired private TransactionRepository transactions;

    private UUID userId;
    private UUID accountId;
    private Transaction purchase;
    private Transaction refund;

    @BeforeEach
    void aPurchaseAndItsRefund() {
        User u = new User();
        u.setEmail("refund-answers-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant");
        u.setFullName("Refund Answers IT");
        u.setAccountScope(User.SCOPE_USER);
        userId = users.save(u).getId();
        Account account = new Account();
        account.setUserId(userId);
        account.setName("Refund IT Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.valueOf(1000));
        accountId = accounts.save(account).getId();
        purchase = save(Transaction.Type.EXPENSE, 1, "UPI CLOTHES SHOP");
        refund = save(Transaction.Type.INCOME, 9, "REFUND CLOTHES SHOP");
    }

    private Transaction save(Transaction.Type type, int day, String description) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnDate(LocalDate.of(2026, 7, day));
        t.setAmount(new BigDecimal("499.00"));
        t.setTxnType(type);
        t.setDescription(description);
        t.setMerchant("Clothes Shop");
        t.setCounterpartyType(CounterpartyType.BUSINESS);
        t.setCounterpartyKey("vpa:clothesshop");
        return transactions.save(t);
    }

    private UUID linkedPurchase() {
        reconciliation.reconcileForUser(userId);
        return transactions.findById(refund.getId()).orElseThrow().getRefundOfTransactionId();
    }

    private void answer(com.finora.service.InflowChoices.Scope scope) {
        UUID kind = inflowKinds.list(userId).stream().filter(k -> "INCOME".equals(k.builtIn())).findFirst().orElseThrow().id();
        inflowKinds.setChoice(userId, refund.getId(), new InflowDtos.SetChoiceRequest(kind, scope));
    }

    @Test
    void withNoAnswer_theRefundIsLinked() {
        assertThat(linkedPurchase()).isEqualTo(purchase.getId());
    }

    @Test
    void anAnswerOnThePayment_holdsTheLinkBack() {
        answer(InflowChoices.Scope.ROW);

        assertThat(linkedPurchase()).isNull();
    }

    @Test
    void anAnswerForTheSender_holdsTheLinkBack() {
        answer(InflowChoices.Scope.SENDER);

        assertThat(linkedPurchase()).isNull();
    }

    @Test
    void theNotThisPurchaseMark_isSaved_andHoldsTheLinkBack() {
        refund = transactions.findById(refund.getId()).orElseThrow();
        refund.setRefundRejectedAt(Instant.now());
        transactions.save(refund);

        assertThat(linkedPurchase()).isNull();
        assertThat(transactions.findById(refund.getId()).orElseThrow().getRefundRejectedAt()).isNotNull();
    }
}
