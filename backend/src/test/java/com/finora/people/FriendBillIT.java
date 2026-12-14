package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.BillSplit;
import com.finora.entity.Category;
import com.finora.entity.EventOtherBill;
import com.finora.entity.EventOtherBillPart;
import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.EventOtherBillPartRepository;
import com.finora.repository.EventOtherBillRepository;
import com.finora.repository.LoanEntryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Adding, changing and removing a bill a friend paid (people spec Part 16, PR 3). */
class FriendBillIT extends AbstractIntegrationTest {

    @Autowired private FriendBillService friendBills;
    @Autowired private EventService events;
    @Autowired private PeopleLedgerService ledgers;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private LoanEntryRepository loanEntries;
    @Autowired private EventOtherBillRepository otherBills;
    @Autowired private EventOtherBillPartRepository otherParts;

    private static final String PRIYA = "vpa:priya.sample";
    private static final String RAHUL = "vpa:rahul.sample";
    private UUID userId;
    private UUID accountId;
    private UUID dining;
    private UUID tripId;
    private final LocalDate day = LocalDate.now().minusDays(5);

    @BeforeEach
    void setUp() {
        userId = newUser();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Sample Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        Category c = new Category();
        c.setUserId(userId);
        c.setName("Sample Dining");
        dining = categoryRepository.save(c).getId();
        // Priya and Rahul are the user's people: each has a payment.
        debit(10, LocalDate.now().minusDays(30), PRIYA);
        debit(10, LocalDate.now().minusDays(30), RAHUL);
        tripId = events.create(userId, new PeopleDtos.EventRequest("Sample trip", null, null, null)).id();
    }

    private UUID newUser() {
        User u = new User();
        u.setEmail("friend-bill-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Friend Bill User");
        return userRepository.save(u).getId();
    }

    private Transaction debit(int amount, LocalDate date, String key) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(date);
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private static ErrorCode codeOf(Throwable t) { return ((ApiException) t).getCode(); }

    private static PeopleDtos.PartRequest person(String key) {
        return new PeopleDtos.PartRequest(null, key, null, null, null);
    }

    /** An EQUAL bill Priya paid, shared by her, the user and Rahul. */
    private PeopleDtos.OtherBillRequest dinner(String total) {
        return new PeopleDtos.OtherBillRequest(PRIYA, null, day, new BigDecimal(total), "Sample dinner", dining,
                BillSplit.Mode.EQUAL, null, true, null, null, List.of(person(RAHUL)));
    }

    private UUID onlyBill() {
        return otherBills.findByEventId(tripId).getFirst().getId();
    }

    private BigDecimal userPart(UUID otherBillId) {
        return otherParts.findByOtherBillIdOrderByPositionAsc(otherBillId).stream().filter(EventOtherBillPart::isUsers)
                .map(EventOtherBillPart::getAmount).findFirst().orElseThrow();
    }

    private BigDecimal owedToUser(String key) {
        return ledgers.forUser(userId).balances().get(key).owedToUser();
    }

    @Test
    void addsAndOwes() {
        friendBills.add(userId, tripId, dinner("1000.00"));

        UUID id = onlyBill();
        List<EventOtherBillPart> parts = otherParts.findByOtherBillIdOrderByPositionAsc(id);
        assertThat(parts).extracting(EventOtherBillPart::getPersonKey).containsExactly(null, RAHUL);
        assertThat(parts).extracting(EventOtherBillPart::getAmount)
                .usingElementComparator(BigDecimal::compareTo).containsExactly(new BigDecimal("333.33"), new BigDecimal("333.33"));
        EventOtherBill bill = otherBills.findById(id).orElseThrow();
        assertThat(bill.getPayerKey()).isEqualTo(PRIYA);
        assertThat(bill.getCategoryId()).isEqualTo(dining);
        // Priya keeps the leftover paisa (333.34); the user owes her their part.
        assertThat(owedToUser(PRIYA)).isEqualByComparingTo("-333.33");
    }

