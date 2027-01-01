package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.ReportDto;
import com.finora.entity.Account;
import com.finora.entity.BillSplit;
import com.finora.entity.Category;
import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.ReportService;
import com.finora.util.CounterpartyType;
import com.finora.util.UserZone;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * "With people" in Reports (people spec Part 14), at value level. Two users hold the same bank rows; one
 * answered every kind of money with people, the other nothing. The section's lines are exactly the gap
 * between their figures: spending by "not your spending", income plus money not yet named by "came back".
 * All names and amounts are invented.
 */
class WithPeopleReportIT extends AbstractIntegrationTest {

    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private PeopleService people;
    @Autowired private BillSplitService splits;
    @Autowired private ReportService reports;
    @Autowired private com.finora.inflow.InflowKindService inflowKinds;
    @Autowired private com.finora.transactions.TransactionService transactionService;

    private static final String FLATMATE = "vpa:flatmate.rahul";
    private static final String FRIEND = "vpa:friend.kabir";
    private static final String PRIYA = "vpa:priya.test";
    private static final String MEERA = "vpa:meera.test";
    private static final String DEV = "vpa:dev.test";
    private static final String OFFICE = "name:acme tech";

    private final YearMonth month = YearMonth.now(UserZone.DEFAULT).minusMonths(1);

    private record Seeded(UUID userId, Map<String, Transaction> rows) {}

    private Seeded seed() {
        User u = new User();
        u.setEmail("with-people-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("With People User");
        u.setPhoneVerified(true);
        UUID userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Sample Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(500000));
        UUID accountId = accountRepository.save(a).getId();
        Category salaryCategory = new Category();
        salaryCategory.setUserId(userId);
        salaryCategory.setName("Salary");
        UUID salaryId = categoryRepository.save(salaryCategory).getId();
        Map<String, Transaction> rows = new HashMap<>();
        rows.put("rent", txn(userId, accountId, Transaction.Type.EXPENSE, 30000, "vpa:owner.test", CounterpartyType.PERSON, null, 1));
        rows.put("rentShare", txn(userId, accountId, Transaction.Type.INCOME, 9000, FLATMATE, CounterpartyType.PERSON, null, 4));
        rows.put("lent", txn(userId, accountId, Transaction.Type.EXPENSE, 1000, FRIEND, CounterpartyType.PERSON, null, 3));
        rows.put("back", txn(userId, accountId, Transaction.Type.INCOME, 400, FRIEND, CounterpartyType.PERSON, null, 10));
        rows.put("dinner", txn(userId, accountId, Transaction.Type.EXPENSE, 3000, "vpa:cafe.test", CounterpartyType.BUSINESS, null, 2));
        rows.put("fromPriya", txn(userId, accountId, Transaction.Type.INCOME, 700, PRIYA, CounterpartyType.PERSON, null, 6));
        rows.put("taxi", txn(userId, accountId, Transaction.Type.EXPENSE, 2400, "vpa:cabs.test", CounterpartyType.BUSINESS, null, 4));
        rows.put("salary", txn(userId, accountId, Transaction.Type.INCOME, 80000, OFFICE, CounterpartyType.BUSINESS, salaryId, 28));
        rows.put("borrowed", txn(userId, accountId, Transaction.Type.INCOME, 2500, DEV, CounterpartyType.PERSON, null, 8));
        rows.put("repaid", txn(userId, accountId, Transaction.Type.EXPENSE, 1000, DEV, CounterpartyType.PERSON, null, 25));
        rows.put("groceries", txn(userId, accountId, Transaction.Type.EXPENSE, 1800, "vpa:grocer.test", CounterpartyType.BUSINESS, null, 12));
        return new Seeded(userId, rows);
    }

