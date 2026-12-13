package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.BillSplit;
import com.finora.entity.Event;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Events and tagging payments into them (people spec Part 16, PR 1). */
class EventIT extends AbstractIntegrationTest {

    @Autowired private EventService events;
    @Autowired private BillSplitService splits;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;

    private UUID userId;
    private UUID accountId;
    private final YearMonth month = YearMonth.now();

    private static final String RAHUL = "vpa:rahul.k";

    @BeforeEach
    void setUp() {
        userId = newUser();
        accountId = accountOf(userId);
        txn(userId, accountId, Transaction.Type.EXPENSE, 10, RAHUL, CounterpartyType.PERSON);
    }

    private UUID newUser() {
        User u = new User();
        u.setEmail("event-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Event User");
        return userRepository.save(u).getId();
    }

    private UUID accountOf(UUID user) {
        Account a = new Account();
        a.setUserId(user);
        a.setName("Trip Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        return accountRepository.save(a).getId();
    }

    private Transaction txn(UUID user, UUID account, Transaction.Type type, int amount, String key, CounterpartyType who) {
        Transaction t = new Transaction();
        t.setUserId(user);
        t.setAccountId(account);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(month.atDay(2));
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(who);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private UUID bill(int amount) {
        return txn(userId, accountId, Transaction.Type.EXPENSE, amount, "vpa:beach.shack", CounterpartyType.BUSINESS).getId();
    }

    private PeopleDtos.EventDto goa() {
        return events.create(userId, new PeopleDtos.EventRequest("Goa trip", month.atDay(18), month.atDay(22), null));
    }

    private static ErrorCode codeOf(Throwable t) { return ((ApiException) t).getCode(); }

    private PeopleDtos.EventBillsRequest bills(boolean move, UUID... ids) {
        return new PeopleDtos.EventBillsRequest(List.of(ids), move);
    }

    private PeopleDtos.EventListItemDto listed(UUID eventId) {
        return events.list(userId).stream().filter(e -> e.id().equals(eventId)).findFirst().orElseThrow();
    }

    @Test
    void createsAndListsAnEvent() {
        PeopleDtos.EventDto e = goa();

        assertThat(e.name()).isEqualTo("Goa trip");
        assertThat(e.status()).isEqualTo(Event.Status.ACTIVE);
        PeopleDtos.EventListItemDto row = listed(e.id());
        assertThat(row.startDate()).isEqualTo(month.atDay(18));
        assertThat(row.endDate()).isEqualTo(month.atDay(22));
        assertThat(row.billCount()).isZero();
        assertThat(row.total()).isEqualByComparingTo("0");
    }

    @Test
    void refusesABadName() {
        assertThatThrownBy(() -> events.create(userId, new PeopleDtos.EventRequest("   ", null, null, null)))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.VALIDATION_ERROR));
        assertThatThrownBy(() -> events.create(userId, new PeopleDtos.EventRequest("x".repeat(61), null, null, null)))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.VALIDATION_ERROR));
        assertThat(events.create(userId, new PeopleDtos.EventRequest("  Goa  ", null, null, null)).name()).isEqualTo("Goa");
    }

    /** A name that prints as nothing, or breaks a line, is refused as a person's name is. */
    @Test
    void refusesAnInvisibleOrBrokenName() {
        for (String bad : List.of("​", "ㅤ", "Goa\ntrip", "Goa‮trip")) {
            assertThatThrownBy(() -> events.create(userId, new PeopleDtos.EventRequest(bad, null, null, null)))
                    .as(bad).satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.VALIDATION_ERROR));
        }
        assertThat(events.create(userId, new PeopleDtos.EventRequest(" Goa 🏖 ", null, null, null)).name())
                .isEqualTo("Goa 🏖");
    }

    @Test
    void refusesEndBeforeStart() {
        assertThatThrownBy(() -> events.create(userId,
                new PeopleDtos.EventRequest("Goa", month.atDay(9), month.atDay(8), null)))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.VALIDATION_ERROR));
    }

    @Test
    void tagsAndUntagsBills() {
        PeopleDtos.EventDto e = goa();
        UUID hotel = bill(6000);
        UUID dinner = bill(1500);

        events.addBills(userId, e.id(), bills(false, hotel, dinner));
        assertThat(listed(e.id()).billCount()).isEqualTo(2);
        assertThat(events.eventOfBill(userId, hotel).id()).isEqualTo(e.id());

        events.removeBill(userId, e.id(), hotel);
        assertThat(listed(e.id()).billCount()).isEqualTo(1);
        assertThat(events.eventOfBill(userId, hotel)).isNull();
        assertThat(events.eventOfBill(userId, dinner).name()).isEqualTo("Goa trip");
    }

    @Test
    void taggingTheSameBillAgainChangesNothing() {
        PeopleDtos.EventDto e = goa();
        UUID hotel = bill(6000);
        events.addBills(userId, e.id(), bills(false, hotel));
        events.addBills(userId, e.id(), bills(false, hotel));
        assertThat(listed(e.id()).billCount()).isEqualTo(1);
    }

    @Test
    void refusesMoneyInAndTransfers() {
        PeopleDtos.EventDto e = goa();
        UUID moneyIn = txn(userId, accountId, Transaction.Type.INCOME, 700, RAHUL, CounterpartyType.PERSON).getId();
        Transaction transfer = txn(userId, accountId, Transaction.Type.EXPENSE, 900, "vpa:own.savings", CounterpartyType.PERSON);
        transfer.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        transactionRepository.save(transfer);

        assertThatThrownBy(() -> events.addBills(userId, e.id(), bills(false, moneyIn)))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_EVENT_NOT_A_BILL));
        assertThatThrownBy(() -> events.addBills(userId, e.id(), bills(false, transfer.getId())))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_EVENT_NOT_A_BILL));
        assertThat(listed(e.id()).billCount()).isZero();
    }

    @Test
    void aBillInAnotherEventNeedsMove() {
        PeopleDtos.EventDto a = goa();
        PeopleDtos.EventDto b = events.create(userId, new PeopleDtos.EventRequest("Office offsite", null, null, null));
        UUID hotel = bill(6000);
        UUID free = bill(800);
        events.addBills(userId, a.id(), bills(false, hotel));

        assertThatThrownBy(() -> events.addBills(userId, b.id(), bills(false, free, hotel)))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_EVENT_BILL_TAKEN))
                // Which payment, and where: so the screen can say so and the user can leave it out.
                .satisfies(t -> assertThat(((ApiException) t).getDetails().get("taken"))
                        .isEqualTo(java.util.List.of(java.util.Map.of("billId", hotel.toString(), "eventId", a.id().toString(),
                                "eventName", a.name()))));
        assertThat(listed(b.id()).billCount()).isZero();
        assertThat(events.eventOfBill(userId, hotel).id()).isEqualTo(a.id());

        events.addBills(userId, b.id(), bills(true, free, hotel));
        assertThat(listed(b.id()).billCount()).isEqualTo(2);
        assertThat(listed(a.id()).billCount()).isZero();
        assertThat(events.eventOfBill(userId, hotel).id()).isEqualTo(b.id());
    }

    /** Review focus 1: two requests tag one bill into two events at once. */
    @Test
    void sameBillTwoEventsAtOnce() throws Exception {
        UUID a = goa().id();
        UUID b = events.create(userId, new PeopleDtos.EventRequest("Office offsite", null, null, null)).id();
        UUID hotel = bill(6000);
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        List<Future<Object>> results = new ArrayList<>();
        for (UUID target : List.of(a, b)) {
            Callable<Object> call = () -> {
                go.await();
                try {
                    events.addBills(userId, target, bills(false, hotel));
                    return "ok";
                } catch (ApiException e) {
                    return e.getCode();
                }
            };
            results.add(pool.submit(call));
        }
        go.countDown();
        List<Object> outcomes = new ArrayList<>();
        for (Future<Object> f : results) outcomes.add(f.get());
        pool.shutdown();

        assertThat(outcomes).containsExactlyInAnyOrder("ok", ErrorCode.PEOPLE_EVENT_BILL_TAKEN);
        assertThat(listed(a).billCount() + listed(b).billCount()).isEqualTo(1);
    }

    /** Review focus 2: another user's ids read as not found. */
    @Test
    void otherUsersIdsAreNotFound() {
        UUID other = newUser();
        UUID otherAccount = accountOf(other);
        UUID theirBill = txn(other, otherAccount, Transaction.Type.EXPENSE, 500, "vpa:beach.shack", CounterpartyType.BUSINESS).getId();
        UUID theirEvent = events.create(other, new PeopleDtos.EventRequest("Their trip", null, null, null)).id();
        UUID mine = goa().id();

        List<Runnable> calls = List.of(
                () -> events.summary(userId, theirEvent),
                () -> events.edit(userId, theirEvent, new PeopleDtos.EventRequest("Mine now", null, null, null)),
                () -> events.delete(userId, theirEvent),
                () -> events.addBills(userId, theirEvent, bills(false, bill(100))),
                () -> events.addBills(userId, mine, bills(false, theirBill)),
                () -> events.removeBill(userId, mine, theirBill),
                () -> events.eventOfBill(userId, theirBill));
        for (Runnable call : calls) {
            assertThatThrownBy(call::run).satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.TXN_NOT_FOUND));
        }
        assertThat(events.list(other)).singleElement().satisfies(e -> assertThat(e.name()).isEqualTo("Their trip"));
    }

    @Test
    void datesDoNotLimitBills() {
        PeopleDtos.EventDto e = goa();
        UUID flights = bill(9000); // dated the 2nd, the trip is the 18th to the 22nd
        events.addBills(userId, e.id(), bills(false, flights));
        assertThat(listed(e.id()).billCount()).isEqualTo(1);
    }

    @Test
    void deleteKeepsThePayments() {
        PeopleDtos.EventDto e = goa();
        UUID hotel = bill(6000);
        splits.save(userId, hotel, new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                List.of(new PeopleDtos.PartRequest(null, RAHUL, null, null, null))));
        events.addBills(userId, e.id(), bills(false, hotel));

        events.delete(userId, e.id());

        assertThat(transactionRepository.findById(hotel)).isPresent();
        assertThat(splits.split(userId, hotel).parts()).hasSize(1);
        assertThat(events.eventOfBill(userId, hotel)).isNull();
        assertThat(events.list(userId)).isEmpty();
    }

    @Test
    void statusChanges() {
        PeopleDtos.EventDto goa = goa();
        PeopleDtos.EventDto later = events.create(userId, new PeopleDtos.EventRequest("Diwali party", null, null, null));

        assertThat(events.edit(userId, goa.id(), new PeopleDtos.EventRequest("Goa trip", month.atDay(18), month.atDay(22),
                Event.Status.FINISHED)).status()).isEqualTo(Event.Status.FINISHED);
        events.edit(userId, goa.id(), new PeopleDtos.EventRequest("Goa trip", month.atDay(18), month.atDay(22), Event.Status.ARCHIVED));

        assertThat(events.list(userId)).extracting(PeopleDtos.EventListItemDto::id).containsExactly(later.id(), goa.id());
        // No status on an edit keeps the one it has.
        assertThat(events.edit(userId, goa.id(), new PeopleDtos.EventRequest("Goa 2026", null, null, null)).status())
                .isEqualTo(Event.Status.ARCHIVED);
    }
}