    /** The payer can take no part of it (Priya paid but didn't eat), as the Split screen lets the user. */
    @Test
    void payerWithNoParts() {
        PeopleDtos.OtherBillRequest req = new PeopleDtos.OtherBillRequest(PRIYA, null, day, new BigDecimal("1000.00"),
                "Sample dinner", dining, BillSplit.Mode.PARTS, 0, true, 1, null,
                List.of(new PeopleDtos.PartRequest(null, RAHUL, null, null, 1)));

        friendBills.add(userId, tripId, req);

        UUID id = onlyBill();
        assertThat(otherBills.findById(id).orElseThrow().getPayerParts()).isZero();
        assertThat(otherParts.findByOtherBillIdOrderByPositionAsc(id)).extracting(EventOtherBillPart::getAmount)
                .usingElementComparator(BigDecimal::compareTo).containsExactly(new BigDecimal("500.00"), new BigDecimal("500.00"));
        assertThat(owedToUser(PRIYA)).isEqualByComparingTo("-500.00");
    }

    @Test
    void amountsMustFit() {
        PeopleDtos.OtherBillRequest tooMuch = new PeopleDtos.OtherBillRequest(PRIYA, null, day, new BigDecimal("1000.00"),
                "Sample dinner", dining, BillSplit.Mode.AMOUNT, null, true, null, new BigDecimal("600.00"),
                List.of(new PeopleDtos.PartRequest(null, RAHUL, null, new BigDecimal("500.00"), null)));

        assertThatThrownBy(() -> friendBills.add(userId, tripId, tooMuch))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_SPLIT_TOO_MUCH));
        assertThat(otherBills.findByEventId(tripId)).isEmpty();
    }

    @Test
    void payerNotAPart() {
        PeopleDtos.OtherBillRequest req = new PeopleDtos.OtherBillRequest(PRIYA, null, day, new BigDecimal("1000.00"),
                "Sample dinner", dining, BillSplit.Mode.EQUAL, null, true, null, null, List.of(person(PRIYA)));

        assertThatThrownBy(() -> friendBills.add(userId, tripId, req))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.VALIDATION_ERROR));
    }

    @Test
    void someoneNewPayer() {
        PeopleDtos.OtherBillRequest req = new PeopleDtos.OtherBillRequest(null, "Sample Kiran", day, new BigDecimal("900.00"),
                "Sample cab", null, BillSplit.Mode.EQUAL, null, true, null, null, List.of());

        friendBills.add(userId, tripId, req);

        String kiran = otherBills.findByEventId(tripId).getFirst().getPayerKey();
        assertThat(PersonKeys.isTyped(kiran)).isTrue();
        assertThat(owedToUser(kiran)).isEqualByComparingTo("-450.00");
    }

    @Test
    void editFreeUntilPaid() {
        friendBills.add(userId, tripId, dinner("1000.00"));
        UUID id = onlyBill();

        friendBills.edit(userId, tripId, id, dinner("1500.00"));

        assertThat(otherBills.findByEventId(tripId)).hasSize(1);
        assertThat(userPart(id)).isEqualByComparingTo("500.00");
        assertThat(owedToUser(PRIYA)).isEqualByComparingTo("-500.00");
    }

    @Test
    void editRefusedAfterRepaid() {
        friendBills.add(userId, tripId, dinner("1000.00"));
        UUID id = onlyBill();
        Transaction back = debit(100, LocalDate.now().minusDays(1), PRIYA);
        loanEntries.save(new LoanEntry(userId, PRIYA, back.getId(), LoanEntry.Direction.REPAID, back.getAmount()));

        assertThatThrownBy(() -> friendBills.edit(userId, tripId, id, dinner("1500.00")))
                .satisfies(t -> {
                    assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_FRIEND_BILL_PAID);
                    assertThat(t.getMessage()).contains("₹100");
                });
        assertThat(userPart(id)).isEqualByComparingTo("333.33");
    }

    @Test
    void editAllowedAfterOnlyCancelOut() {
        // Priya owes the user 200 from an earlier lent payment: the dinner part cancels against it, no money moves.
        Transaction lent = debit(200, LocalDate.now().minusDays(20), PRIYA);
        loanEntries.save(new LoanEntry(userId, PRIYA, lent.getId(), LoanEntry.Direction.LENT, lent.getAmount()));
        friendBills.add(userId, tripId, dinner("1000.00"));
        UUID id = onlyBill();

        friendBills.edit(userId, tripId, id, dinner("1500.00"));

        assertThat(userPart(id)).isEqualByComparingTo("500.00");
        assertThat(owedToUser(PRIYA)).isEqualByComparingTo("-300.00");
    }

    @Test
    void deleteRefusedAfterCash() {
        friendBills.add(userId, tripId, dinner("1000.00"));
        UUID id = onlyBill();
        LoanEntry cash = new LoanEntry(userId, PRIYA, null, LoanEntry.Direction.CASH_SETTLED, new BigDecimal("50.00"));
        cash.setCashFromUser(true);
        ReflectionTestUtils.setField(cash, "createdAt", java.time.Instant.now());
        loanEntries.save(cash);

        assertThatThrownBy(() -> friendBills.delete(userId, tripId, id))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_FRIEND_BILL_PAID));
        assertThat(otherBills.findById(id)).isPresent();
    }

    @Test
    void deleteIsUndo() {
        friendBills.add(userId, tripId, dinner("1000.00"));
        UUID id = onlyBill();

        friendBills.delete(userId, tripId, id);

        assertThat(otherBills.findById(id)).isEmpty();
        assertThat(otherParts.findByOtherBillIdOrderByPositionAsc(id)).isEmpty();
        assertThat(ledgers.forUser(userId).balances()).doesNotContainKey(PRIYA);
    }

    @Test
    void eventDeleteRefusedWithFriendBills() {
        friendBills.add(userId, tripId, dinner("1000.00"));

        assertThatThrownBy(() -> events.delete(userId, tripId))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_EVENT_HAS_FRIEND_BILLS));
        assertThat(otherBills.findByEventId(tripId)).hasSize(1);
    }

    @Test
    void archiveAllowedWithFriendBills() {
        friendBills.add(userId, tripId, dinner("1000.00"));

        PeopleDtos.EventDto archived = events.edit(userId, tripId,
                new PeopleDtos.EventRequest("Sample trip", null, null, com.finora.entity.Event.Status.ARCHIVED));

        assertThat(archived.status()).isEqualTo(com.finora.entity.Event.Status.ARCHIVED);
        assertThat(owedToUser(PRIYA)).isEqualByComparingTo("-333.33");
    }

    @Test
    void otherUsersBillIs404() {
        friendBills.add(userId, tripId, dinner("1000.00"));
        UUID id = onlyBill();
        UUID other = newUser();
        UUID theirTrip = events.create(other, new PeopleDtos.EventRequest("Their trip", null, null, null)).id();

        for (Runnable call : List.<Runnable>of(
                () -> friendBills.edit(other, tripId, id, dinner("1500.00")),
                () -> friendBills.edit(other, theirTrip, id, dinner("1500.00")),
                () -> friendBills.delete(other, theirTrip, id),
                () -> friendBills.add(other, tripId, dinner("1000.00")))) {
            assertThatThrownBy(call::run).satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.TXN_NOT_FOUND));
        }
        assertThat(userPart(id)).isEqualByComparingTo("333.33");
    }

    @Test
    void zeroOrNegativeTotalRefused() {
        for (String total : List.of("0", "-10.00")) {
            assertThatThrownBy(() -> friendBills.add(userId, tripId, dinner(total)))
                    .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.VALIDATION_ERROR));
        }
        assertThat(otherBills.findByEventId(tripId)).isEmpty();
    }

    @Test
    void someoneElsesCategoryRefused() {
        UUID other = newUser();
        Category theirs = new Category();
        theirs.setUserId(other);
        theirs.setName("Their Dining");
        UUID theirCategory = categoryRepository.save(theirs).getId();
        PeopleDtos.OtherBillRequest req = new PeopleDtos.OtherBillRequest(PRIYA, null, day, new BigDecimal("1000.00"),
                "Sample dinner", theirCategory, BillSplit.Mode.EQUAL, null, true, null, null, List.of(person(RAHUL)));

        assertThatThrownBy(() -> friendBills.add(userId, tripId, req))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.VALIDATION_ERROR));
    }
}