    private Transaction txn(UUID userId, UUID accountId, Transaction.Type type, int amount, String key, CounterpartyType kind,
                            UUID categoryId, int day) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(month.atDay(day));
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(kind);
        t.setCategoryId(categoryId);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    /** Every kind of answer, on the rows {@link #seed} made. Returns the dinner split. */
    private PeopleDtos.SplitDto answerEverything(Seeded s) {
        UUID u = s.userId();
        Map<String, Transaction> r = s.rows();
        people.link(u, new PeopleDtos.LinkShareRequest(r.get("rentShare").getId(), r.get("rent").getId(), new BigDecimal("7500")));
        people.addEntry(u, new PeopleDtos.EntryRequest(r.get("lent").getId(), LoanEntry.Direction.LENT));
        people.addEntry(u, new PeopleDtos.EntryRequest(r.get("back").getId(), LoanEntry.Direction.PAID_BACK));
        people.settle(u, new PeopleDtos.SettleRequest(FRIEND, PeopleDtos.SettleHow.LET_GO));
        PeopleDtos.SplitDto dinner = splits.save(u, r.get("dinner").getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 1,
                List.of(new PeopleDtos.PartRequest(null, PRIYA, null, null, 1), new PeopleDtos.PartRequest(null, null, "Meera Test", null, 1))));
        UUID priyaPart = dinner.parts().stream().filter(p -> PRIYA.equals(p.personKey())).findFirst().orElseThrow().partId();
        splits.pay(u, priyaPart, new PeopleDtos.PartPaymentRequest(r.get("fromPriya").getId(), new BigDecimal("700")));
        PeopleDtos.SplitDto taxi = splits.save(u, r.get("taxi").getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 0,
                List.of(new PeopleDtos.PartRequest(null, OFFICE, null, null, 1)), null, true));
        splits.pay(u, taxi.parts().get(0).partId(), new PeopleDtos.PartPaymentRequest(r.get("salary").getId(), new BigDecimal("2400")));
        people.addEntry(u, new PeopleDtos.EntryRequest(r.get("borrowed").getId(), LoanEntry.Direction.BORROWED));
        people.addEntry(u, new PeopleDtos.EntryRequest(r.get("repaid").getId(), LoanEntry.Direction.REPAID));
        return dinner;
    }

    private static BigDecimal sum(List<ReportDto.PeopleLine> lines) {
        return lines.stream().map(ReportDto.PeopleLine::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private static Map<String, BigDecimal> byKind(List<ReportDto.PeopleLine> lines) {
        Map<String, BigDecimal> out = new java.util.LinkedHashMap<>();
        for (ReportDto.PeopleLine l : lines) out.put(l.kind(), l.amount());
        return out;
    }

    @Test
    void theLinesAreExactlyTheGapBetweenTheFiguresWithAndWithoutPeople() {
        Seeded plain = seed();
        Seeded answered = seed();
        answerEverything(answered);

        ReportDto without = reports.forMonth(plain.userId(), month.toString());
        ReportDto with = reports.forMonth(answered.userId(), month.toString());

        assertThat(without.withPeople()).isNull();
        ReportDto.WithPeople section = with.withPeople();
        assertThat(section).isNotNull();

        // Not your spending, dated by the bill.
        assertThat(byKind(section.notSpending()).keySet())
                .containsExactly("LENT", "REPAID", "SHARE_OF_BILL", "SPLIT_SETTLED", "SPLIT_OWED", "OFFICE_PART");
        assertThat(byKind(section.notSpending())).satisfies(m -> {
            assertThat(m.get("LENT")).isEqualByComparingTo("400");
            assertThat(m.get("REPAID")).isEqualByComparingTo("1000");
            assertThat(m.get("SHARE_OF_BILL")).isEqualByComparingTo("7500");
            assertThat(m.get("SPLIT_SETTLED")).isEqualByComparingTo("700");
            assertThat(m.get("SPLIT_OWED")).isEqualByComparingTo("1300");
            assertThat(m.get("OFFICE_PART")).isEqualByComparingTo("2400");
        });
        // Came back from people, dated by the money.
        assertThat(byKind(section.cameBack()).keySet())
                .containsExactly("PAID_BACK", "PART_PAID", "SHARE_RECEIVED", "OFFICE_PAID", "BORROWED", "NOT_ANSWERED");
        assertThat(byKind(section.cameBack())).satisfies(m -> {
            assertThat(m.get("PAID_BACK")).isEqualByComparingTo("400");
            assertThat(m.get("PART_PAID")).isEqualByComparingTo("700");
            assertThat(m.get("SHARE_RECEIVED")).isEqualByComparingTo("7500");
            assertThat(m.get("OFFICE_PAID")).isEqualByComparingTo("2400");
            assertThat(m.get("BORROWED")).isEqualByComparingTo("2500");
            assertThat(m.get("NOT_ANSWERED")).isEqualByComparingTo("1500");
        });
        assertThat(section.letGo().amount()).isEqualByComparingTo("600");
        assertThat(section.letGo().items()).singleElement()
                .satisfies(i -> assertThat(i.txnId()).isEqualTo(answered.rows().get("lent").getId()));

        // The tie-out the spec asks for.
        assertThat(without.expense().subtract(with.expense())).isEqualByComparingTo(sum(section.notSpending()));
        assertThat(without.income().add(without.unresolvedInflow()).subtract(with.income().add(with.unresolvedInflow())))
                .isEqualByComparingTo(sum(section.cameBack()));
        // And the figures themselves: 39200 of payments out, 13300 not the user's; 92600 in, 15000 back from people.
        assertThat(without.expense()).isEqualByComparingTo("39200");
        assertThat(with.expense()).isEqualByComparingTo("25900");
        assertThat(with.income().add(with.unresolvedInflow())).isEqualByComparingTo("77600");
    }

    @Test
    void eachLinesPaymentsAddUpToItAndNameThePersonOrPayee() {
        Seeded s = seed();
        answerEverything(s);
        ReportDto.WithPeople section = reports.forMonth(s.userId(), month.toString()).withPeople();
        for (ReportDto.PeopleLine line : section.notSpending()) {
            assertThat(line.items().stream().map(ReportDto.PeopleItem::amount).reduce(BigDecimal.ZERO, BigDecimal::add))
                    .as(line.kind()).isEqualByComparingTo(line.amount());
            assertThat(line.items()).allSatisfy(i -> assertThat(i.date()).isBetween(month.atDay(1), month.atEndOfMonth()));
        }
        ReportDto.PeopleLine owed = section.notSpending().stream().filter(l -> l.kind().equals("SPLIT_OWED")).findFirst().orElseThrow();
        assertThat(owed.items()).singleElement().satisfies(i -> {
            assertThat(i.txnId()).isEqualTo(s.rows().get("dinner").getId());
            assertThat(i.label()).isNotBlank();
        });
    }

    @Test
    void moneyThatComesNextMonthIsNextMonthsAndLowersWhatThisMonthStillShowsOwed() {
        Seeded s = seed();
        PeopleDtos.SplitDto dinner = answerEverything(s);
        UUID meeraPart = dinner.parts().stream().filter(p -> !PRIYA.equals(p.personKey())).findFirst().orElseThrow().partId();
        Transaction late = new Transaction();
        late.setUserId(s.userId());
        late.setAccountId(s.rows().get("dinner").getAccountId());
        late.setTxnType(Transaction.Type.INCOME);
        late.setAmount(new BigDecimal("1000"));
        late.setTxnDate(YearMonth.now(UserZone.DEFAULT).atDay(1));
        late.setDescription("UPI " + MEERA);
        late.setCounterpartyKey(MEERA);
        late.setCounterpartyType(CounterpartyType.PERSON);
        late.setSource(Transaction.Source.MANUAL);
        late = transactionRepository.save(late);
        splits.pay(s.userId(), meeraPart, new PeopleDtos.PartPaymentRequest(late.getId(), new BigDecimal("1000")));

        ReportDto.WithPeople last = reports.forMonth(s.userId(), month.toString()).withPeople();
        assertThat(byKind(last.notSpending()).get("SPLIT_SETTLED")).isEqualByComparingTo("1700");
        assertThat(byKind(last.notSpending()).get("SPLIT_OWED")).isEqualByComparingTo("300");
        assertThat(byKind(last.cameBack()).get("PART_PAID")).isEqualByComparingTo("700");

        ReportDto.WithPeople now = reports.forMonth(s.userId(), YearMonth.now(UserZone.DEFAULT).toString()).withPeople();
        assertThat(now.notSpending()).isEmpty();
        assertThat(byKind(now.cameBack())).containsOnlyKeys("PART_PAID");
        assertThat(byKind(now.cameBack()).get("PART_PAID")).isEqualByComparingTo("1000");
    }

    /** The two answers that act on their own: a monthly share rule and "always paid back" for a sender. */
    private Seeded seedRules() {
        Seeded s = seed();
        Category rentCategory = new Category();
        rentCategory.setUserId(s.userId());
        rentCategory.setName("Rent");
        UUID rentId = categoryRepository.save(rentCategory).getId();
        Transaction rent = s.rows().get("rent");
        rent.setCategoryId(rentId);
        transactionRepository.save(rent);
        s.rows().put("kabir", txn(s.userId(), rent.getAccountId(), Transaction.Type.INCOME, 500, "vpa:kabir.test",
                CounterpartyType.PERSON, null, 15));
        return s;
    }

    @Test
    void aShareRuleAndAnAlwaysPaidBackSenderAreTheGapBetweenTheFiguresToo() {
        Seeded plain = seedRules();
        Seeded answered = seedRules();
        UUID u = answered.userId();
        people.addSplitRule(u, new PeopleDtos.SplitRuleRequest(answered.rows().get("rentShare").getId(), answered.rows().get("rent").getId()));
        UUID paidBack = inflowKinds.list(u).stream().filter(k -> "PAID_BACK".equals(k.builtIn())).findFirst().orElseThrow().id();
        inflowKinds.setChoice(u, answered.rows().get("kabir").getId(),
                new com.finora.inflow.InflowDtos.SetChoiceRequest(paidBack, com.finora.service.InflowChoices.Scope.SENDER));

        ReportDto without = reports.forMonth(plain.userId(), month.toString());
        ReportDto with = reports.forMonth(u, month.toString());
        ReportDto.WithPeople section = with.withPeople();
        assertThat(section).isNotNull();
        assertThat(byKind(section.notSpending())).containsOnlyKeys("SHARE_OF_BILL");
        assertThat(byKind(section.cameBack())).containsKeys("SHARE_RECEIVED", "PAID_BACK");
        assertThat(byKind(section.cameBack()).get("PAID_BACK")).isEqualByComparingTo("500");
        assertThat(without.expense().subtract(with.expense())).isEqualByComparingTo(sum(section.notSpending()));
        assertThat(without.income().add(without.unresolvedInflow()).subtract(with.income().add(with.unresolvedInflow())))
                .isEqualByComparingTo(sum(section.cameBack()));
    }

    @Test
    void aPaymentTheUserSaidIsSomeonesIsNamedByThemAndOpensByThatName() {
        Seeded s = seed();
        UUID u = s.userId();
        Transaction made = txn(u, s.rows().get("rent").getAccountId(), Transaction.Type.INCOME, 600, null,
                CounterpartyType.PERSON, null, 16);
        made.setDescription("UPI/CR/445566/NA");
        Transaction unclear = transactionRepository.save(made);
        people.choosePerson(u, unclear.getId(), new PeopleDtos.ChoosePersonRequest(null, "Meera Test"));
        people.addEntry(u, new PeopleDtos.EntryRequest(unclear.getId(), LoanEntry.Direction.BORROWED));

        ReportDto.WithPeople section = reports.forMonth(u, month.toString()).withPeople();
        ReportDto.PeopleItem item = section.cameBack().stream().filter(l -> l.kind().equals("BORROWED"))
                .flatMap(l -> l.items().stream()).filter(i -> unclear.getId().equals(i.txnId())).findFirst().orElseThrow();
        assertThat(item.label()).isEqualTo("Meera Test");

        // A tap opens Transactions searched by the item's name on its day: it must find this payment.
        var found = transactionService.search(u, new com.finora.transactions.TransactionDto.FilterRequest(null, null, null, null,
                item.date(), item.date(), null, null, item.label(), 0, 20, null, null, null, null));
        assertThat(found.content()).extracting(com.finora.transactions.TransactionDto::id).contains(unclear.getId());
    }

    @Test
    void cashSettledIsListedInTheMonthItWasMarkedAndChangesNoFigure() {
        Seeded s = seed();
        UUID u = s.userId();
        people.addEntry(u, new PeopleDtos.EntryRequest(s.rows().get("lent").getId(), LoanEntry.Direction.LENT));
        ReportDto before = reports.forMonth(u, YearMonth.now(UserZone.DEFAULT).toString());
        people.settle(u, new PeopleDtos.SettleRequest(FRIEND, PeopleDtos.SettleHow.CASH));

        ReportDto after = reports.forMonth(u, YearMonth.now(UserZone.DEFAULT).toString());
        assertThat(after.withPeople().settledInCash().amount()).isEqualByComparingTo("1000");
        assertThat(after.withPeople().settledInCash().items()).singleElement().satisfies(i -> {
            assertThat(i.txnId()).isNull();
            assertThat(i.fromUser()).isFalse();
            assertThat(i.date()).isEqualTo(LocalDate.now(UserZone.DEFAULT));
            assertThat(i.label()).isNotEqualTo("Unknown");
        });
        assertThat(after.expense()).isEqualByComparingTo(before.expense());
        assertThat(after.income()).isEqualByComparingTo(before.income());
    }
}
