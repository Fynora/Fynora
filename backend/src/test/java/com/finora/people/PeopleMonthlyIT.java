package com.finora.people;

import com.finora.AbstractIntegrationTest;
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
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * People Part 17 PR 3: the month summary the email shows. Every figure is People's own (the person page
 * timeline, the balances list, waiting reimbursements); family left out. Invented people and amounts.
 */
class PeopleMonthlyIT extends AbstractIntegrationTest {

    @Autowired private PeopleService people;
    @Autowired private BillSplitService splits;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private JdbcTemplate jdbc;

    private static final String ASHA = "vpa:asha.verma.test";
    private static final String RAVI = "vpa:ravi.menon.test";
    private static final String ACME = "name:acme widgets";
    private final LocalDate today = LocalDate.now(com.finora.util.UserZone.DEFAULT);
    private final LocalDate longAgo = today.minusYears(1);

    private UUID userId;
    private UUID accountId;
    private Category travel;

    @BeforeEach
    void setUp() {
        newUser();
    }

    private void newUser() {
        User u = new User();
        u.setEmail("monthly-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Monthly User");
        userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Monthly Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        travel = new Category();
        travel.setUserId(userId);
        travel.setName("Travel");
        travel = categoryRepository.save(travel);
    }

    private Transaction txn(Transaction.Type type, int amount, String key, LocalDate day) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(day);
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private PeopleDtos.EntryDto lent(String key, int amount, LocalDate day, LocalDate due) {
        Transaction t = txn(Transaction.Type.EXPENSE, amount, key, day);
        PeopleDtos.EntryDto e = people.addEntry(userId, new PeopleDtos.EntryRequest(t.getId(), LoanEntry.Direction.LENT));
        return due == null ? e : people.setEntryDueDate(userId, e.id(), due);
    }

