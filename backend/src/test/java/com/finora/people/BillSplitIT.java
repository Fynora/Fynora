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
import com.finora.service.ReportService;
import com.finora.util.CounterpartyType;
import com.finora.util.UserZone;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.YearMonth;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Splitting a bill among people (people spec Part 7, PR 7a): every figure checked at value level. */
class BillSplitIT extends AbstractIntegrationTest {

    @Autowired private BillSplitService splits;
    @Autowired private PeopleService people;
    @Autowired private PeopleLedgerService ledgers;
    @Autowired private ReportService reportService;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbc;
    @Autowired private com.finora.service.InsightAcknowledgementService acknowledgements;

    private UUID userId;
    private UUID accountId;
    private Category food;
    /** Last month, never this one: the tests date payments up to the 17th, and early in a month those
     *  are still to come. Reports leave out a payment dated after tomorrow, by design. */
    private final YearMonth month = YearMonth.now(UserZone.DEFAULT).minusMonths(1);

    private static final String RAHUL = "vpa:rahul.k";
    private static final String PRIYA = "vpa:priya.k";

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("bill-split-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Bill Split User");
        userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Split Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        food = new Category();
        food.setUserId(userId);
        food.setName("Food and Dining");
        food = categoryRepository.save(food);
        // Rahul and Priya are people the user has paid before: known, clear payees.
        txn(Transaction.Type.EXPENSE, 10, RAHUL, null, 1);
        txn(Transaction.Type.EXPENSE, 10, PRIYA, null, 1);
    }

    private Transaction txn(Transaction.Type type, int amount, String key, UUID categoryId, int day) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(month.atDay(day));
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setCategoryId(categoryId);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private Transaction dinner(int amount) {
        Transaction t = txn(Transaction.Type.EXPENSE, amount, "vpa:cafe.x", food.getId(), 2);
        t.setCounterpartyType(CounterpartyType.BUSINESS);
        return transactionRepository.save(t);
    }

    private BigDecimal spend() { return reportService.forMonth(userId, month.toString()).expense(); }
    private BigDecimal income() { return reportService.forMonth(userId, month.toString()).income(); }
    private BigDecimal owes(String key) {
        PeopleLedger.Balance b = ledgers.forUser(userId).balances().get(key);
        return b == null ? BigDecimal.ZERO : b.owedToUser();
    }

    private static PeopleDtos.PartRequest person(String key) { return new PeopleDtos.PartRequest(null, key, null, null, null); }
    private static PeopleDtos.PartRequest amount(String key, String amount) {
        return new PeopleDtos.PartRequest(null, key, null, new BigDecimal(amount), null);
    }
    private static PeopleDtos.PartRequest parts(String key, int parts) { return new PeopleDtos.PartRequest(null, key, null, null, parts); }
    private static ErrorCode codeOf(Throwable t) { return ((ApiException) t).getCode(); }
    private static PeopleDtos.PartDto partOf(PeopleDtos.SplitDto s, String key) {
        return s.parts().stream().filter(p -> p.personKey().equals(key)).findFirst().orElseThrow();
    }

    @Test
    void equallyGivesTheLeftoverPaiseToTheUser() {
        Transaction bill = dinner(1000);
        BigDecimal before = spend();

        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person(RAHUL), person(PRIYA))));

        assertThat(partOf(s, RAHUL).amount()).isEqualByComparingTo("333.33");
        assertThat(partOf(s, PRIYA).amount()).isEqualByComparingTo("333.33");
        assertThat(s.yourShare()).isEqualByComparingTo("333.34");
        assertThat(partOf(s, RAHUL).label()).isNotBlank();
        assertThat(before.subtract(spend())).isEqualByComparingTo("666.66");
        assertThat(owes(RAHUL)).isEqualByComparingTo("333.33");
    }

    @Test
    void aPartFollowsAPayeeJoinToTheMainPerson() {
        Transaction bill = dinner(1000);
        UUID partId = splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(PRIYA, "400")))).parts().get(0).partId();
        // The user says Priya's UPI id is Rahul's: the part is Rahul's now, under his main key.
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, ?, ?)", userId, PRIYA, RAHUL);

        PeopleDtos.SplitDto s = splits.split(userId, bill.getId());

        assertThat(s.parts()).singleElement().satisfies(p -> {
            assertThat(p.personKey()).isEqualTo(RAHUL);
            assertThat(p.partId()).isEqualTo(partId);
        });
        assertThat(owes(RAHUL)).isEqualByComparingTo("400");
        assertThat(owes(PRIYA)).isEqualByComparingTo("0");
        // Sent again by his main key, not the part id, it is still the same part.
        PeopleDtos.SplitDto again = splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(RAHUL, "300"))));
        assertThat(again.parts()).singleElement().satisfies(p -> assertThat(p.partId()).isEqualTo(partId));
    }

    @Test
    void personPageCashAndLetGoShowOnThePart() {
        Transaction bill = dinner(1000);
        splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(amount(RAHUL, "400"), amount(PRIYA, "300"))));

        people.settle(userId, new PeopleDtos.SettleRequest(RAHUL, PeopleDtos.SettleHow.CASH));
        people.settle(userId, new PeopleDtos.SettleRequest(PRIYA, PeopleDtos.SettleHow.LET_GO));
        PeopleDtos.SplitDto s = splits.split(userId, bill.getId());

        PeopleDtos.PartDto rahul = partOf(s, RAHUL);
        assertThat(rahul.paid()).isEqualByComparingTo("400");
        assertThat(rahul.left()).isEqualByComparingTo("0");
        assertThat(rahul.cashOnPersonPage()).isEqualByComparingTo("400");
        PeopleDtos.PartDto priya = partOf(s, PRIYA);
        assertThat(priya.left()).isEqualByComparingTo("0");
        assertThat(priya.letGo()).isFalse();
        assertThat(priya.letGoOnPersonPage()).isEqualByComparingTo("300");
        // Nothing is left of either part to mark paid.
        assertThatThrownBy(() -> splits.pay(userId, rahul.partId(), new PeopleDtos.PartPaymentRequest(null, new BigDecimal("1"))))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_NOTHING_OWED));
    }

    @Test
    void personPageLetGoClosesEverything_whenAnOlderLoanWasPartlyPaidBack() {
        // Rahul borrowed ₹500 and sent ₹200 back; then his part of a dinner is ₹400. He owes ₹700.
        Transaction lent = txn(Transaction.Type.EXPENSE, 500, RAHUL, null, 1);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        Transaction back = txn(Transaction.Type.INCOME, 200, RAHUL, null, 1);
        people.addEntry(userId, new PeopleDtos.EntryRequest(back.getId(), LoanEntry.Direction.PAID_BACK));
        Transaction bill = dinner(1000);
        UUID partId = splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(amount(RAHUL, "400")))).parts().get(0).partId();
        assertThat(owes(RAHUL)).isEqualByComparingTo("700");

        people.settle(userId, new PeopleDtos.SettleRequest(RAHUL, PeopleDtos.SettleHow.LET_GO));

        // Letting it all go leaves nothing owed: the loan lets go only the ₹300 still out.
        assertThat(owes(RAHUL)).isEqualByComparingTo("0");
        PeopleDtos.PartDto part = splits.split(userId, bill.getId()).parts().get(0);
        assertThat(part.partId()).isEqualTo(partId);
        assertThat(part.left()).isEqualByComparingTo("0");
        assertThat(part.letGoOnPersonPage()).isEqualByComparingTo("400");
    }

    @Test
    void twoPartsJoinedIntoOnePersonCanStillBeEdited() {
        Transaction bill = dinner(1000);
        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(amount(RAHUL, "300"), amount(PRIYA, "200"))));
        UUID rahulPart = partOf(s, RAHUL).partId();
        UUID priyaPart = partOf(s, PRIYA).partId();
        splits.pay(userId, priyaPart, new PeopleDtos.PartPaymentRequest(null, new BigDecimal("50")));
        // The user says Priya's UPI id is Rahul's: both parts are Rahul's now.
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, ?, ?)", userId, PRIYA, RAHUL);

        PeopleDtos.SplitDto both = splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(rahulPart, null, null, new BigDecimal("350"), null),
                        new PeopleDtos.PartRequest(priyaPart, null, null, new BigDecimal("250"), null))));
        assertThat(both.parts()).extracting(PeopleDtos.PartDto::partId).containsExactly(rahulPart, priyaPart);
        assertThat(both.parts()).extracting(PeopleDtos.PartDto::paid).usingElementComparator(BigDecimal::compareTo)
                .containsExactly(BigDecimal.ZERO, new BigDecimal("50"));
        assertThat(owes(RAHUL)).isEqualByComparingTo("550");

        // Taking off the unpaid one keeps the other, with its payment.
        PeopleDtos.SplitDto one = splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(priyaPart, null, null, new BigDecimal("250"), null))));
        assertThat(one.parts()).singleElement().satisfies(p -> {
            assertThat(p.partId()).isEqualTo(priyaPart);
            assertThat(p.paid()).isEqualByComparingTo("50");
        });
        // Sent by key as well as by part id, one person twice is still refused.
        assertThatThrownBy(() -> splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(priyaPart, null, null, new BigDecimal("250"), null), amount(RAHUL, "100")))))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.VALIDATION_ERROR));
    }

    @Test
    void lettingAPartGoKeepsTheCashMarkedOnThePersonPage() {
        Transaction bill = dinner(1000);
        BigDecimal before = spend();
        UUID partId = splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(amount(RAHUL, "400")))).parts().get(0).partId();
        people.settle(userId, new PeopleDtos.SettleRequest(RAHUL, PeopleDtos.SettleHow.CASH));
        // The part is raised to ₹600 after he paid ₹400 in cash; the ₹200 more is let go.
        splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(partId, null, null, new BigDecimal("600"), null))));
        assertThat(owes(RAHUL)).isEqualByComparingTo("200");

        PeopleDtos.PartDto part = splits.letGo(userId, partId).parts().get(0);

        // His ₹400 in cash still lowers the bill; only the ₹200 he never paid comes back to the user.
        assertThat(part.paid()).isEqualByComparingTo("400");
        assertThat(part.cashOnPersonPage()).isEqualByComparingTo("400");
        assertThat(part.left()).isEqualByComparingTo("0");
        assertThat(before.subtract(spend())).isEqualByComparingTo("400");
        assertThat(owes(RAHUL)).isEqualByComparingTo("0");
    }

    /** A payment may be dated tomorrow, and "paid in cash" and a let-go are dated the day they are saved. */
    @Test
    void cashAndLetGoTodayCloseWhatABillDatedTomorrowOpened() {
        java.time.LocalDate tomorrow = java.time.LocalDate.now(UserZone.DEFAULT).plusDays(1);
        Transaction bill = dinner(1000);
        bill.setTxnDate(tomorrow);
        transactionRepository.save(bill);
        splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(amount(RAHUL, "400"), amount(PRIYA, "300"))));

        people.settle(userId, new PeopleDtos.SettleRequest(RAHUL, PeopleDtos.SettleHow.CASH));
        people.settle(userId, new PeopleDtos.SettleRequest(PRIYA, PeopleDtos.SettleHow.LET_GO));

        PeopleDtos.SplitDto s = splits.split(userId, bill.getId());
        assertThat(partOf(s, RAHUL).cashOnPersonPage()).isEqualByComparingTo("400");
        assertThat(partOf(s, RAHUL).left()).isEqualByComparingTo("0");
        assertThat(partOf(s, PRIYA).letGoOnPersonPage()).isEqualByComparingTo("300");
        assertThat(partOf(s, PRIYA).left()).isEqualByComparingTo("0");
        assertThat(owes(RAHUL)).isEqualByComparingTo("0");
        assertThat(owes(PRIYA)).isEqualByComparingTo("0");
        assertThatThrownBy(() -> people.settle(userId, new PeopleDtos.SettleRequest(RAHUL, PeopleDtos.SettleHow.CASH)))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_NOTHING_OWED));
    }

    // ---- Part 7b ----

    @Test
    void aPaidBackAnswerClosesThePart() {
        Transaction bill = dinner(1000);
        splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(RAHUL, "400"))));
        Transaction credit = txn(Transaction.Type.INCOME, 400, RAHUL, null, 4);

        people.addEntry(userId, new PeopleDtos.EntryRequest(credit.getId(), LoanEntry.Direction.PAID_BACK));
        PeopleDtos.PartDto part = splits.split(userId, bill.getId()).parts().get(0);

        assertThat(part.paidBackOnPersonPage()).isEqualByComparingTo("400");
        assertThat(part.paid()).isEqualByComparingTo("400");
        assertThat(part.left()).isEqualByComparingTo("0");
        assertThat(owes(RAHUL)).isEqualByComparingTo("0");
        assertThatThrownBy(() -> splits.pay(userId, part.partId(), new PeopleDtos.PartPaymentRequest(null, new BigDecimal("1"))))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_NOTHING_OWED));
    }

    @Test
    void theirMoneyNearTheBillIsSuggestedFirst() {
        Transaction bill = dinner(1000);
        UUID partId = splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(amount(RAHUL, "400")))).parts().get(0).partId();
        Transaction priya = txn(Transaction.Type.INCOME, 400, PRIYA, null, 5);
        Transaction near = txn(Transaction.Type.INCOME, 250, RAHUL, null, 4);
        Transaction far = txn(Transaction.Type.INCOME, 300, RAHUL, null, 17);

        List<PeopleDtos.PartCreditDto> credits = splits.credits(userId, partId);

        assertThat(credits).first().satisfies(c -> {
            assertThat(c.creditId()).isEqualTo(near.getId());
            assertThat(c.suggested()).isTrue();
        });
        assertThat(credits).filteredOn(c -> c.creditId().equals(far.getId())).singleElement()
                .satisfies(c -> { assertThat(c.suggested()).isFalse(); assertThat(c.samePerson()).isTrue(); });
        assertThat(credits).filteredOn(c -> c.creditId().equals(priya.getId())).singleElement()
                .satisfies(c -> assertThat(c.suggested()).isFalse());
    }

    @Test
    void aTypedInPersonsPartSuggestsMoneyOfExactlyWhatIsLeft() {
        Transaction bill = dinner(1000);
        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(null, null, "Asha Test", new BigDecimal("350"), null))));
        UUID partId = s.parts().get(0).partId();
        Transaction exact = txn(Transaction.Type.INCOME, 350, "vpa:asha.new", null, 5);
        Transaction other = txn(Transaction.Type.INCOME, 349, "vpa:asha.new", null, 6);

        List<PeopleDtos.PartCreditDto> credits = splits.credits(userId, partId);

        assertThat(credits).first().satisfies(c -> assertThat(c.creditId()).isEqualTo(exact.getId()));
        assertThat(credits).filteredOn(c -> c.suggested()).extracting(PeopleDtos.PartCreditDto::creditId)
                .containsExactly(exact.getId()).doesNotContain(other.getId());
    }

    @Test
    void thePartQuestionIsAsked_andPayingThePartAnswersIt() {
        Transaction bill = dinner(1000);
        UUID partId = splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(amount(RAHUL, "400")))).parts().get(0).partId();
        Transaction credit = txn(Transaction.Type.INCOME, 300, RAHUL, null, 4);

        PeopleSuggestions.Suggestion asked = people.suggestions(userId, java.util.Set.of("PART_CHECK")).items().stream()
                .filter(i -> credit.getId().equals(i.txnId())).findFirst().orElseThrow();
        assertThat(asked.kind()).isEqualTo("PART_CHECK");
        assertThat(asked.part().partId()).isEqualTo(partId);
        assertThat(asked.owed()).isEqualByComparingTo("400");
        // An app that has no screen for it gets the question it already knows.
        assertThat(people.suggestions(userId, java.util.Set.of()).items()).noneMatch(i -> i.kind().equals("PART_CHECK"));

        PeopleDtos.SplitDto s = splits.pay(userId, partId, new PeopleDtos.PartPaymentRequest(credit.getId(), null));

        assertThat(s.parts().get(0).left()).isEqualByComparingTo("100");
        assertThat(people.suggestions(userId, java.util.Set.of("PART_CHECK")).items())
                .noneMatch(i -> credit.getId().equals(i.txnId()));
    }

    @Test
    void gotItOnThePartQuestionIsSaved_andTheUsualQuestionComesBack() {
        Transaction bill = dinner(1000);
        UUID partId = splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(amount(RAHUL, "400")))).parts().get(0).partId();
        Transaction credit = txn(Transaction.Type.INCOME, 300, RAHUL, null, 4);

        acknowledgements.acknowledge(userId, new com.finora.dto.InsightAcknowledgementDto("PART_CHECK", credit.getId() + "|" + partId));

        assertThat(people.suggestions(userId, java.util.Set.of("PART_CHECK")).items())
                .filteredOn(i -> credit.getId().equals(i.txnId()))
                .noneMatch(i -> i.kind().equals("PART_CHECK"));
    }

    @Test
    void byPartsDividesByEachPersonsParts() {
        Transaction rent = dinner(3000);
        PeopleDtos.SplitDto s = splits.save(userId, rent.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 2, List.of(parts(RAHUL, 1), parts(PRIYA, 1))));

        assertThat(partOf(s, RAHUL).amount()).isEqualByComparingTo("750");
        assertThat(partOf(s, PRIYA).amount()).isEqualByComparingTo("750");
        assertThat(s.yourShare()).isEqualByComparingTo("1500");
        assertThat(s.userParts()).isEqualTo(2);
        assertThat(s.mode()).isEqualTo("PARTS");
    }

    @Test
    void byAmountRefusesMoreThanTheBill() {
        Transaction bill = dinner(1000);
        assertThatThrownBy(() -> splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(RAHUL, "700"), amount(PRIYA, "301")))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_SPLIT_TOO_MUCH));
        assertThat(splits.split(userId, bill.getId()).parts()).isEmpty();
    }

    @Test
    void byAmountCountsSharesAlreadyLinked() {
        Transaction bill = dinner(1000);
        Transaction credit = txn(Transaction.Type.INCOME, 400, "vpa:friend.z", null, 3);
        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), new BigDecimal("400")));

        assertThat(splits.split(userId, bill.getId()).available()).isEqualByComparingTo("600");
        assertThatThrownBy(() -> splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(RAHUL, "601")))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_SPLIT_TOO_MUCH));
        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(RAHUL, "600"))));
        assertThat(s.yourShare()).isEqualByComparingTo("0");
    }

    @Test
    void aPaymentClosesAPartAndLeavesIncome_payingLessLeavesTheRest() {
        Transaction bill = dinner(3000);
        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(RAHUL, "1200"), amount(PRIYA, "800"))));
        Transaction credit = txn(Transaction.Type.INCOME, 1000, RAHUL, null, 4);
        BigDecimal incomeBefore = income();
        BigDecimal spendBefore = spend();

        assertThat(splits.credits(userId, partOf(s, RAHUL).partId())).first()
                .satisfies(c -> { assertThat(c.creditId()).isEqualTo(credit.getId()); assertThat(c.samePerson()).isTrue(); });
        s = splits.pay(userId, partOf(s, RAHUL).partId(), new PeopleDtos.PartPaymentRequest(credit.getId(), null));

        assertThat(partOf(s, RAHUL).paid()).isEqualByComparingTo("1000");
        assertThat(partOf(s, RAHUL).left()).isEqualByComparingTo("200");
        assertThat(owes(RAHUL)).isEqualByComparingTo("200");
        assertThat(incomeBefore.subtract(income())).isEqualByComparingTo("1000");
        assertThat(spend()).isEqualByComparingTo(spendBefore);
    }

    @Test
    void cashPaysAPart_andItCanBeTakenBack() {
        Transaction bill = dinner(3000);
        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(RAHUL, "1200"))));
        UUID part = partOf(s, RAHUL).partId();

        assertThatThrownBy(() -> splits.pay(userId, part, new PeopleDtos.PartPaymentRequest(null, new BigDecimal("1201"))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_MORE_THAN_LEFT))
                .hasMessage("Only ₹1,200 is left of this part.");
        s = splits.pay(userId, part, new PeopleDtos.PartPaymentRequest(null, new BigDecimal("1200")));
        assertThat(owes(RAHUL)).isEqualByComparingTo("0");

        s = splits.unpay(userId, partOf(s, RAHUL).payments().getFirst().paymentId());
        assertThat(partOf(s, RAHUL).paid()).isEqualByComparingTo("0");
        assertThat(owes(RAHUL)).isEqualByComparingTo("1200");
    }

    @Test
    void editingKeepsPaymentsAndRefusesGoingBelowThem() {
        Transaction bill = dinner(3000);
        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(RAHUL, "1200"), amount(PRIYA, "800"))));
        Transaction credit = txn(Transaction.Type.INCOME, 1000, RAHUL, null, 4);
        UUID rahulPart = partOf(s, RAHUL).partId();
        splits.pay(userId, rahulPart, new PeopleDtos.PartPaymentRequest(credit.getId(), null));

        assertThatThrownBy(() -> splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(rahulPart, RAHUL, null, new BigDecimal("900"), null), amount(PRIYA, "800")))))
                .satisfies(e -> {
                    assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_SPLIT_PAID_PART);
                    assertThat(e.getMessage()).contains("1,000");
                });
        assertThatThrownBy(() -> splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(PRIYA, "800")))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_SPLIT_PAID_PART));

        s = splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(rahulPart, RAHUL, null, new BigDecimal("1000"), null))));
        assertThat(s.parts()).singleElement().satisfies(p -> {
            assertThat(p.partId()).isEqualTo(rahulPart);
            assertThat(p.paid()).isEqualByComparingTo("1000");
            assertThat(p.left()).isEqualByComparingTo("0");
        });
        assertThat(owes(PRIYA)).isEqualByComparingTo("0");
        assertThat(owes(RAHUL)).isEqualByComparingTo("0");
    }

    @Test
    void aNewNameMakesATypedInPerson() {
        Transaction bill = dinner(900);
        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                List.of(new PeopleDtos.PartRequest(null, null, "  Flatmate C ", null, null))));

        PeopleDtos.PartDto part = s.parts().getFirst();
        assertThat(part.personKey()).startsWith(PersonKeys.TYPED_PREFIX);
        assertThat(part.label()).isEqualTo("Flatmate C");
        assertThat(owes(part.personKey())).isEqualByComparingTo("450");
        assertThatThrownBy(() -> splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                List.of(new PeopleDtos.PartRequest(null, null, "bad\u0000name", null, null)))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NAME_NOT_ALLOWED));
    }

    @Test
    void refusesUnknownPeopleAndTheSamePersonTwice() {
        Transaction bill = dinner(900);
        assertThatThrownBy(() -> splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person("vpa:stranger.q")))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_ONE_PAYEE));
        assertThatThrownBy(() -> splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person(RAHUL), person(RAHUL)))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.VALIDATION_ERROR));
    }

    @Test
    void letGoReturnsTheRestToTheBillsOwnCategory_andCanBeUndone() {
        Transaction bill = dinner(3000);
        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(PRIYA, "800"))));
        UUID part = partOf(s, PRIYA).partId();
        splits.pay(userId, part, new PeopleDtos.PartPaymentRequest(null, new BigDecimal("300")));
        BigDecimal spendSplit = spend();

        s = splits.letGo(userId, part);
        assertThat(partOf(s, PRIYA).letGo()).isTrue();
        assertThat(owes(PRIYA)).isEqualByComparingTo("0");
        assertThat(spend().subtract(spendSplit)).isEqualByComparingTo("500");
        assertThat(transactionRepository.findById(bill.getId()).orElseThrow().getCategoryId()).isEqualTo(food.getId());
        assertThatThrownBy(() -> splits.pay(userId, part, new PeopleDtos.PartPaymentRequest(null, new BigDecimal("1"))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_SPLIT_PART_LET_GO));

        splits.undoLetGo(userId, part);
        assertThat(owes(PRIYA)).isEqualByComparingTo("500");
        assertThat(spend()).isEqualByComparingTo(spendSplit);
    }

    /** Borrowed 300 from Priya before her 800 part: 500 is left, and letting that go leaves nothing between them. */
    @Test
    void lettingGoTheRestKeepsWhatBorrowedMoneyCancelledOut() {
        Transaction borrowed = txn(Transaction.Type.INCOME, 300, PRIYA, null, 1);
        people.addEntry(userId, new PeopleDtos.EntryRequest(borrowed.getId(), com.finora.entity.LoanEntry.Direction.BORROWED));
        Transaction bill = dinner(3000);
        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(PRIYA, "800"))));
        UUID part = partOf(s, PRIYA).partId();
        assertThat(owes(PRIYA)).isEqualByComparingTo("500");
        assertThat(partOf(s, PRIYA).left()).isEqualByComparingTo("500");
        BigDecimal spendSplit = spend();

        s = splits.letGo(userId, part);
        assertThat(owes(PRIYA)).isEqualByComparingTo("0");
        assertThat(partOf(s, PRIYA).left()).isEqualByComparingTo("0");
        assertThat(spend().subtract(spendSplit)).isEqualByComparingTo("500");

        splits.undoLetGo(userId, part);
        assertThat(owes(PRIYA)).isEqualByComparingTo("500");
    }

    @Test
    void undoTakesEveryPartAway_andThePaymentIsUnansweredAgain() {
        Transaction bill = dinner(3000);
        BigDecimal spendBefore = spend();
        BigDecimal incomeBefore;
        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(RAHUL, "1200"), amount(PRIYA, "800"))));
        Transaction credit = txn(Transaction.Type.INCOME, 1200, RAHUL, null, 4);
        incomeBefore = income();
        splits.pay(userId, partOf(s, RAHUL).partId(), new PeopleDtos.PartPaymentRequest(credit.getId(), null));
        splits.letGo(userId, partOf(s, PRIYA).partId());

        splits.undo(userId, bill.getId());

        assertThat(spend()).isEqualByComparingTo(spendBefore);
        assertThat(income()).isEqualByComparingTo(incomeBefore);
        assertThat(owes(RAHUL)).isEqualByComparingTo("0");
        assertThat(owes(PRIYA)).isEqualByComparingTo("0");
        assertThat(people.spendingAdjustments(userId).notSpending()).doesNotContain(credit.getId());
        for (String table : List.of("bill_splits", "split_parts", "split_payments")) {
            assertThat(jdbc.queryForObject("SELECT count(*) FROM " + table + " WHERE user_id = ?", Integer.class, userId))
                    .as(table).isZero();
        }
    }

    @Test
    void aBillMarkedLentCannotBeSplit_andASplitBillCannotBeMarkedLent() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 500, RAHUL, null, 3);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        assertThat(splits.split(userId, lent.getId()).canSplit()).isFalse();
        assertThatThrownBy(() -> splits.save(userId, lent.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person(PRIYA)))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_ALREADY_LENT));

        Transaction bill = txn(Transaction.Type.EXPENSE, 900, RAHUL, null, 3);
        splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person(PRIYA))));
        assertThatThrownBy(() -> people.addEntry(userId, new PeopleDtos.EntryRequest(bill.getId(), LoanEntry.Direction.LENT)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_BILL_ALREADY_SHARED));
    }

    @Test
    void onlyAPlainBillCanBeSplit() {
        Transaction credit = txn(Transaction.Type.INCOME, 500, RAHUL, null, 3);
        assertThatThrownBy(() -> splits.save(userId, credit.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person(PRIYA)))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_WRONG_DIRECTION));
        Transaction transfer = dinner(500);
        transfer.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        transactionRepository.save(transfer);
        assertThatThrownBy(() -> splits.save(userId, transfer.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person(PRIYA)))))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_PLAIN));
    }

    @Test
    void anotherUsersBillOrPartIsNotFound() {
        Transaction bill = dinner(900);
        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null, List.of(person(RAHUL))));
        UUID other = userId;
        setUp();
        UUID part = s.parts().getFirst().partId();
        assertThatThrownBy(() -> splits.split(userId, bill.getId()))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.TXN_NOT_FOUND));
        assertThatThrownBy(() -> splits.letGo(userId, part))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.TXN_NOT_FOUND));
        assertThat(owes(RAHUL)).isEqualByComparingTo("0");
        userId = other;
        assertThat(owes(RAHUL)).isEqualByComparingTo("450");
    }

    @Test
    void thePaymentRowAndThePersonPageShowTheSplit() {
        Transaction bill = dinner(3000);
        assertThat(people.paymentPeople(userId, bill.getId()).canSplit()).isTrue();
        PeopleDtos.SplitDto s = splits.save(userId, bill.getId(),
                new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null, List.of(amount(RAHUL, "1200"))));
        Transaction credit = txn(Transaction.Type.INCOME, 1200, RAHUL, null, 4);
        splits.pay(userId, partOf(s, RAHUL).partId(), new PeopleDtos.PartPaymentRequest(credit.getId(), null));

        assertThat(people.paymentPeople(userId, bill.getId()).splitTotal()).isEqualByComparingTo("1200");
        assertThat(people.paymentPeople(userId, credit.getId()).shared()).isEqualByComparingTo("1200");
        assertThat(people.person(userId, RAHUL).timeline())
                .filteredOn(i -> bill.getId().equals(i.splitBillId()))
                .extracting(PeopleDtos.TimelineItem::kind).containsExactly("LENT", "PAID_BACK");
    }
}
