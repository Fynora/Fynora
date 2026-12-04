package com.finora.aisort;

import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.observability.AiSortMetrics;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.FynAvailabilityGuard;
import com.finora.service.FynCategorizationFallbackService;
import com.finora.service.FynCostGovernanceService;
import com.finora.service.TermsConsentService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import com.finora.entity.PayeeJoin;
import com.finora.people.PayeeJoinReader;
import com.finora.util.PayeeJoins;
import org.springframework.test.util.ReflectionTestUtils;

/** Payee joins design, section 6: AI sorting asks once per joined payee, with the key and the
 *  narration of the same payment, so the cache every customer shares holds only keys banks print. */
class AiSortServiceJoinsTest {

    private final UUID userId = UUID.randomUUID();

    private Transaction row(String narration, int day) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(userId);
        t.setDescription(narration);
        t.applyCounterpartyTyping(narration, com.finora.util.CounterpartyAnswers.NONE);
        t.setAmount(BigDecimal.valueOf(500));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setTxnDate(LocalDate.of(2026, 11, day));
        return t;
    }

    @Test
    void aJoinedPayeeIsOnePayee_askedWithItsFirstPaymentsOwnKey() {
        Transaction byName = row("UPI-QZX HARDWARE STORE-REF881201", 12);
        Transaction byId = row("UPI/Qzx Hardware/qzxhardware@ybl/REF881202", 10);
        TransactionRepository transactions = mock(TransactionRepository.class);
        when(transactions.findWaitingExpensesInImports(eq(userId), anyCollection())).thenReturn(List.of(byName, byId));
        FynCategorizationFallbackService fallback = mock(FynCategorizationFallbackService.class);
        when(fallback.indexFor(userId)).thenReturn(com.finora.imports.ResolutionIndex.empty());
        AiSortService service = new AiSortService(mock(UserRepository.class), transactions, mock(FynAvailabilityGuard.class),
                mock(FynCostGovernanceService.class), fallback, mock(AiSortRunRepository.class), mock(TermsConsentService.class),
                mock(AiSortMetrics.class));
        PayeeJoinReader reader = mock(PayeeJoinReader.class);
        when(reader.forUser(userId)).thenReturn(PayeeJoins.of(List.of(
                new PayeeJoin(userId, byName.getCounterpartyKey(), byId.getCounterpartyKey(), null))));
        ReflectionTestUtils.invokeMethod(service, "setJoinReader", reader);

        List<AiSortService.SortablePayee> payees = service.sortablePayees(userId, List.of(UUID.randomUUID()));

        assertThat(payees).singleElement().satisfies(p -> {
            assertThat(p.importRows()).containsExactly(byName, byId);
            assertThat(p.counterpartyKey()).isEqualTo(p.importRows().get(0).getCounterpartyKey());
            assertThat(p.amount()).isEqualByComparingTo("1000");
        });
    }
}
