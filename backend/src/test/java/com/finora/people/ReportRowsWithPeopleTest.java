package com.finora.people;

import com.finora.dto.ReportDto;
import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import com.finora.service.ReportableDates;
import com.finora.service.TransactionGraphService;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Part 14: "With people" ties to the figures, so a row the figures leave out is in no line. A card-bill
 * payment is in no figure (see ReportRows.reportable), so even with a People answer on it, it is in no line.
 */
class ReportRowsWithPeopleTest {

    private static final UUID USER = UUID.randomUUID();
    private static final String FRIEND = "vpa:friend.k";
    private static final YearMonth NOV = YearMonth.of(2026, 11);

    private final List<Transaction> rows = new ArrayList<>();

    private Transaction out(int amount, int day) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(USER);
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(LocalDate.of(2026, 11, day));
        t.setCounterpartyKey(FRIEND);
        rows.add(t);
        return t;
    }

    private static LoanEntry lent(Transaction t) {
        return new LoanEntry(USER, FRIEND, t.getId(), LoanEntry.Direction.LENT, t.getAmount());
    }

    @Test
    void aCardBillPaymentIsInNoLineEvenWithAPeopleAnswer() {
        Transaction lentPayment = out(400, 3);
        Transaction cardBill = out(5000, 10);
        PeopleLedger ledger = PeopleLedger.build(rows, List.of(), List.of(),
                List.of(lent(lentPayment), lent(cardBill)), List.of(), Set.of(),
                com.finora.util.UserZone.DEFAULT, com.finora.util.PayeeJoins.NONE);

        TransactionGraphService graph = mock(TransactionGraphService.class);
        when(graph.ccPaymentFromTransactionIds(anyCollection())).thenReturn(Set.of(cardBill.getId()));
        PeopleLedgerService people = mock(PeopleLedgerService.class);
        when(people.forUser(USER)).thenReturn(ledger);
        ReportableDates dates = mock(ReportableDates.class);
        when(dates.latestFor(any())).thenReturn(LocalDate.of(2026, 11, 30));

        ReportRows reportRows = new ReportRows(graph, people, dates);
        ReportDto.WithPeople section = reportRows.forUser(USER)
                .withPeople(rows, NOV, Map.of(), keys -> List.of());

        assertThat(section.notSpending()).hasSize(1);
        ReportDto.PeopleLine line = section.notSpending().get(0);
        assertThat(line.kind()).isEqualTo("LENT");
        assertThat(line.amount()).isEqualByComparingTo("400");
        assertThat(line.items()).extracting(ReportDto.PeopleItem::txnId).containsExactly(lentPayment.getId());
    }
}
