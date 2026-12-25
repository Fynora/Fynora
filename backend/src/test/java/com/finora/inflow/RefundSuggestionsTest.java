package com.finora.inflow;

import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.people.ReportRows;
import com.finora.repository.TransactionRepository;
import com.finora.service.TransactionGraphService;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** Which purchase "Is this a refund for ...?" asks about. */
class RefundSuggestionsTest {

    private static final LocalDate CAME_IN = LocalDate.of(2026, 10, 31);

    private final UUID userId = UUID.randomUUID();
    private final Account savings = account(Account.Type.SAVINGS);
    private final Account card = account(Account.Type.CREDIT_CARD);
    private final TransactionRepository transactions = mock(TransactionRepository.class);
    private final TransactionGraphService graph = mock(TransactionGraphService.class);
    private final RefundSuggestions suggestions = new RefundSuggestions(transactions, ReportRows.withoutPeople(graph));
    private final List<Transaction> ledger = new ArrayList<>();

    @BeforeEach
    void theLedgerIsWhatTheQueryReturns() {
        when(transactions.findByUserIdAndTxnDateBetweenAndAccountIdIn(any(), any(), any(), any())).thenReturn(ledger);
    }

    private static Account account(Account.Type type) {
        Account a = new Account();
        ReflectionTestUtils.setField(a, "id", UUID.randomUUID());
        a.setAccountType(type);
        return a;
    }

