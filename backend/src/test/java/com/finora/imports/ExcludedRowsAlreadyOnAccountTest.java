package com.finora.imports;

import com.finora.dto.ImportDto.ConfirmedRow;
import com.finora.entity.Transaction;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * {@link DuplicateDetector#excludedRowsAlreadyOnAccount}: which unticked review rows the target
 * account's ledger already holds. The closing-balance check counts these as present, so every
 * case where a row is NOT really in the ledger has to come out as missing. Synthetic figures only.
 */
class ExcludedRowsAlreadyOnAccountTest {

    private static final LocalDate DAY = LocalDate.of(2026, 12, 2);

    private final UUID userId = UUID.randomUUID();
    private final UUID accountId = UUID.randomUUID();
    private TransactionRepository transactionRepository;
    private DuplicateDetector detector;
    private final List<Transaction> ledger = new ArrayList<>();

    @BeforeEach
    void setUp() {
        transactionRepository = mock(TransactionRepository.class);
        detector = new DuplicateDetector(transactionRepository, mock(AccountRepository.class));
        when(transactionRepository.findByUserIdAndTxnDateBetweenAndAccountIdIn(
                eq(userId), eq(DAY), eq(DAY), eq(List.of(accountId)))).thenReturn(ledger);
    }

    private Transaction held(String description, String amount, Transaction.Type type) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnDate(DAY);
        t.setDescription(description);
        t.setAmount(new BigDecimal(amount));
        t.setTxnType(type);
        ledger.add(t);
        return t;
    }

    private static ConfirmedRow unticked(String description, String amount, String type) {
        return unticked(description, amount, type, null);
    }

    private static ConfirmedRow unticked(String description, String amount, String type, String balanceAfter) {
        return new ConfirmedRow(DAY, description, new BigDecimal(amount), type, "Other", false, "rule", null,
                true, null, balanceAfter == null ? null : new BigDecimal(balanceAfter), false);
    }

    private List<ConfirmedRow> present(ConfirmedRow... rows) {
        return detector.excludedRowsAlreadyOnAccount(userId, accountId, List.of(rows), Set.of());
    }

    @Test
    @DisplayName("same date, value, direction and description (case and spaces folded) is already held")
    void exactMatchIsPresent() {
        held("Grocery Store ", "400.0", Transaction.Type.EXPENSE);
        ConfirmedRow row = unticked("GROCERY STORE", "400.00", "EXPENSE");

        assertThat(present(row)).containsExactly(row);
    }

    @Test
    @DisplayName("the opposite direction is not the same money")
    void directionMismatchIsMissing() {
        held("GROCERY STORE", "400.00", Transaction.Type.INCOME);

        assertThat(present(unticked("GROCERY STORE", "400.00", "EXPENSE"))).isEmpty();
    }

    @Test
    @DisplayName("a different amount is missing")
    void amountMismatchIsMissing() {
        held("GROCERY STORE", "400.00", Transaction.Type.EXPENSE);

        assertThat(present(unticked("GROCERY STORE", "400.01", "EXPENSE"))).isEmpty();
    }

    @Test
    @DisplayName("a narration printed differently matches on the running balance after it")
    void balanceMatchIsPresent() {
        held("UPI/GROCERY", "400.00", Transaction.Type.EXPENSE).setBalanceAfter(new BigDecimal("9600.00"));
        ConfirmedRow row = unticked("UPI-GROCERY STORE/REF", "400.00", "EXPENSE", "9600");

        assertThat(present(row)).containsExactly(row);
    }

    @Test
    @DisplayName("a different narration with no running balance to compare is missing")
    void differentNarrationWithoutBalanceIsMissing() {
        held("UPI/GROCERY", "400.00", Transaction.Type.EXPENSE);

        assertThat(present(unticked("UPI-GROCERY STORE/REF", "400.00", "EXPENSE"))).isEmpty();
    }

    @Test
    @DisplayName("one ledger row accounts for one unticked row only")
    void eachLedgerRowIsUsedOnce() {
        held("TEA STALL", "20.00", Transaction.Type.EXPENSE);
        ConfirmedRow first = unticked("TEA STALL", "20.00", "EXPENSE");
        ConfirmedRow second = unticked("TEA STALL", "20.00", "EXPENSE");

        assertThat(present(first, second)).hasSize(1);
    }

    @Test
    @DisplayName("two ledger rows account for two identical unticked rows")
    void twoLedgerRowsCoverTwoUntickedRows() {
        held("TEA STALL", "20.00", Transaction.Type.EXPENSE);
        held("TEA STALL", "20.00", Transaction.Type.EXPENSE);

        assertThat(present(unticked("TEA STALL", "20.00", "EXPENSE"), unticked("TEA STALL", "20.00", "EXPENSE")))
                .hasSize(2);
    }

    @Test
    @DisplayName("a ledger row marked as a duplicate of another no longer stands for the money")
    void markedDuplicateIsNotCounted() {
        held("GROCERY STORE", "400.00", Transaction.Type.EXPENSE).setIsDuplicateOf(UUID.randomUUID());

        assertThat(present(unticked("GROCERY STORE", "400.00", "EXPENSE"))).isEmpty();
    }

    @Test
    @DisplayName("a superseded ledger row is not counted")
    void supersededIsNotCounted() {
        held("GROCERY STORE", "400.00", Transaction.Type.EXPENSE)
                .setReconciliationStatus(Transaction.ReconciliationStatus.SUPERSEDED);

        assertThat(present(unticked("GROCERY STORE", "400.00", "EXPENSE"))).isEmpty();
    }

    @Test
    @DisplayName("rows of a statement this one may supersede are not counted")
    void ignoredStatementIsNotCounted() {
        UUID samePeriodStatement = UUID.randomUUID();
        held("GROCERY STORE", "400.00", Transaction.Type.EXPENSE).setStatementImportId(samePeriodStatement);

        assertThat(detector.excludedRowsAlreadyOnAccount(userId, accountId,
                List.of(unticked("GROCERY STORE", "400.00", "EXPENSE")), Set.of(samePeriodStatement))).isEmpty();
    }

    @Test
    @DisplayName("a row with no usable direction matches nothing rather than throwing")
    void unknownTypeIsMissing() {
        held("GROCERY STORE", "400.00", Transaction.Type.EXPENSE);

        assertThat(present(unticked("GROCERY STORE", "400.00", "SOMETHING"))).isEmpty();
    }

    @Test
    @DisplayName("nothing left out costs no query")
    void noExcludedRowsNoQuery() {
        assertThat(detector.excludedRowsAlreadyOnAccount(userId, accountId, List.of(), Set.of())).isEmpty();
        verify(transactionRepository, never()).findByUserIdAndTxnDateBetweenAndAccountIdIn(any(), any(), any(), any());
    }
}