    private UUID reimbursable(LocalDate billDay) {
        // The employer is someone the user's bank shows: their salary comes from them.
        Transaction salary = txn(Transaction.Type.INCOME, 80000, ACME, billDay.minusDays(20));
        salary.setCounterpartyType(CounterpartyType.BUSINESS);
        transactionRepository.save(salary);
        Transaction taxi = txn(Transaction.Type.EXPENSE, 2400, "vpa:cabs.test", billDay);
        taxi.setCounterpartyType(CounterpartyType.BUSINESS);
        taxi.setCategoryId(travel.getId());
        transactionRepository.save(taxi);
        return splits.save(userId, taxi.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 0,
                List.of(new PeopleDtos.PartRequest(null, ACME, null, null, 1)), null, true)).parts().get(0).partId();
    }

    private static final String KIRAN = "vpa:kiran.rao.test";
    private static final String ASHA_TWO = "vpa:asha.two.test";
    private final java.time.YearMonth last = java.time.YearMonth.from(today).minusMonths(1);
    private final java.time.YearMonth thisMonth = java.time.YearMonth.from(today);

    private LocalDate inLast(int day) { return last.atDay(day); }

    private PeopleMonthly summary(java.time.YearMonth month) { return people.monthlySummary(userId, month, today); }

    private void paidBack(String key, int amount, LocalDate day) {
        Transaction in = txn(Transaction.Type.INCOME, amount, key, day);
        people.addEntry(userId, new PeopleDtos.EntryRequest(in.getId(), LoanEntry.Direction.PAID_BACK));
    }

    private void borrowed(String key, int amount, LocalDate day) {
        Transaction in = txn(Transaction.Type.INCOME, amount, key, day);
        people.addEntry(userId, new PeopleDtos.EntryRequest(in.getId(), LoanEntry.Direction.BORROWED));
    }

    private static List<String> rows(PeopleMonthly s) {
        return s.lastMonth().stream().map(r -> r.personKey() + " " + r.kind() + " " + r.amount().stripTrailingZeros().toPlainString()).toList();
    }

    @Test
    void lastMonthRowsMatchThePersonPage() {
        lent(ASHA, 1000, inLast(5), null);
        paidBack(ASHA, 400, inLast(20));
        lent(ASHA, 700, last.minusMonths(1).atDay(10), null);

        PeopleMonthly s = summary(last);

        assertThat(rows(s)).containsExactly(ASHA + " YOU_LENT 1000", ASHA + " CAME_BACK 400");
        String label = people.people(userId).stream().filter(p -> p.personKey().equals(ASHA)).findFirst().orElseThrow().label();
        assertThat(s.lastMonth()).allSatisfy(r -> assertThat(r.name()).isEqualTo(label));
        assertThat(s.month()).isEqualTo(last);
    }

    @Test
    void cashSettledGoesByWhoPaid() {
        lent(ASHA, 500, today, null);
        people.settle(userId, new PeopleDtos.SettleRequest(ASHA, PeopleDtos.SettleHow.CASH));
        borrowed(RAVI, 300, today);
        people.settle(userId, new PeopleDtos.SettleRequest(RAVI, PeopleDtos.SettleHow.CASH));

        assertThat(rows(summary(thisMonth))).containsExactlyInAnyOrder(
                ASHA + " YOU_LENT 500", ASHA + " CAME_BACK 500", RAVI + " YOU_BORROWED 300", RAVI + " YOU_PAID_BACK 300");
    }

    @Test
    void stillOpenMatchesBalances() {
        lent(ASHA, 1000, today.minusDays(20), today.minusDays(3));
        borrowed(RAVI, 300, today.minusDays(9));
        lent(KIRAN, 200, today.minusDays(9), null);
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(KIRAN, true));

        PeopleMonthly s = summary(last);

        assertThat(s.owedToYou()).singleElement().satisfies(r -> {
            assertThat(r.personKey()).isEqualTo(ASHA);
            assertThat(r.amount()).isEqualByComparingTo("1000");
            assertThat(r.passedDue()).isEqualTo(today.minusDays(3));
        });
        assertThat(s.owedToYouTotal()).isEqualByComparingTo("1000");
        assertThat(s.youOwe()).singleElement().satisfies(r -> {
            assertThat(r.personKey()).isEqualTo(RAVI);
            assertThat(r.amount()).isEqualByComparingTo("300");
            assertThat(r.passedDue()).isNull();
            assertThat(r.since()).isEqualTo(today.minusDays(9));
        });
        assertThat(s.youOweTotal()).isEqualByComparingTo("300");
        for (PeopleDtos.PersonDto p : people.people(userId)) {
            if (p.family()) continue;
            List<PeopleMonthly.OpenRow> side = p.owedToUser().signum() > 0 ? s.owedToYou() : s.youOwe();
            assertThat(side).anySatisfy(r -> {
                assertThat(r.personKey()).isEqualTo(p.personKey());
                assertThat(r.amount()).isEqualByComparingTo(p.owedToUser().abs());
                assertThat(r.name()).isEqualTo(p.label());
            });
        }
    }

    @Test
    void oldBalancesShown() {
        lent(ASHA, 900, longAgo, null);

        assertThat(summary(last).owedToYou()).singleElement().satisfies(r -> {
            assertThat(r.since()).isEqualTo(longAgo);
            assertThat(r.passedDue()).isNull();
        });
    }

    @Test
    void familyLeftOut() {
        lent(KIRAN, 600, inLast(4), null);
        paidBack(KIRAN, 100, inLast(9));
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(KIRAN, true));

        assertThat(summary(last).isEmpty()).isTrue();
    }

    @Test
    void joinedSpellingsAreOneRow() {
        lent(ASHA, 1000, inLast(3), null);
        lent(ASHA_TWO, 500, inLast(6), null);
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, ?, ?)", userId, ASHA_TWO, ASHA);

        PeopleMonthly s = summary(last);

        assertThat(rows(s)).containsExactly(ASHA + " YOU_LENT 1500");
        assertThat(s.owedToYou()).singleElement().satisfies(r -> {
            assertThat(r.personKey()).isEqualTo(ASHA);
            assertThat(r.amount()).isEqualByComparingTo("1500");
        });
    }

    /** An office bill is not money lent: it shows as a reimbursement still waiting, not under Last month. */
    @Test
    void waitingReimbursementsListed() {
        reimbursable(inLast(3));

        PeopleMonthly s = summary(last);

        assertThat(s.lastMonth()).isEmpty();
        assertThat(s.owedToYou()).isEmpty();
        assertThat(s.reimbursements()).singleElement().satisfies(r -> {
            assertThat(r.billDate()).isEqualTo(inLast(3));
            assertThat(r.left()).isEqualByComparingTo("2400");
            assertThat(r.employerName()).isNotBlank();
        });
        assertThat(s.reimbursementsTotal()).isEqualByComparingTo("2400");
    }

    @Test
    void letGoNotListed() {
        lent(ASHA, 800, today, null);
        people.settle(userId, new PeopleDtos.SettleRequest(ASHA, PeopleDtos.SettleHow.LET_GO));

        PeopleMonthly s = summary(thisMonth);

        assertThat(rows(s)).containsExactly(ASHA + " YOU_LENT 800");
        assertThat(s.owedToYou()).isEmpty();
    }

    @Test
    void nothingAtAll() {
        assertThat(summary(last).isEmpty()).isTrue();
    }

    @Test
    void otherUsersDataAbsent() {
        lent(ASHA, 1000, inLast(5), null);
        newUser();

        assertThat(summary(last).isEmpty()).isTrue();
    }
}
