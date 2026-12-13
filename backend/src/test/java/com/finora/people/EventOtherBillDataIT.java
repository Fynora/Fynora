package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.BillSplit;
import com.finora.entity.Category;
import com.finora.entity.Event;
import com.finora.entity.EventOtherBill;
import com.finora.entity.EventOtherBillPart;
import com.finora.entity.User;
import com.finora.repository.CategoryRepository;
import com.finora.repository.EventOtherBillPartRepository;
import com.finora.repository.EventOtherBillRepository;
import com.finora.repository.EventRepository;
import com.finora.repository.UserRepository;
import com.finora.service.ChangeStampService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Bills a friend paid (V377, people spec Part 16 §6): the tables, purge, export, change stamp. */
class EventOtherBillDataIT extends AbstractIntegrationTest {

    @Autowired private EventRepository events;
    @Autowired private EventOtherBillRepository otherBills;
    @Autowired private EventOtherBillPartRepository otherParts;
    @Autowired private CategoryRepository categories;
    @Autowired private UserRepository userRepository;
    @Autowired private PeopleData peopleData;
    @Autowired private ChangeStampService stamps;
    @Autowired private org.springframework.transaction.support.TransactionTemplate transactions;

    private UUID userId;
    private Event trip;
    private static final String PRIYA = "vpa:priya.sample";

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("other-bill-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Other Bill User");
        userId = userRepository.save(u).getId();
        trip = events.save(new Event(userId, "Sample trip", null, null));
    }

    private EventOtherBill dinner(UUID categoryId) {
        EventOtherBill b = new EventOtherBill(trip.getId(), userId, PRIYA, LocalDate.of(2026, 12, 6),
                new BigDecimal("6000.00"), "Sample dinner", categoryId, BillSplit.Mode.EQUAL, null);
        return otherBills.saveAndFlush(b);
    }

    @Test
    void savesBillAndParts() {
        EventOtherBill b = dinner(null);
        otherParts.saveAndFlush(new EventOtherBillPart(b.getId(), userId, null, 0, new BigDecimal("2000.00"), null));
        otherParts.saveAndFlush(new EventOtherBillPart(b.getId(), userId, "vpa:rahul.sample", 1, new BigDecimal("2000.00"), null));

        EventOtherBill back = otherBills.findById(b.getId()).orElseThrow();
        assertThat(back.getTotal()).isEqualByComparingTo("6000.00");
        assertThat(back.getNote()).isEqualTo("Sample dinner");
        assertThat(back.getPayerKey()).isEqualTo(PRIYA);
        assertThat(back.getMode()).isEqualTo(BillSplit.Mode.EQUAL);
        assertThat(otherParts.findByOtherBillIdOrderByPositionAsc(b.getId()))
                .extracting(EventOtherBillPart::getPersonKey).containsExactly(null, "vpa:rahul.sample");
        assertThat(otherBills.findByEventId(trip.getId())).hasSize(1);
        assertThat(otherBills.existsByEventId(trip.getId())).isTrue();
    }

    @Test
    void oneUserPartPerBill() {
        EventOtherBill b = dinner(null);
        otherParts.saveAndFlush(new EventOtherBillPart(b.getId(), userId, null, 0, new BigDecimal("2000.00"), null));
        assertThatThrownBy(() -> otherParts.saveAndFlush(
                new EventOtherBillPart(b.getId(), userId, null, 1, new BigDecimal("1000.00"), null)))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void cascadesWithEvent() {
        EventOtherBill b = dinner(null);
        otherParts.saveAndFlush(new EventOtherBillPart(b.getId(), userId, null, 0, new BigDecimal("2000.00"), null));
        events.deleteById(trip.getId());
        events.flush();
        assertThat(otherBills.findByUserId(userId)).isEmpty();
        assertThat(otherParts.findByUserId(userId)).isEmpty();
    }

    @Test
    void cascadesWithUser() {
        EventOtherBill b = dinner(null);
        otherParts.saveAndFlush(new EventOtherBillPart(b.getId(), userId, null, 0, new BigDecimal("2000.00"), null));
        userRepository.deleteById(userId);
        userRepository.flush();
        assertThat(otherBills.findByUserId(userId)).isEmpty();
        assertThat(otherParts.findByUserId(userId)).isEmpty();
    }

    @Test
    void categoryDeleteKeepsBill() {
        Category c = new Category();
        c.setUserId(userId);
        c.setName("Sample Dining");
        c = categories.saveAndFlush(c);
        EventOtherBill b = dinner(c.getId());
        categories.deleteById(c.getId());
        categories.flush();
        transactions.executeWithoutResult(tx ->
                assertThat(otherBills.findById(b.getId()).orElseThrow().getCategoryId()).isNull());
    }

    @Test
    void purgeClearsFriendBills() {
        EventOtherBill b = dinner(null);
        otherParts.saveAndFlush(new EventOtherBillPart(b.getId(), userId, null, 0, new BigDecimal("2000.00"), null));
        transactions.executeWithoutResult(tx -> peopleData.deleteByUserId(userId));
        assertThat(otherBills.findByUserId(userId)).isEmpty();
        assertThat(otherParts.findByUserId(userId)).isEmpty();
    }

    @Test
    void exportCarriesFriendBills() {
        EventOtherBill b = dinner(null);
        otherParts.saveAndFlush(new EventOtherBillPart(b.getId(), userId, null, 0, new BigDecimal("2000.00"), null));
        PeopleData.PeopleExport out = peopleData.exportFor(userId);
        assertThat(out.events()).singleElement().satisfies(e -> assertThat(e.otherBills()).singleElement().satisfies(x -> {
            assertThat(x.note()).isEqualTo("Sample dinner");
            assertThat(x.total()).isEqualByComparingTo("6000.00");
            assertThat(x.payerKey()).isEqualTo(PRIYA);
            assertThat(x.parts()).singleElement().satisfies(p -> {
                assertThat(p.personKey()).isNull();
                assertThat(p.amount()).isEqualByComparingTo("2000.00");
            });
        }));
        assertThat(out.size()).isEqualTo(3);
    }

    @Test
    void friendBillMovesTheChangeStamp() {
        String before = stamps.stampFor(userId).transactions();
        EventOtherBill b = dinner(null);
        String added = stamps.stampFor(userId).transactions();
        assertThat(added).isNotEqualTo(before);
        otherParts.saveAndFlush(new EventOtherBillPart(b.getId(), userId, null, 0, new BigDecimal("2000.00"), null));
        assertThat(stamps.stampFor(userId).transactions()).isNotEqualTo(added);
    }
}
