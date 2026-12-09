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

    private ReportRows reportRows(PeopleLedger ledger, List<com.finora.entity.PaymentPerson> chosen) {
        TransactionGraphService graph = mock(TransactionGraphService.class);
        when(graph.ccPaymentFromTransactionIds(anyCollection())).thenReturn(Set.of());
        PeopleLedgerService people = mock(PeopleLedgerService.class);
        when(people.forUser(USER)).thenReturn(ledger);
        ReportableDates dates = mock(ReportableDates.class);
        when(dates.latestFor(any())).thenReturn(LocalDate.of(2026, 11, 30));
        com.finora.repository.PaymentPersonRepository paymentPeople = mock(com.finora.repository.PaymentPersonRepository.class);
        when(paymentPeople.findByUserId(USER)).thenReturn(chosen);
        ReportRows rows = new ReportRows(graph, people, dates);
        rows.setPaymentPeople(paymentPeople);
        return rows;
    }

    /** A payment the bank did not name, which the user said is someone's (Whose payment is this?). */
    private Transaction unclearIn(int amount, int day) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(USER);
        t.setTxnType(Transaction.Type.INCOME);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(LocalDate.of(2026, 11, day));
        t.setDescription("UPI/CR/000111/NA");
        rows.add(t);
        return t;
    }

    @Test
    void aPaymentTheUserSaidIsSomeonesIsNamedByThatPerson() {
        String meera = PersonKeys.TYPED_PREFIX + UUID.randomUUID();
        Transaction credit = unclearIn(600, 8);
        LoanEntry paidBack = new LoanEntry(USER, meera, credit.getId(), LoanEntry.Direction.PAID_BACK, credit.getAmount());
        PeopleLedger ledger = PeopleLedger.build(rows, List.of(), List.of(), List.of(paidBack), List.of(), Set.of(),
                com.finora.util.UserZone.DEFAULT, com.finora.util.PayeeJoins.NONE);

        ReportDto.WithPeople section = reportRows(ledger, List.of(new com.finora.entity.PaymentPerson(USER, credit.getId(), meera)))
                .forUser(USER).withPeople(rows, NOV, Map.of(meera, "Meera Test"), keys -> List.of());

        assertThat(section.cameBack()).singleElement().satisfies(line ->
                assertThat(line.items()).singleElement().satisfies(i -> assertThat(i.label()).isEqualTo("Meera Test")));
    }

    @Test
    void aChosenPersonWithNoNameOfTheirsIsNamedAsTheBankNamesThem() {
        Transaction theirs = out(300, 2);
        theirs.setDescription("UPI/DR/222/Friend K");
        theirs.setMerchant("Friend K");
        Transaction credit = unclearIn(300, 9);
        LoanEntry lent = lent(theirs);
        LoanEntry paidBack = new LoanEntry(USER, FRIEND, credit.getId(), LoanEntry.Direction.PAID_BACK, credit.getAmount());
        PeopleLedger ledger = PeopleLedger.build(rows, List.of(), List.of(), List.of(lent, paidBack), List.of(), Set.of(),
                com.finora.util.UserZone.DEFAULT, com.finora.util.PayeeJoins.NONE);

        ReportDto.WithPeople section = reportRows(ledger, List.of(new com.finora.entity.PaymentPerson(USER, credit.getId(), FRIEND)))
                .forUser(USER).withPeople(rows, NOV, Map.of(), keys -> keys.contains(FRIEND) ? List.of(theirs) : List.of());

        assertThat(section.cameBack()).singleElement().satisfies(line ->
                assertThat(line.items()).singleElement().satisfies(i ->
                        assertThat(i.label()).isEqualTo(PersonNames.bankLabel(theirs))));
        assertThat(PersonNames.bankLabel(theirs)).isNotEqualTo(PersonNames.bankLabel(credit));
    }
}
