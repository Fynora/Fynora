package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Event;
import com.finora.entity.EventBill;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.EventBillRepository;
import com.finora.repository.EventRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.ChangeStampService;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Events tables (V376, people spec Part 16): account purge, data export, the phone's change stamp. */
class EventDataIT extends AbstractIntegrationTest {

    @Autowired private PeopleData peopleData;
    @Autowired private EventRepository events;
    @Autowired private EventBillRepository eventBills;
    @Autowired private ChangeStampService stamps;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private org.springframework.transaction.support.TransactionTemplate transactions;

    private UUID userId;
    private UUID accountId;
    private final YearMonth month = YearMonth.now();

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("event-data-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Event Data User");
        userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Trip Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
    }

    private Transaction bill(int amount) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(month.atDay(2));
        t.setDescription("UPI vpa:beach.shack");
        t.setCounterpartyKey("vpa:beach.shack");
        t.setCounterpartyType(CounterpartyType.BUSINESS);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private Event goa() {
        return events.save(new Event(userId, "Goa trip", month.atDay(18), month.atDay(22)));
    }

    @Test
    void purgeClearsEvents() {
        Event e = goa();
        eventBills.save(new EventBill(e.getId(), userId, bill(1200).getId()));

        transactions.executeWithoutResult(tx -> peopleData.deleteByUserId(userId));

        assertThat(events.findByUserIdOrderByCreatedAtDesc(userId)).isEmpty();
        assertThat(eventBills.findByUserId(userId)).isEmpty();
    }

    @Test
    void exportCarriesEvents() {
        Event e = goa();
        UUID billId = bill(1200).getId();
        eventBills.save(new EventBill(e.getId(), userId, billId));

        PeopleData.PeopleExport out = peopleData.exportFor(userId);

        assertThat(out.events()).singleElement().satisfies(x -> {
            assertThat(x.name()).isEqualTo("Goa trip");
            assertThat(x.startDate()).isEqualTo(month.atDay(18));
            assertThat(x.endDate()).isEqualTo(month.atDay(22));
            assertThat(x.status()).isEqualTo("ACTIVE");
            assertThat(x.billTransactionIds()).containsExactly(billId);
        });
        assertThat(out.size()).isEqualTo(2);
    }

    @Test
    void taggingMovesTheChangeStamp() {
        Event e = goa();
        UUID billId = bill(1200).getId();
        String before = stamps.stampFor(userId).transactions();

        eventBills.save(new EventBill(e.getId(), userId, billId));
        String tagged = stamps.stampFor(userId).transactions();
        assertThat(tagged).isNotEqualTo(before);

        e.setName("Goa trip 2");
        events.save(e);
        assertThat(stamps.stampFor(userId).transactions()).isNotEqualTo(tagged);
    }

    @Test
    void oneEventPerBill() {
        UUID billId = bill(1200).getId();
        eventBills.saveAndFlush(new EventBill(goa().getId(), userId, billId));
        Event other = events.save(new Event(userId, "Office offsite", null, null));

        assertThatThrownBy(() -> eventBills.saveAndFlush(new EventBill(other.getId(), userId, billId)))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void endBeforeStartIsRefusedByTheTable() {
        assertThatThrownBy(() -> events.saveAndFlush(new Event(userId, "Backwards", LocalDate.of(2026, 5, 9),
                LocalDate.of(2026, 5, 8)))).isInstanceOf(DataIntegrityViolationException.class);
    }
}
