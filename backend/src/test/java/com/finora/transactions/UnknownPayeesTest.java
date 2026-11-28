package com.finora.transactions;

import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** The payees "Tell us who" lists (who-is-this design, section 8.2). */
class UnknownPayeesTest {

    private static final YearMonth NOV = YearMonth.of(2026, 11);
    private final UUID userId = UUID.randomUUID();
    private final UUID accountId = UUID.randomUUID();
    private final List<Transaction> rows = new ArrayList<>();
    private UnknownPayees unknownPayees;

    @BeforeEach
    void setUp() {
        TransactionRepository transactionRepository = mock(TransactionRepository.class);
        AccountRepository accountRepository = mock(AccountRepository.class);
        Account account = mock(Account.class);
        when(account.getId()).thenReturn(accountId);
        when(accountRepository.findByUserId(userId)).thenReturn(List.of(account));
        when(transactionRepository.findUnknownTypedRowsWithKey(eq(userId), any())).thenAnswer(inv -> List.copyOf(rows));
        unknownPayees = new UnknownPayees(transactionRepository, accountRepository);
    }

    private Transaction row(String key, double amount, LocalDate date, Transaction.Type type, boolean waiting) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnDate(date);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnType(type);
        t.setDescription("UPI/SAMPLE PAYEE/" + key + "/900011112200"); // synthetic-ok
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.UNKNOWN);
        t.setNeedsCategoryReview(waiting);
        rows.add(t);
        return t;
    }

    @Test
    void listsUnknownOnePayeeKeysEvenWhenAlreadySorted() {
        row("vpa:samplesorted", 100, LocalDate.of(2026, 11, 3), Transaction.Type.EXPENSE, false);

        assertThat(unknownPayees.forMonth(userId, NOV)).extracting(UnknownPayees.Group::key)
                .containsExactly("vpa:samplesorted");
    }

    @Test
    void skipsWeakKeysAndPaymentsNoTotalCounts() {
        row("cut:samplecutprefix", 100, LocalDate.of(2026, 11, 3), Transaction.Type.EXPENSE, true);
        row("vpa:pg.razorpay", 100, LocalDate.of(2026, 11, 3), Transaction.Type.EXPENSE, true);
        Transaction transfer = row("vpa:sampletransfer", 100, LocalDate.of(2026, 11, 3), Transaction.Type.EXPENSE, true);
        transfer.setTransfer(true);

        assertThat(unknownPayees.forMonth(userId, NOV)).isEmpty();
    }

    @Test
    void listsOnlyPayeesWithMoneyOutInTheMonth() {
        row("vpa:sampleoctober", 900, LocalDate.of(2026, 10, 30), Transaction.Type.EXPENSE, true);
        row("vpa:samplemoneyin", 900, LocalDate.of(2026, 11, 4), Transaction.Type.INCOME, true);
        row("vpa:samplenov", 50, LocalDate.of(2026, 11, 4), Transaction.Type.EXPENSE, true);

        assertThat(unknownPayees.forMonth(userId, NOV)).extracting(UnknownPayees.Group::key)
                .containsExactly("vpa:samplenov");
    }

    @Test
    void ranksByMoneyOutInTheMonthThenAllTime() {
        row("vpa:samplesmall", 100, LocalDate.of(2026, 11, 2), Transaction.Type.EXPENSE, true);
        row("vpa:samplebig", 400, LocalDate.of(2026, 11, 3), Transaction.Type.EXPENSE, true);
        row("vpa:sampletie", 100, LocalDate.of(2026, 11, 1), Transaction.Type.EXPENSE, true);
        row("vpa:sampletie", 900, LocalDate.of(2026, 9, 1), Transaction.Type.EXPENSE, false);

        assertThat(unknownPayees.forMonth(userId, NOV)).extracting(UnknownPayees.Group::key)
                .containsExactly("vpa:samplebig", "vpa:sampletie", "vpa:samplesmall");
    }

    @Test
    void groupsBothDirectionsOfOnePayeeTogether() {
        row("vpa:sampleboth", 100, LocalDate.of(2026, 11, 2), Transaction.Type.EXPENSE, true);
        row("vpa:sampleboth", 40, LocalDate.of(2026, 11, 5), Transaction.Type.INCOME, true);

        List<UnknownPayees.Group> groups = unknownPayees.forMonth(userId, NOV);

        assertThat(groups).hasSize(1);
        assertThat(groups.get(0).rows()).hasSize(2);
    }
}
