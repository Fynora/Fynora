package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.BillSplit;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.BillSplitRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.RefreshTokenService;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;

/** "Repeat every month" on a split (people spec Part 7c), with Sid's 2026-12-05 decisions, at value level. */
class SplitRepeatIT extends AbstractIntegrationTest {

    @Autowired private BillSplitService splits;
    @Autowired private PeopleService people;
    @Autowired private com.finora.service.InsightAcknowledgementService acknowledgements;
    @Autowired private SplitRepeatService repeats;
    @Autowired private PeopleLedgerService ledgers;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private BillSplitRepository billSplits;
    @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbc;
    @Autowired private TestRestTemplate restTemplate;
    @Autowired private com.finora.payee.PayeeJoinService payeeJoins;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenService refreshTokenService;

    private static final String RAHUL = "vpa:rahul.k";
    private static final String PRIYA = "vpa:priya.k";
    private static final String OWNER = "vpa:owner.x";

    private UUID userId;
    private UUID accountId;
    private Category rent;
    private final YearMonth first = YearMonth.now().minusMonths(3);

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("split-repeat-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Split Repeat User");
        u.setPhoneVerified(true);
        userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Repeat Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        rent = new Category();
        rent.setUserId(userId);
        rent.setName("Rent");
        rent = categoryRepository.save(rent);
        // Rahul and Priya are people the user has paid before: known, clear payees.
        txn(Transaction.Type.EXPENSE, 10, RAHUL, null, first.atDay(1));
        txn(Transaction.Type.EXPENSE, 10, PRIYA, null, first.atDay(1));
    }

    private Transaction txn(Transaction.Type type, int amount, String key, UUID categoryId, LocalDate day) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(day);
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setCategoryId(categoryId);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    /** The rent, paid to the owner on the 5th of the month {@code plus} months after the first. */
    private Transaction rent(int amount, int plus) {
        return txn(Transaction.Type.EXPENSE, amount, OWNER, rent.getId(), first.plusMonths(plus).atDay(5));
    }

    private static PeopleDtos.PartRequest person(String key) { return new PeopleDtos.PartRequest(null, key, null, null, null); }
    private static PeopleDtos.PartRequest amount(String key, String amount) {
        return new PeopleDtos.PartRequest(null, key, null, new BigDecimal(amount), null);
    }
    private static PeopleDtos.PartRequest parts(String key, int parts) { return new PeopleDtos.PartRequest(null, key, null, null, parts); }

    private PeopleDtos.SplitDto repeatEqually(Transaction bill) {
        return splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person(RAHUL), person(PRIYA)), true));
    }

    /** What the owner's next request does first (SplitRepeatInterceptor): the repeat pass. */
    private void read() { repeats.apply(userId); }

    private static BigDecimal amountOf(PeopleDtos.SplitDto s, String key) {
        return s.parts().stream().filter(p -> p.personKey().equals(key)).findFirst().orElseThrow().amount();
    }

    // ---- Part 12: a repeated office reimbursement ----

    private static final String ACME = "name:acme tech";

    private PeopleDtos.SplitRequest reimburseWhole(boolean repeat) {
        txn(Transaction.Type.INCOME, 50000, ACME, null, first.atDay(1));
        return new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 0, List.of(parts(ACME, 1)), repeat, true);
    }

    @Test
    void aWholeBillReimbursementRepeatsForTheWholeNewAmount() {
        splits.save(userId, rent(2400, 0).getId(), reimburseWhole(true));
        Transaction june = rent(2600, 1);

        read();

        PeopleDtos.SplitDto s = splits.split(userId, june.getId());
        assertThat(s.reimburse()).isTrue();
        assertThat(s.repeats()).isTrue();
        assertThat(amountOf(s, ACME)).isEqualByComparingTo("2600");
        assertThat(s.yourShare()).isEqualByComparingTo("0");
    }

    @Test
    void aTypedReimbursementThatNoLongerFitsIsAskedAbout() {
        txn(Transaction.Type.INCOME, 50000, ACME, null, first.atDay(1));
        splits.save(userId, rent(3000, 0).getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(ACME, "2400")), true, true));
        Transaction june = rent(2000, 1);

        read();

        assertThat(billSplits.findByUserIdAndBillTxnId(userId, june.getId())).isEmpty();
        assertThat(repeats.didntFit(userId)).extracting(SplitRepeatService.DidntFit::billId).containsExactly(june.getId());
    }

    @Test
    void aRepeatedReimbursementIsComingUpAsWaitingNotAsSomeonesPart() {
        splits.save(userId, rent(2400, 0).getId(), reimburseWhole(true));
        Transaction june = rent(2600, 1);
        read();

        PeopleSuggestions.PeopleSuggestionsResult r = people.suggestions(userId, PeopleSuggestions.ASKED_FOR);

        assertThat(r.expectedParts()).isEmpty();
        assertThat(r.waitingReimbursements()).extracting(PeopleSuggestions.WaitingReimbursement::billId).contains(june.getId());
    }

    /** Admin pages, analytics and system passes read the figures too: none of them may split a
     *  customer's bill, so reading alone splits nothing. */
    @Test
    void readingTheFiguresAloneSplitsNothing() {
        repeatEqually(rent(3000, 0));
        Transaction june = rent(3000, 1);

        ledgers.forUser(userId);

        assertThat(billSplits.findByUserIdAndBillTxnId(userId, june.getId())).isEmpty();
    }

    /** The owner's own request, any route, through the real filter chain: the later bill is split. */
    @Test
    void theOwnersOwnRequestSplitsALaterBill() {
        repeatEqually(rent(3000, 0));
        Transaction june = rent(3000, 1);
        User owner = userRepository.findById(userId).orElseThrow();
        RefreshTokenService.IssuedToken issued = refreshTokenService.issue(userId);
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(jwtService.generateToken(userId, owner.getEmail(), issued.sessionId(), owner.getAccountScope()));

        int status = restTemplate.exchange("/api/v1/users/me/access", HttpMethod.GET, new HttpEntity<>(headers), String.class)
                .getStatusCode().value();

        assertThat(status).isEqualTo(200);
        assertThat(billSplits.findByUserIdAndBillTxnId(userId, june.getId()).orElseThrow().getRepeatId()).isNotNull();
    }

    private static LocalDate dueOf(PeopleDtos.SplitDto s, String key) {
        return s.parts().stream().filter(p -> p.personKey().equals(key)).findFirst().orElseThrow().dueDate();
    }

    // ---- Part 13: a repeat carries each person's due date, the same days after the new bill ----

    @Test
    void aRepeatCarriesEachPersonsDueDateTheSameDaysAfterTheNewBill() {
        Transaction may = rent(3000, 0);
        splits.save(userId, may.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                List.of(person(RAHUL), person(PRIYA)), true, null, may.getTxnDate().plusDays(5), true));
        // Priya's own date, changed on her page, then the split saved again with Repeat on: the repeat takes both.
        PeopleDtos.SplitDto saved = splits.split(userId, may.getId());
        UUID priyaPart = saved.parts().stream().filter(p -> p.personKey().equals(PRIYA)).findFirst().orElseThrow().partId();
        splits.setPartDueDate(userId, priyaPart, may.getTxnDate().plusDays(12));
        splits.save(userId, may.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                List.of(person(RAHUL), person(PRIYA)), true));

        Transaction june = rent(3000, 1);
        read();

        PeopleDtos.SplitDto s = splits.split(userId, june.getId());
        assertThat(dueOf(s, RAHUL)).isEqualTo(june.getTxnDate().plusDays(5));
        assertThat(dueOf(s, PRIYA)).isEqualTo(june.getTxnDate().plusDays(12));
        // The bill the repeat was set on keeps its own dates.
        PeopleDtos.SplitDto again = splits.split(userId, may.getId());
        assertThat(dueOf(again, RAHUL)).isEqualTo(may.getTxnDate().plusDays(5));
        assertThat(dueOf(again, PRIYA)).isEqualTo(may.getTxnDate().plusDays(12));
    }

    @Test
    void aRepeatWithNoDueDateGivesTheNewBillNone() {
        Transaction may = rent(3000, 0);
        repeatEqually(may);

        Transaction june = rent(3000, 1);
        read();

        PeopleDtos.SplitDto s = splits.split(userId, june.getId());
        assertThat(dueOf(s, RAHUL)).isNull();
        assertThat(dueOf(s, PRIYA)).isNull();
    }

    @Test
    void clearingTheDueDateWithRepeatOnStopsCarryingIt() {
        Transaction may = rent(3000, 0);
        splits.save(userId, may.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                List.of(person(RAHUL), person(PRIYA)), true, null, may.getTxnDate().plusDays(5), true));
        splits.save(userId, may.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                List.of(person(RAHUL), person(PRIYA)), true, null, null, true));

        Transaction june = rent(3000, 1);
        read();

        PeopleDtos.SplitDto s = splits.split(userId, june.getId());
        assertThat(dueOf(s, RAHUL)).isNull();
        assertThat(dueOf(s, PRIYA)).isNull();
    }

    @Test
    void aLaterMatchingBillIsSplitTheSameWayOnTheNextRead() {
        Transaction may = rent(3000, 0);
        PeopleDtos.SplitDto saved = repeatEqually(may);
        assertThat(saved.repeats()).isTrue();

        Transaction june = rent(3000, 1);
        read();

        PeopleDtos.SplitDto s = splits.split(userId, june.getId());
        assertThat(s.mode()).isEqualTo("EQUAL");
        assertThat(amountOf(s, RAHUL)).isEqualByComparingTo("1000");
        assertThat(amountOf(s, PRIYA)).isEqualByComparingTo("1000");
        assertThat(s.yourShare()).isEqualByComparingTo("1000");
        assertThat(s.repeats()).isTrue();
        assertThat(billSplits.findByUserIdAndBillTxnId(userId, june.getId()).orElseThrow().getRepeatId()).isNotNull();
        // Rahul owes his part of both months.
        assertThat(ledgers.forUser(userId).balances().get(RAHUL).owedToUser()).isEqualByComparingTo("2000");
    }

    @Test
    void equallyAndByPartsReDivideANewAmount() {
        repeatEqually(rent(3000, 0));
        Transaction june = rent(3100, 1);
        Transaction partsBill = txn(Transaction.Type.EXPENSE, 4000, "vpa:landlord.y", rent.getId(), first.atDay(6));
        splits.save(userId, partsBill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 2,
                List.of(parts(RAHUL, 1), parts(PRIYA, 1)), true));
        Transaction partsJune = txn(Transaction.Type.EXPENSE, 4400, "vpa:landlord.y", rent.getId(), first.plusMonths(1).atDay(6));
        read();

        PeopleDtos.SplitDto s = splits.split(userId, june.getId());
        assertThat(amountOf(s, RAHUL)).isEqualByComparingTo("1033.33");
        assertThat(amountOf(s, PRIYA)).isEqualByComparingTo("1033.33");
        assertThat(s.yourShare()).isEqualByComparingTo("1033.34");
        PeopleDtos.SplitDto p = splits.split(userId, partsJune.getId());
        assertThat(p.mode()).isEqualTo("PARTS");
        assertThat(p.userParts()).isEqualTo(2);
        assertThat(amountOf(p, RAHUL)).isEqualByComparingTo("1100");
        assertThat(p.yourShare()).isEqualByComparingTo("2200");
    }

    @Test
    void byAmountKeepsTheRupeesAndAMonthTheyDontFitIsAskedAbout() {
        Transaction may = rent(3000, 0);
        splits.save(userId, may.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(amount(RAHUL, "1200"), amount(PRIYA, "800")), true));
        Transaction june = rent(3500, 1);
        Transaction july = rent(1900, 2);
        read();

        PeopleDtos.SplitDto s = splits.split(userId, june.getId());
        assertThat(amountOf(s, RAHUL)).isEqualByComparingTo("1200");
        assertThat(s.yourShare()).isEqualByComparingTo("1500");
        assertThat(splits.split(userId, july.getId()).parts()).isEmpty();
        assertThat(repeats.didntFit(userId)).singleElement().satisfies(d -> {
            assertThat(d.billId()).isEqualTo(july.getId());
            assertThat(d.partsTotal()).isEqualByComparingTo("2000");
        });

        // Split by hand afterwards: no longer asked about.
        splits.save(userId, july.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person(RAHUL))));
        assertThat(repeats.didntFit(userId)).isEmpty();
    }

    @Test
    void anEarlierBillIsNotSplitAndAHandSplitIsLeftAlone() {
        Transaction april = rent(3000, 0);
        Transaction june = rent(3000, 2);
        splits.save(userId, june.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(PRIYA, "500"))));
        repeatEqually(rent(3000, 1));
        read();

        assertThat(splits.split(userId, april.getId()).parts()).isEmpty();
        PeopleDtos.SplitDto s = splits.split(userId, june.getId());
        assertThat(s.mode()).isEqualTo("AMOUNT");
        assertThat(s.parts()).singleElement().satisfies(p -> assertThat(p.amount()).isEqualByComparingTo("500"));
        assertThat(s.repeats()).isFalse();
    }

    @Test
    void anUndoneSplitIsNotMadeAgain() {
        repeatEqually(rent(3000, 0));
        Transaction june = rent(3000, 1);
        read();
        assertThat(splits.split(userId, june.getId()).parts()).hasSize(2);

        splits.undo(userId, june.getId());
        read();

        assertThat(splits.split(userId, june.getId()).parts()).isEmpty();
    }

    @Test
    void stoppingKeepsTheSplitsMadeAndSplitsNoMore() {
        Transaction may = rent(3000, 0);
        repeatEqually(may);
        Transaction june = rent(3000, 1);
        read();
        PeopleDtos.SplitDto stopped = splits.save(userId, june.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person(RAHUL), person(PRIYA)), false));
        assertThat(stopped.repeats()).isFalse();

        Transaction july = rent(3000, 2);
        read();

        assertThat(splits.split(userId, may.getId()).parts()).hasSize(2);
        assertThat(splits.split(userId, june.getId()).parts()).hasSize(2);
        assertThat(splits.split(userId, july.getId()).parts()).isEmpty();
    }

    @Test
    void aBillAlreadyInIsSplitBeforeTheRepeatStops() {
        Transaction may = rent(3000, 0);
        repeatEqually(may);
        Transaction june = rent(3000, 1);
        // Nothing read since June came in: the save that stops the repeat applies it first (the controller does).
        repeats.apply(userId);
        splits.save(userId, may.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person(RAHUL), person(PRIYA)), false));

        assertThat(splits.split(userId, june.getId()).parts()).hasSize(2);
        assertThat(splits.split(userId, may.getId()).repeats()).isFalse();
    }

    /** Sid, 2026-12-05: undo removes only that month's split; only the switch stops a repeat. */
    @Test
    void undoingTheSplitTheRepeatWasSetOnKeepsRepeating() {
        Transaction may = rent(3000, 0);
        repeatEqually(may);
        splits.undo(userId, may.getId());
        Transaction june = rent(3000, 1);
        read();

        assertThat(splits.split(userId, may.getId()).parts()).isEmpty();
        assertThat(splits.split(userId, june.getId()).parts()).hasSize(2);
        assertThat(splits.split(userId, may.getId()).repeats()).isTrue();
    }

    /** A flatmate typed in by name, not a payee: their part repeats under the same typed person. */
    @Test
    void aTypedInPersonsPartRepeats() {
        Transaction may = rent(3000, 0);
        splits.save(userId, may.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                List.of(new PeopleDtos.PartRequest(null, null, "Flatmate C", null, null)), true));
        String typed = splits.split(userId, may.getId()).parts().get(0).personKey();
        assertThat(PersonKeys.isTyped(typed)).isTrue();
        Transaction june = rent(3200, 1);
        read();

        PeopleDtos.SplitDto s = splits.split(userId, june.getId());
        assertThat(s.parts()).singleElement().satisfies(p -> {
            assertThat(p.personKey()).isEqualTo(typed);
            assertThat(p.amount()).isEqualByComparingTo("1600");
        });
    }

    /** Refused for a reason other than the rupees not fitting (here, a typed person no longer has a
     *  name): asked about, with no parts total, since "the parts add up to ₹0" would be false. */
    @Test
    void aRepeatRefusedForAnotherReasonIsAskedWithNoTotal() {
        Transaction may = rent(3000, 0);
        splits.save(userId, may.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                List.of(new PeopleDtos.PartRequest(null, null, "Flatmate C", null, null)), true));
        String typed = splits.split(userId, may.getId()).parts().get(0).personKey();
        jdbc.update("UPDATE person_settings SET display_name = NULL WHERE user_id = ? AND person_key = ?", userId, typed);
        Transaction june = rent(3000, 1);
        read();

        assertThat(splits.split(userId, june.getId()).parts()).isEmpty();
        assertThat(people.suggestions(userId, java.util.Set.of("REPEAT_CHECK")).items())
                .filteredOn(x -> x.kind().equals("REPEAT_CHECK"))
                .singleElement().satisfies(x -> {
                    assertThat(x.txnId()).isEqualTo(june.getId());
                    assertThat(x.owed()).isNull();
                });
    }

    /** No clear payee, only a merchant: later bills from that merchant (any letter case) repeat. */
    @Test
    void aMerchantRepeatSplitsTheMerchantsLaterBills() {
        Transaction may = txn(Transaction.Type.EXPENSE, 3000, null, rent.getId(), first.atDay(7));
        may.setMerchant("City Gym");
        transactionRepository.save(may);
        repeatEqually(may);
        Transaction june = txn(Transaction.Type.EXPENSE, 3000, null, rent.getId(), first.plusMonths(1).atDay(7));
        june.setMerchant("CITY GYM");
        transactionRepository.save(june);
        Transaction other = txn(Transaction.Type.EXPENSE, 3000, null, rent.getId(), first.plusMonths(1).atDay(8));
        other.setMerchant("Town Gym");
        transactionRepository.save(other);
        read();

        assertThat(splits.split(userId, june.getId()).parts()).hasSize(2);
        assertThat(splits.split(userId, other.getId()).parts()).isEmpty();
    }

    /** The owner's new UPI id, joined into the old one: still the same payee, so the rent repeats. */
    @Test
    void aBillToAPayeeJoinedIntoTheRepeatsPayeeIsSplit() {
        Transaction may = rent(3000, 0);
        repeatEqually(may);
        Transaction june = txn(Transaction.Type.EXPENSE, 3000, "vpa:owner.new", rent.getId(), first.plusMonths(1).atDay(5));
        payeeJoins.join(userId, june.getId(), may.getId(), CounterpartyType.PERSON);
        read();

        assertThat(splits.split(userId, june.getId()).parts()).hasSize(2);
    }

    @Test
    void editingALaterSplitWithTheRepeatOnChangesTheRepeat() {
        repeatEqually(rent(3000, 0));
        Transaction june = rent(3000, 1);
        read();
        // Rent changes: Priya moves out.
        splits.save(userId, june.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person(RAHUL)), true));
        Transaction july = rent(3000, 2);
        read();

        PeopleDtos.SplitDto s = splits.split(userId, july.getId());
        assertThat(s.parts()).singleElement().satisfies(p -> {
            assertThat(p.personKey()).isEqualTo(RAHUL);
            assertThat(p.amount()).isEqualByComparingTo("1500");
        });
        assertThat(jdbc.queryForObject("SELECT count(*) FROM split_repeats WHERE user_id = ? AND removed_at IS NULL",
                Integer.class, userId)).isEqualTo(1);
    }

    @Test
    void aDifferentPayeeOrCategoryIsNotSplit() {
        repeatEqually(rent(3000, 0));
        Transaction other = txn(Transaction.Type.EXPENSE, 3000, "vpa:someone.else", rent.getId(), first.plusMonths(1).atDay(5));
        Category food = new Category();
        food.setUserId(userId);
        food.setName("Food");
        food = categoryRepository.save(food);
        Transaction dinner = txn(Transaction.Type.EXPENSE, 3000, OWNER, food.getId(), first.plusMonths(1).atDay(6));
        read();

        assertThat(splits.split(userId, other.getId()).parts()).isEmpty();
        assertThat(splits.split(userId, dinner.getId()).parts()).isEmpty();
    }

    @Test
    void twoReadsAtOnceMakeOneSplit() throws Exception {
        repeatEqually(rent(3000, 0));
        Transaction june = rent(3000, 1);
        ExecutorService pool = Executors.newFixedThreadPool(4);
        try {
            List<Callable<Void>> reads = new ArrayList<>();
            for (int i = 0; i < 4; i++) reads.add(() -> { read(); return null; });
            for (Future<Void> f : pool.invokeAll(reads)) f.get();
        } finally {
            pool.shutdown();
        }

        assertThat(jdbc.queryForObject("SELECT count(*) FROM bill_splits WHERE bill_txn_id = ?", Integer.class, june.getId()))
                .isEqualTo(1);
        assertThat(splits.split(userId, june.getId()).parts()).hasSize(2);
    }

    @Test
    void aBillThatDidntFitIsAskedOnlyOfAnAppThatAsksUntilGotIt() {
        Transaction may = rent(3000, 0);
        splits.save(userId, may.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(amount(RAHUL, "1200"), amount(PRIYA, "800")), true));
        Transaction june = rent(1500, 1);
        read();

        assertThat(people.suggestions(userId, java.util.Set.of("PART_CHECK")).items())
                .noneMatch(s -> s.kind().equals("REPEAT_CHECK"));
        List<PeopleSuggestions.Suggestion> asked = people.suggestions(userId, java.util.Set.of("REPEAT_CHECK")).items().stream()
                .filter(s -> s.kind().equals("REPEAT_CHECK")).toList();
        assertThat(asked).singleElement().satisfies(s -> {
            assertThat(s.txnId()).isEqualTo(june.getId());
            assertThat(s.ackKey()).isEqualTo(june.getId().toString());
            assertThat(s.amount()).isEqualByComparingTo("1500");
            assertThat(s.owed()).isEqualByComparingTo("2000");
            assertThat(s.category()).isEqualTo("Rent");
        });

        acknowledgements.acknowledge(userId, new com.finora.dto.InsightAcknowledgementDto("REPEAT_CHECK", june.getId().toString()));
        assertThat(people.suggestions(userId, java.util.Set.of("REPEAT_CHECK")).items())
                .noneMatch(s -> s.kind().equals("REPEAT_CHECK"));
    }

    @Test
    void comingUpListsTheUnpaidPartsOfTheLatestRepeatedSplit() {
        Transaction may = rent(3000, 0);
        repeatEqually(may);
        Transaction june = rent(3000, 1);
        read();
        UUID priyaPart = splits.split(userId, june.getId()).parts().stream()
                .filter(p -> p.personKey().equals(PRIYA)).findFirst().orElseThrow().partId();
        splits.pay(userId, priyaPart, new PeopleDtos.PartPaymentRequest(null, new BigDecimal("1000")));

        List<PeopleSuggestions.ExpectedPart> due = people.suggestions(userId, java.util.Set.of()).expectedParts();

        // June is the latest: only Rahul's part is open; Priya paid hers. June was months ago, so it is late.
        assertThat(due).singleElement().satisfies(p -> {
            assertThat(p.billId()).isEqualTo(june.getId());
            assertThat(p.personKey()).isEqualTo(RAHUL);
            assertThat(p.left()).isEqualByComparingTo("1000");
            assertThat(p.billLabel()).isEqualTo("Rent");
            assertThat(p.late()).isTrue();
        });
    }

    @Test
    void comingUpListsAMonthSplitByHandAfterTheRepeatAskedAboutIt() {
        Transaction may = rent(3000, 0);
        splits.save(userId, may.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(amount(RAHUL, "1200"), amount(PRIYA, "800")), true));
        Transaction june = rent(1500, 1);
        read();
        // The repeat could not split June, so it asked; the user splits June by hand.
        splits.save(userId, june.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person(RAHUL))));

        List<PeopleSuggestions.ExpectedPart> due = people.suggestions(userId, java.util.Set.of()).expectedParts();

        // June is that repeat's latest month: Coming up shows June's part, not May's.
        assertThat(due).singleElement().satisfies(p -> {
            assertThat(p.billId()).isEqualTo(june.getId());
            assertThat(p.personKey()).isEqualTo(RAHUL);
            assertThat(p.left()).isEqualByComparingTo("750");
        });
    }

    @Test
    void aPartIsNotLateWithinTwoWeeksOfTheBill() {
        // "Today" as the app reads it: in the customer's zone (this user has none, so UserZone.DEFAULT),
        // not the JVM's. CI runs in UTC; from 18:30 UTC India is already on the next day, so a bill
        // 14 UTC days old was 15 days old to the app and read late.
        LocalDate today = LocalDate.now(com.finora.util.UserZone.DEFAULT);
        Transaction may = txn(Transaction.Type.EXPENSE, 3000, OWNER, rent.getId(), today.minusDays(14));
        repeatEqually(may);

        assertThat(people.suggestions(userId, java.util.Set.of()).expectedParts()).hasSize(2).noneMatch(PeopleSuggestions.ExpectedPart::late);
    }
}