    private Transaction row(Account on, Transaction.Type type, LocalDate date, String amount, String merchant) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(userId);
        t.setAccountId(on.getId());
        t.setTxnType(type);
        t.setTxnDate(date);
        t.setAmount(new BigDecimal(amount));
        t.setMerchant(merchant);
        t.setDescription("UPI PAYMENT 1");
        t.setCounterpartyType(CounterpartyType.BUSINESS);
        ledger.add(t);
        return t;
    }

    private Transaction bought(String amount, LocalDate date) {
        return row(savings, Transaction.Type.EXPENSE, date, amount, "Train App");
    }

    private Transaction credit() {
        return row(savings, Transaction.Type.INCOME, CAME_IN, "280.00", "Train App");
    }

    private InflowDtos.RefundSuggestionDto suggested(Transaction credit) {
        return suggestions.forCredits(userId, List.of(credit), List.of(savings, card)).get(credit.getId());
    }

    @Test
    void suggestsTheNearestPurchaseAtTheSameShop() {
        bought("900.00", CAME_IN.minusDays(30));
        Transaction nearest = bought("421.00", CAME_IN.minusDays(4));
        row(savings, Transaction.Type.EXPENSE, CAME_IN.minusDays(1), "500.00", "Grocer Mart");

        InflowDtos.RefundSuggestionDto s = suggested(credit());

        assertThat(s.purchaseTransactionId()).isEqualTo(nearest.getId());
        assertThat(s.label()).isEqualTo("Train App");
        assertThat(s.date()).isEqualTo(CAME_IN.minusDays(4));
        assertThat(s.amount()).isEqualByComparingTo("421");
        assertThat(s.costAfter()).isEqualByComparingTo("141");
    }

    @Test
    void onTheSameDay_theClosestAmountIsAsked() {
        bought("900.00", CAME_IN.minusDays(4));
        Transaction exact = bought("280.00", CAME_IN.minusDays(4));
        bought("421.00", CAME_IN.minusDays(4));
        assertThat(suggested(credit()).purchaseTransactionId()).isEqualTo(exact.getId());
        assertThat(suggested(credit()).costAfter()).isEqualByComparingTo("0");
    }

    @Test
    void usesWhatIsLeft_whenThePurchaseWasPartlyRefunded() {
        Transaction purchase = bought("421.00", CAME_IN.minusDays(4));
        Transaction earlier = row(savings, Transaction.Type.INCOME, CAME_IN.minusDays(2), "100.00", "Train App");
        earlier.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        earlier.setRefundOfTransactionId(purchase.getId());

        assertThat(suggested(credit()).amount()).isEqualByComparingTo("421");
        assertThat(suggested(credit()).costAfter()).isEqualByComparingTo("41");

        earlier.setAmount(new BigDecimal("141.01")); // 279.99 left
        assertThat(suggested(credit())).isNull();
    }

    /** A refund dated after every listed credit is outside what is read, and still uses the purchase up. */
    @Test
    void aLaterRefund_stillUsesUpThePurchase() {
        Transaction purchase = bought("421.00", CAME_IN.minusDays(4));
        Transaction later = row(savings, Transaction.Type.INCOME, CAME_IN.plusDays(40), "400.00", "Train App");
        ledger.remove(later);
        later.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        later.setRefundOfTransactionId(purchase.getId());
        when(transactions.findByUserIdAndRefundOfTransactionIdIsNotNullAndTxnDateAfter(userId, CAME_IN)).thenReturn(List.of(later));

        assertThat(suggested(credit())).isNull();
    }

    @Test
    void atTheEdges() {
        Transaction oldest = bought("280.00", CAME_IN.minusDays(180));
        assertThat(suggested(credit()).purchaseTransactionId()).isEqualTo(oldest.getId());
        Transaction sameDay = bought("280.00", CAME_IN);
        assertThat(suggested(credit()).purchaseTransactionId()).isEqualTo(sameDay.getId());
    }

    @Test
    void noSuggestion_becauseOfTheCredit() {
        bought("421.00", CAME_IN.minusDays(4));
        assertThat(suggested(credit())).isNotNull();

        for (String word : List.of("UPI TRAIN APP REFUND", "NEFT REVERSAL TRAIN APP")) {
            Transaction worded = credit();
            worded.setDescription(word);
            assertThat(suggested(worded)).as(word).isNull();
        }
        Transaction marked = credit();
        marked.setRefundRejectedAt(Instant.now());
        assertThat(suggested(marked)).as("not this purchase, or not sure").isNull();
        Transaction friend = credit();
        friend.setCounterpartyType(CounterpartyType.PERSON);
        assertThat(suggested(friend)).as("a person").isNull();
        for (CounterpartyType unknown : new CounterpartyType[]{CounterpartyType.UNKNOWN, null}) {
            Transaction stranger = credit();
            stranger.setCounterpartyType(unknown);
            assertThat(suggested(stranger)).as("an unknown sender on a bank account").isNull();
        }
        Transaction gateway = credit();
        gateway.setCounterpartyKey("vpa:pg.razorpay");
        assertThat(suggested(gateway)).as("a payment gateway's shared id").isNull();
    }

    @Test
    void noSuggestion_becauseOfThePurchase() {
        bought("421.00", CAME_IN.plusDays(1));
        bought("421.00", CAME_IN.minusDays(181));
        bought("279.99", CAME_IN.minusDays(4));
        row(card, Transaction.Type.EXPENSE, CAME_IN.minusDays(4), "421.00", "Train App");
        row(savings, Transaction.Type.INCOME, CAME_IN.minusDays(4), "421.00", "Train App");
        bought("421.00", CAME_IN.minusDays(4)).setReconciliationStatus(Transaction.ReconciliationStatus.INVESTMENT_TRANSFER);
        Transaction moved = bought("421.00", CAME_IN.minusDays(4));
        moved.setTransfer(true);
        moved.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        Transaction copy = bought("421.00", CAME_IN.minusDays(4));
        copy.setIsDuplicateOf(UUID.randomUUID());
        copy.setReconciliationStatus(Transaction.ReconciliationStatus.DUPLICATE);
        bought("421.00", CAME_IN.minusDays(4)).setReconciliationStatus(Transaction.ReconciliationStatus.SUPERSEDED);
        assertThat(suggested(credit())).isNull();

        Transaction cardBill = bought("421.00", CAME_IN.minusDays(4));
        when(graph.ccPaymentFromTransactionIds(any())).thenReturn(Set.of(cardBill.getId()));
        assertThat(suggested(credit())).as("a card bill is not counted as spending").isNull();
    }

    @Test
    void suggestsForAnUnnamedCreditOnACard_whenTheShopIsInTheText() {
        Transaction purchase = row(card, Transaction.Type.EXPENSE, CAME_IN.minusDays(4), "421.00", "Exampletrip");
        Transaction credit = row(card, Transaction.Type.INCOME, CAME_IN, "280.00", null);
        credit.setDescription("EXAMPLETRIP MUMBAI IN");
        credit.setCounterpartyType(CounterpartyType.UNKNOWN);
        assertThat(suggested(credit).purchaseTransactionId()).isEqualTo(purchase.getId());

        credit.setCounterpartyType(CounterpartyType.PERSON);
        assertThat(suggested(credit)).isNull();
    }

    @Test
    void aLowerCaseShopName_isCapitalised() {
        bought("421.00", CAME_IN.minusDays(4)).setMerchant("train app");
        assertThat(suggested(credit()).label()).isEqualTo("Train App");
    }

    @Test
    void aTaxRefund_isNotAskedAbout() {
        bought("421.00", CAME_IN.minusDays(4));
        Transaction tax = credit();
        tax.setDescription("NEFT INCOME TAX REFUND AY2026-27");
        assertThat(suggested(tax)).isNull();
    }

    @Test
    void readsPurchasesOnce_forAWholeList() {
        bought("421.00", CAME_IN.minusDays(4));
        List<Transaction> credits = new ArrayList<>();
        for (int i = 0; i < 20; i++) credits.add(credit());
        credits.get(3).setTxnDate(CAME_IN.minusDays(2));

        Map<UUID, InflowDtos.RefundSuggestionDto> found = suggestions.forCredits(userId, credits, List.of(savings));

        assertThat(found).hasSize(20);
        verify(transactions, times(1)).findByUserIdAndTxnDateBetweenAndAccountIdIn(
                userId, CAME_IN.minusDays(182), CAME_IN, Set.of(savings.getId()));
    }

    @Test
    void readsNothing_whenNoCreditCouldBeARefund() {
        Transaction friend = credit();
        friend.setCounterpartyType(CounterpartyType.PERSON);
        assertThat(suggestions.forCredits(userId, List.of(friend), List.of(savings))).isEmpty();
        assertThat(suggestions.forCredits(userId, List.of(), List.of())).isEmpty();
        verifyNoInteractions(transactions);
    }
}
