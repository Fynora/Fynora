package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.BillSplit;
import com.finora.entity.Category;
import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** People Part 13: due dates on Lent and Borrowed loans and on split parts. */
class LoanDueDateIT extends AbstractIntegrationTest {

    @Autowired private PeopleService people;
    @Autowired private BillSplitService splits;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;

    private static final String KABIR = "vpa:kabir.test";
    private static final String MEERA = "vpa:meera.test";
    private final LocalDate today = LocalDate.now(com.finora.util.UserZone.DEFAULT);

    private UUID userId;
    private UUID accountId;
    private Category food;

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("due-date-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Due Date User");
        userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Due Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        food = new Category();
        food.setUserId(userId);
        food.setName("Food and Dining");
        food = categoryRepository.save(food);
        txn(Transaction.Type.EXPENSE, 10, KABIR, 40);
        txn(Transaction.Type.EXPENSE, 10, MEERA, 40);
    }

    private Transaction txn(Transaction.Type type, int amount, String key, int daysAgo) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(today.minusDays(daysAgo));
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private PeopleDtos.EntryDto lent(int amount, int daysAgo) {
        Transaction t = txn(Transaction.Type.EXPENSE, amount, KABIR, daysAgo);
        return people.addEntry(userId, new PeopleDtos.EntryRequest(t.getId(), LoanEntry.Direction.LENT));
    }

    private PeopleDtos.SplitDto splitDinner(LocalDate due, Boolean setDue) {
        Transaction bill = txn(Transaction.Type.EXPENSE, 1200, "vpa:cafe.x", 3);
        bill.setCounterpartyType(CounterpartyType.BUSINESS);
        bill.setCategoryId(food.getId());
        transactionRepository.save(bill);
        return splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                List.of(person(KABIR), person(MEERA)), null, null, due, setDue));
    }

    private static PeopleDtos.PartRequest person(String key) { return new PeopleDtos.PartRequest(null, key, null, null, null); }
    private static ErrorCode codeOf(Throwable t) { return ((ApiException) t).getCode(); }

    private PeopleDtos.TimelineItem row(String key, UUID txnId) {
        return people.person(userId, key).timeline().stream()
                .filter(i -> txnId.equals(i.txnId()) && ("LENT".equals(i.kind()) || "BORROWED".equals(i.kind())))
                .findFirst().orElseThrow();
    }

    @Test
    void aDueDateIsSetShownAndCleared() {
        PeopleDtos.EntryDto e = lent(1000, 5);
        LocalDate due = today.plusDays(7);

        PeopleDtos.EntryDto saved = people.setEntryDueDate(userId, e.id(), due);
        assertThat(saved.dueDate()).isEqualTo(due);
        PeopleDtos.TimelineItem r = row(KABIR, e.txnId());
        assertThat(r.open()).isTrue();
        assertThat(r.dueDate()).isEqualTo(due);
        assertThat(r.entryId()).isEqualTo(e.id());
        assertThat(people.person(userId, KABIR).openItems().get(0).dueDate()).isEqualTo(due);
        assertThat(people.paymentPeople(userId, e.txnId()).answer().dueDate()).isEqualTo(due);

        people.setEntryDueDate(userId, e.id(), null);
        assertThat(row(KABIR, e.txnId()).dueDate()).isNull();
    }

    @Test
    void aPaidBackLoanIsNoLongerOpenAndShowsNoDueDate() {
        PeopleDtos.EntryDto e = lent(1000, 5);
        people.setEntryDueDate(userId, e.id(), today.plusDays(7));
        Transaction back = txn(Transaction.Type.INCOME, 1000, KABIR, 1);
        people.addEntry(userId, new PeopleDtos.EntryRequest(back.getId(), LoanEntry.Direction.PAID_BACK));

        PeopleDtos.TimelineItem r = row(KABIR, e.txnId());
        assertThat(r.open()).isFalse();
        assertThat(r.dueDate()).isNull();
        // The payment's details say the same: the loan is closed.
        assertThat(people.paymentPeople(userId, e.txnId()).answerOpen()).isFalse();
    }

    @Test
    void thePaymentsDetailsSayWhetherItsLoanIsStillOpen() {
        PeopleDtos.EntryDto e = lent(1000, 5);
        assertThat(people.paymentPeople(userId, e.txnId()).answerOpen()).isTrue();
        Transaction plain = txn(Transaction.Type.EXPENSE, 50, KABIR, 2);
        assertThat(people.paymentPeople(userId, plain.getId()).answerOpen()).isNull();
    }

    @Test
    void aDueDateBeforeTheLoanOrTooFarAheadIsRefused() {
        PeopleDtos.EntryDto e = lent(1000, 5);
        assertThatThrownBy(() -> people.setEntryDueDate(userId, e.id(), today.minusDays(6)))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_DUE_BEFORE_LOAN));
        assertThatThrownBy(() -> people.setEntryDueDate(userId, e.id(), today.plusYears(10).plusDays(1)))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_DUE_TOO_FAR));
        // The loan's own day and ten years ahead are both fine.
        assertThat(people.setEntryDueDate(userId, e.id(), today.minusDays(5)).dueDate()).isEqualTo(today.minusDays(5));
        assertThat(people.setEntryDueDate(userId, e.id(), today.plusYears(10)).dueDate()).isEqualTo(today.plusYears(10));
    }

    @Test
    void onlyLentAndBorrowedTakeADueDate() {
        lent(1000, 5);
        Transaction back = txn(Transaction.Type.INCOME, 400, KABIR, 1);
        PeopleDtos.EntryDto paidBack = people.addEntry(userId, new PeopleDtos.EntryRequest(back.getId(), LoanEntry.Direction.PAID_BACK));
        assertThatThrownBy(() -> people.setEntryDueDate(userId, paidBack.id(), today.plusDays(3)))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_DUE_NOT_A_LOAN));

        Transaction in = txn(Transaction.Type.INCOME, 3000, MEERA, 2);
        PeopleDtos.EntryDto borrowed = people.addEntry(userId, new PeopleDtos.EntryRequest(in.getId(), LoanEntry.Direction.BORROWED));
        assertThat(people.setEntryDueDate(userId, borrowed.id(), today.plusDays(20)).dueDate()).isEqualTo(today.plusDays(20));
    }

    @Test
    void anotherUsersEntryOrPartIsNotFound() {
        PeopleDtos.EntryDto e = lent(1000, 5);
        UUID partId = splitDinner(null, null).parts().get(0).partId();
        UUID stranger = UUID.randomUUID();
        assertThatThrownBy(() -> people.setEntryDueDate(stranger, e.id(), today))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.TXN_NOT_FOUND));
        assertThatThrownBy(() -> splits.setPartDueDate(stranger, partId, today))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.TXN_NOT_FOUND));
    }

    @Test
    void oneDueDateForEveryPartThenEachChangedOnItsOwn() {
        LocalDate due = today.plusDays(10);
        PeopleDtos.SplitDto s = splitDinner(due, true);
        assertThat(s.parts()).allSatisfy(p -> assertThat(p.dueDate()).isEqualTo(due));

        UUID kabirPart = s.parts().stream().filter(p -> p.personKey().equals(KABIR)).findFirst().orElseThrow().partId();
        PeopleDtos.SplitDto after = splits.setPartDueDate(userId, kabirPart, today.plusDays(2));
        assertThat(after.parts()).filteredOn(p -> p.partId().equals(kabirPart))
                .allSatisfy(p -> assertThat(p.dueDate()).isEqualTo(today.plusDays(2)));
        assertThat(after.parts()).filteredOn(p -> !p.partId().equals(kabirPart))
                .allSatisfy(p -> assertThat(p.dueDate()).isEqualTo(due));

        PeopleDtos.TimelineItem r = row(KABIR, s.billId());
        assertThat(r.partId()).isEqualTo(kabirPart);
        assertThat(r.open()).isTrue();
        assertThat(r.dueDate()).isEqualTo(today.plusDays(2));
    }

    @Test
    void olderAppSplitSaveKeepsPartDates() {
        PeopleDtos.SplitDto s = splitDinner(today.plusDays(10), true);
        // An older app re-saves the split with no due date fields: each part keeps its own.
        PeopleDtos.SplitDto again = splits.save(userId, s.billId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                s.parts().stream().map(p -> new PeopleDtos.PartRequest(p.partId(), null, null, null, null)).toList()));
        assertThat(again.parts()).allSatisfy(p -> assertThat(p.dueDate()).isEqualTo(today.plusDays(10)));
        // A newer app clearing it clears every part.
        PeopleDtos.SplitDto cleared = splits.save(userId, s.billId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                s.parts().stream().map(p -> new PeopleDtos.PartRequest(p.partId(), null, null, null, null)).toList(),
                null, null, null, true));
        assertThat(cleared.parts()).allSatisfy(p -> assertThat(p.dueDate()).isNull());
    }

    @Test
    void aSplitDueDateBeforeTheBillIsRefused() {
        // A split's parts are dated by the bill, and the message says so: "the loan" read wrongly on the Split screen.
        assertThatThrownBy(() -> splitDinner(today.minusDays(4), true))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_DUE_BEFORE_LOAN))
                .hasMessage("A due date can't be before the bill.");
        PeopleDtos.SplitDto s = splitDinner(today.plusDays(4), true);
        assertThatThrownBy(() -> splits.setPartDueDate(userId, s.parts().get(0).partId(), today.minusDays(4)))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_DUE_BEFORE_LOAN))
                .hasMessage("A due date can't be before the bill.");
    }

    @Test
    void aReimbursablePartTakesNoDueDate() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 900, "vpa:taxi.x", 3);
        bill.setCounterpartyType(CounterpartyType.BUSINESS);
        bill.setCategoryId(food.getId());
        transactionRepository.save(bill);
        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 0,
                List.of(new PeopleDtos.PartRequest(null, null, "Acme Office", null, 1)), null, true, today.plusDays(9), true));
        assertThat(s.parts().get(0).dueDate()).isNull();
        assertThatThrownBy(() -> splits.setPartDueDate(userId, s.parts().get(0).partId(), today.plusDays(9)))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_DUE_NOT_A_LOAN));
    }
}
