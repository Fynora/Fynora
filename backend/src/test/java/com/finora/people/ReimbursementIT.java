package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.BillSplit;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.ReportService;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * People spec Part 12, against the real database: a reimbursable bill is out of spending while it waits,
 * a payout inside a salary takes only its amount off income, "Not reimbursed" puts it back, and the
 * employer is never a person the user is owed by (Sid, 2026-12-05).
 *
 * <p>Last month: Salary 80,000 from Acme on the 28th; a taxi of 2,400 (Travel) on the 4th; and a coffee of
 * 600 (Travel) so the month has other spending.
 */
class ReimbursementIT extends AbstractIntegrationTest {

    @Autowired private BillSplitService splits;
    @Autowired private PeopleService people;
    @Autowired private ReportService reports;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;

    private static final String ACME = "name:acme tech";
    private static final String RAHUL = "vpa:rahul.k";

    private UUID userId;
    private UUID accountId;
    private Category travel;
    private Category salaryCategory;
    private final YearMonth month = YearMonth.now().minusMonths(1);
    private Transaction taxi;
    private Transaction salary;

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("reimburse-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Reimbursement User");
        u.setPhoneVerified(true);
        userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Reimburse Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        travel = category("Travel");
        salaryCategory = category("Salary");
        taxi = txn(Transaction.Type.EXPENSE, 2400, "vpa:cabs.x", CounterpartyType.BUSINESS, travel.getId(), month.atDay(4));
        txn(Transaction.Type.EXPENSE, 600, "vpa:cafe.x", CounterpartyType.BUSINESS, travel.getId(), month.atDay(6));
        salary = txn(Transaction.Type.INCOME, 80000, ACME, CounterpartyType.BUSINESS, salaryCategory.getId(), month.atDay(28));
        txn(Transaction.Type.EXPENSE, 10, RAHUL, CounterpartyType.PERSON, null, month.minusMonths(1).atDay(2));
    }

    private Category category(String name) {
        Category c = new Category();
        c.setUserId(userId);
        c.setName(name);
        return categoryRepository.save(c);
    }

    private Transaction txn(Transaction.Type type, int amount, String key, CounterpartyType kind, UUID categoryId, LocalDate day) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(day);
        t.setDescription("NEFT " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(kind);
        t.setCategoryId(categoryId);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    /** The whole bill, owed by Acme: by parts, the user on none. */
    private static PeopleDtos.SplitRequest wholeBill(String employer) {
        return new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 0,
                List.of(new PeopleDtos.PartRequest(null, employer, null, null, 1)), null, true);
    }

    private PeopleDtos.SplitDto markReimbursable() {
        return splits.save(userId, taxi.getId(), wholeBill(ACME));
    }

    private BigDecimal spent() { return reports.forMonth(userId, month.toString()).expense(); }
    private BigDecimal earned() { return reports.forMonth(userId, month.toString()).income(); }

    @Test
    void aReimbursableBillIsOutOfSpendingWhileItWaits() {
        BigDecimal before = spent();
        PeopleDtos.SplitDto dto = markReimbursable();

        assertThat(dto.reimburse()).isTrue();
        assertThat(dto.parts()).singleElement().satisfies(p -> {
            assertThat(p.personKey()).isEqualTo(ACME);
            assertThat(p.amount()).isEqualByComparingTo("2400");
            assertThat(p.left()).isEqualByComparingTo("2400");
        });
        assertThat(spent()).isEqualByComparingTo(before.subtract(new BigDecimal("2400")));
        assertThat(earned()).isEqualByComparingTo("80000");
    }

    @Test
    void aPayoutInsideTheSalaryTakesOnlyItsAmountOffIncome() {
        BigDecimal before = spent();
        UUID partId = markReimbursable().parts().get(0).partId();

        splits.pay(userId, partId, new PeopleDtos.PartPaymentRequest(salary.getId(), new BigDecimal("2400")));

        assertThat(earned()).isEqualByComparingTo("77600");
        assertThat(reports.forRange(userId, month.atDay(1), month.atEndOfMonth()).income()).isEqualByComparingTo("77600");
        assertThat(spent()).isEqualByComparingTo(before.subtract(new BigDecimal("2400")));
        assertThat(people.suggestions(userId, PeopleSuggestions.ASKED_FOR).waitingReimbursements()).isEmpty();
    }

    @Test
    void aPayoutInsideMoneyNotYetNamedLeavesOnlyTheRestUnnamed() {
        // The office paid 3,000 from a personal UPI id: money Fynora cannot yet call income. 2,400 of it
        // was the taxi; only the other 600 is still money in to name.
        Transaction lump = txn(Transaction.Type.INCOME, 3000, "vpa:acme.owner", CounterpartyType.PERSON, null, month.atDay(20));
        lump.setSource(Transaction.Source.CSV_IMPORT);
        transactionRepository.save(lump);
        assertThat(reports.forMonth(userId, month.toString()).unresolvedInflow()).isEqualByComparingTo("3000");
        UUID partId = markReimbursable().parts().get(0).partId();

        splits.pay(userId, partId, new PeopleDtos.PartPaymentRequest(lump.getId(), null));

        assertThat(reports.forMonth(userId, month.toString()).unresolvedInflow()).isEqualByComparingTo("600");
        assertThat(reports.forRange(userId, month.atDay(1), month.atEndOfMonth()).unresolvedInflow()).isEqualByComparingTo("600");
        assertThat(earned()).isEqualByComparingTo("80000");
    }

    @Test
    void aPayoutFromSomeonesOwnUpiIdOpensNoQuestionAboutTheRest() {
        // The office paid 3,000 from a personal UPI id and 2,400 of it was the taxi. The rest is not a
        // "they owed you, or borrowed?" question: the employer is no one who owes you (Sid, 2026-12-05).
        Transaction lump = txn(Transaction.Type.INCOME, 3000, "vpa:acme.owner", CounterpartyType.PERSON, null, month.atDay(20));
        lump.setSource(Transaction.Source.CSV_IMPORT);
        transactionRepository.save(lump);
        UUID partId = markReimbursable().parts().get(0).partId();

        splits.pay(userId, partId, new PeopleDtos.PartPaymentRequest(lump.getId(), null));

        assertThat(people.suggestions(userId, PeopleSuggestions.ASKED_FOR).items())
                .noneMatch(i -> lump.getId().equals(i.txnId()));
    }

    @Test
    void notReimbursedPutsItBackIntoSpending() {
        BigDecimal before = spent();
        UUID partId = markReimbursable().parts().get(0).partId();

        splits.letGo(userId, partId);

        assertThat(spent()).isEqualByComparingTo(before);
        assertThat(earned()).isEqualByComparingTo("80000");
        assertThat(people.suggestions(userId, PeopleSuggestions.ASKED_FOR).waitingReimbursements()).isEmpty();
    }

    @Test
    void undoPutsEverythingBack() {
        BigDecimal before = spent();
        UUID partId = markReimbursable().parts().get(0).partId();
        splits.pay(userId, partId, new PeopleDtos.PartPaymentRequest(salary.getId(), new BigDecimal("2400")));

        splits.undo(userId, taxi.getId());

        assertThat(spent()).isEqualByComparingTo(before);
        assertThat(earned()).isEqualByComparingTo("80000");
    }

    @Test
    void theEmployerIsNeverSomeoneWhoOwesYou() {
        markReimbursable();

        assertThat(people.people(userId)).noneMatch(p -> p.personKey().equals(ACME));
        PeopleSuggestions.PeopleSuggestionsResult s = people.suggestions(userId, PeopleSuggestions.ASKED_FOR);
        assertThat(s.items()).noneMatch(i -> ACME.equals(i.personKey()));
        assertThat(s.expectedParts()).isEmpty();
        assertThat(s.waitingReimbursements()).singleElement().satisfies(w -> {
            assertThat(w.billId()).isEqualTo(taxi.getId());
            assertThat(w.left()).isEqualByComparingTo("2400");
            assertThat(w.billDate()).isEqualTo(month.atDay(4));
            assertThat(w.billLabel()).isEqualTo("Travel");
            assertThat(w.employerLabel()).isNotBlank();
        });
    }

    @Test
    void aReimbursementHasExactlyOnePart() {
        PeopleDtos.SplitRequest two = new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(null, ACME, null, new BigDecimal("1000"), null),
                        new PeopleDtos.PartRequest(null, RAHUL, null, new BigDecimal("500"), null)), null, true);

        assertThatThrownBy(() -> splits.save(userId, taxi.getId(), two))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getCode()).isEqualTo(ErrorCode.VALIDATION_ERROR));
    }

    @Test
    void aTypedAmountIsReimbursable() {
        PeopleDtos.SplitDto dto = splits.save(userId, taxi.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(null, ACME, null, new BigDecimal("1500"), null)), null, true));

        assertThat(dto.parts().get(0).amount()).isEqualByComparingTo("1500");
        assertThat(dto.yourShare()).isEqualByComparingTo("900");
    }

    @Test
    void anOlderAppCannotAddAFriendToAReimbursement() {
        markReimbursable();
        PeopleDtos.SplitRequest olderApp = new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(null, ACME, null, new BigDecimal("1000"), null),
                        new PeopleDtos.PartRequest(null, RAHUL, null, new BigDecimal("500"), null)));

        assertThatThrownBy(() -> splits.save(userId, taxi.getId(), olderApp))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getCode()).isEqualTo(ErrorCode.VALIDATION_ERROR));
        assertThat(splits.split(userId, taxi.getId()).reimburse()).isTrue();
    }

    @Test
    void anOlderAppEditingTheAmountKeepsItAReimbursement() {
        PeopleDtos.SplitDto dto = markReimbursable();
        PeopleDtos.SplitRequest olderApp = new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(dto.parts().get(0).partId(), null, null, new BigDecimal("2000"), null)));

        assertThat(splits.save(userId, taxi.getId(), olderApp).reimburse()).isTrue();
    }

    @Test
    void aTypedAmountAboveWhatTheBillHasLeftSaysWhatIsLeft() {
        UUID partId = markReimbursable().parts().get(0).partId();

        // The salary has far more than 3,000 free: what is short is the bill, so the words are about it.
        assertThatThrownBy(() -> splits.pay(userId, partId, new PeopleDtos.PartPaymentRequest(salary.getId(), new BigDecimal("3000"))))
                .isInstanceOfSatisfying(ApiException.class, e -> {
                    assertThat(e.getCode()).isEqualTo(ErrorCode.PEOPLE_MORE_THAN_LEFT);
                    assertThat(e.getMessage()).isEqualTo("Only ₹2,400 is left of this part.");
                });
    }

    @Test
    void theKindCannotChangeOncePaid() {
        UUID partId = markReimbursable().parts().get(0).partId();
        splits.pay(userId, partId, new PeopleDtos.PartPaymentRequest(salary.getId(), new BigDecimal("1000")));
        PeopleDtos.SplitRequest friends = new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(null, RAHUL, null, new BigDecimal("1200"), null)), null, false);

        assertThatThrownBy(() -> splits.save(userId, taxi.getId(), friends))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getCode()).isEqualTo(ErrorCode.PEOPLE_SPLIT_KIND_PAID));
    }

    @Test
    void anUnpaidReimbursementCanBecomeAFriendsSplit() {
        markReimbursable();
        PeopleDtos.SplitRequest friends = new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(null, RAHUL, null, new BigDecimal("1200"), null)), null, false);

        PeopleDtos.SplitDto dto = splits.save(userId, taxi.getId(), friends);

        assertThat(dto.reimburse()).isFalse();
        assertThat(dto.parts()).singleElement().satisfies(p -> assertThat(p.personKey()).isEqualTo(RAHUL));
    }

    @Test
    void anEmployerTypedInIsNotOfferedAsSomeoneToSplitWith() {
        splits.save(userId, taxi.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 0,
                List.of(new PeopleDtos.PartRequest(null, null, "Qzx Office", null, 1)), null, true));

        assertThat(people.splitCandidates(userId, null)).noneMatch(c -> c.label().equals("Qzx Office"));
        assertThat(people.people(userId)).isEmpty();
    }

    @Test
    void payersListTheSalarySenderFirst() {
        txn(Transaction.Type.INCOME, 500, RAHUL, CounterpartyType.PERSON, null, month.atDay(10));
        txn(Transaction.Type.INCOME, 700, RAHUL, CounterpartyType.PERSON, null, month.atDay(11));

        List<PeopleDtos.PayerDto> payers = people.payers(userId);

        assertThat(payers).isNotEmpty();
        assertThat(payers.get(0).personKey()).isEqualTo(ACME);
        assertThat(payers.get(0).latest()).isEqualTo(month.atDay(28));
        assertThat(payers).extracting(PeopleDtos.PayerDto::personKey).contains(RAHUL);
    }

    @Test
    void aPayoutMonthsLaterIsOffered() {
        Transaction late = txn(Transaction.Type.INCOME, 2400, "name:acme payouts", CounterpartyType.BUSINESS, null,
                month.atDay(4).plusDays(150));
        Transaction tooLate = txn(Transaction.Type.INCOME, 2400, "name:acme payouts", CounterpartyType.BUSINESS, null,
                month.atDay(4).plusDays(181));
        UUID partId = markReimbursable().parts().get(0).partId();

        Set<UUID> offered = new java.util.HashSet<>();
        splits.credits(userId, partId).forEach(c -> offered.add(c.creditId()));

        assertThat(offered).contains(late.getId(), salary.getId()).doesNotContain(tooLate.getId());
    }

    @Test
    void theEmployersOwnMoneyNearTheBillIsSuggested() {
        Transaction payout = txn(Transaction.Type.INCOME, 2400, ACME, CounterpartyType.BUSINESS, null, month.atDay(9));
        UUID partId = markReimbursable().parts().get(0).partId();

        assertThat(splits.credits(userId, partId).get(0)).satisfies(c -> {
            assertThat(c.creditId()).isEqualTo(payout.getId());
            assertThat(c.suggested()).isTrue();
        });
    }
}
