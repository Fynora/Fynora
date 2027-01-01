package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.budgets.BudgetDto;
import com.finora.budgets.BudgetService;
import com.finora.dto.ReportDto;
import com.finora.entity.Account;
import com.finora.entity.BillSplit;
import com.finora.entity.Category;
import com.finora.entity.Event;
import com.finora.entity.EventOtherBill;
import com.finora.entity.EventOtherBillPart;
import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.EventOtherBillPartRepository;
import com.finora.repository.EventOtherBillRepository;
import com.finora.repository.EventRepository;
import com.finora.repository.LoanEntryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.DashboardService;
import com.finora.service.ReportService;
import com.finora.util.CounterpartyType;
import com.finora.util.UserZone;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Part 16 D5: the user's part of a bill a friend paid is spending in that bill's category, in the month it
 *  was covered -- and never a payment in any list, since no bank row carries it. */
class FriendBillReportsIT extends AbstractIntegrationTest {

    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private LoanEntryRepository loanEntries;
    @Autowired private EventRepository events;
    @Autowired private EventOtherBillRepository otherBills;
    @Autowired private EventOtherBillPartRepository otherParts;
    @Autowired private ReportService reportService;
    @Autowired private BudgetService budgetService;
    @Autowired private DashboardService dashboardService;
    @Autowired private com.finora.service.InsightsService insightsService;
    @Autowired private com.finora.service.CategoryService categoryService;

    private static final String PRIYA = "vpa:priya.sample";
    private UUID userId;
    private UUID accountId;
    private Category dining;
    private Category transfers;
    private Event trip;
    /** Last month: every day of it is in the past, whatever day the test runs. */
    private final YearMonth month = YearMonth.now(UserZone.DEFAULT).minusMonths(1);

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("friend-bill-reports-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Friend Bill Reports User");
        userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Sample Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        dining = category("Sample Dining");
        transfers = category("Sample Transfers");
        trip = events.save(new Event(userId, "Sample trip", null, null));
    }

    private Category category(String name) {
        Category c = new Category();
        c.setUserId(userId);
        c.setName(name);
        return categoryRepository.save(c);
    }

    private Transaction debit(int amount, LocalDate date, String key, UUID categoryId, CounterpartyType type) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(date);
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(type);
        t.setCategoryId(categoryId);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private void friendDinner(LocalDate date, int userPart) {
        EventOtherBill b = otherBills.save(new EventOtherBill(trip.getId(), userId, PRIYA, date,
                BigDecimal.valueOf(userPart * 3L), "Sample dinner", dining.getId(), BillSplit.Mode.EQUAL, null));
        otherParts.save(new EventOtherBillPart(b.getId(), userId, null, 0, BigDecimal.valueOf(userPart), null));
    }

    private void repaid(Transaction t) {
        loanEntries.save(new LoanEntry(userId, PRIYA, t.getId(), LoanEntry.Direction.REPAID, t.getAmount()));
    }

    private void cashToPriya(int amount, LocalDate day) {
        LoanEntry e = new LoanEntry(userId, PRIYA, null, LoanEntry.Direction.CASH_SETTLED, BigDecimal.valueOf(amount));
        e.setCashFromUser(true);
        ReflectionTestUtils.setField(e, "createdAt", day.atTime(12, 0).atZone(UserZone.DEFAULT).toInstant());
        loanEntries.save(e);
    }

    private static BigDecimal categoryAmount(ReportDto r, String name) {
        return r.categories().stream().filter(c -> c.category().equals(name)).map(ReportDto.CategoryAmount::amount)
                .findFirst().orElse(BigDecimal.ZERO);
    }

    @Test
    void repaidLandsInBillCategory() {
        friendDinner(month.atDay(6), 2000);
        repaid(debit(2000, month.atDay(10), PRIYA, transfers.getId(), CounterpartyType.PERSON));

        ReportDto r = reportService.forMonth(userId, month.toString());

        assertThat(r.expense()).isEqualByComparingTo("2000");
        assertThat(categoryAmount(r, "Sample Dining")).isEqualByComparingTo("2000");
        assertThat(categoryAmount(r, "Sample Transfers")).isEqualByComparingTo("0");
    }

    @Test
    void onlyLedgerSpendingMonth() {
        YearMonth earlier = month.minusMonths(1);
        friendDinner(earlier.atDay(6), 2000);
        cashToPriya(2000, month.atDay(11));

        ReportDto r = reportService.forMonth(userId, month.toString());

        assertThat(r.expense()).isEqualByComparingTo("2000");
        assertThat(categoryAmount(r, "Sample Dining")).isEqualByComparingTo("2000");
        assertThat(reportService.forMonth(userId, earlier.toString()).expense()).isEqualByComparingTo("0");
        assertThat(reportService.availableMonths(userId)).contains(month.toString());
    }

    @Test
    void budgetsSeeIt() {
        YearMonth now = YearMonth.now(UserZone.DEFAULT);
        friendDinner(now.atDay(1), 2000);
        repaid(debit(2000, now.atDay(1), PRIYA, transfers.getId(), CounterpartyType.PERSON));
        budgetService.upsert(userId, new BudgetDto.UpsertRequest("Sample Dining", BigDecimal.valueOf(5000)));

        assertThat(budgetService.listForUser(userId)).singleElement()
                .satisfies(b -> assertThat(b.spentThisMonth()).isEqualByComparingTo("2000"));
    }

    @Test
    void dashboardCountsIt() {
        friendDinner(month.atDay(6), 2000);
        repaid(debit(2000, month.atDay(10), PRIYA, transfers.getId(), CounterpartyType.PERSON));
        debit(300, month.atDay(12), "vpa:sample.grocer", dining.getId(), CounterpartyType.BUSINESS);

        var summary = dashboardService.summarize(userId);

        assertThat(summary.reportingMonth()).isEqualTo(month.toString());
        assertThat(summary.monthlyExpense()).isEqualByComparingTo("2300");
    }

    @Test
    void ledgerRowsNeverListed() {
        friendDinner(month.atDay(6), 2000);
        repaid(debit(2000, month.atDay(10), PRIYA, transfers.getId(), CounterpartyType.PERSON));
        Transaction groceries = debit(300, month.atDay(12), "vpa:sample.grocer", dining.getId(), CounterpartyType.BUSINESS);

        ReportDto r = reportService.forMonth(userId, month.toString());

        assertThat(r.expense()).isEqualByComparingTo("2300");
        assertThat(r.biggestSpends()).extracting(ReportDto.BiggestSpend::id).containsExactly(groceries.getId());
        // How it was paid describes bank payments only.
        assertThat(r.paymentMethods().stream().map(ReportDto.PaymentMethodAmount::amount)
                .reduce(BigDecimal.ZERO, BigDecimal::add)).isEqualByComparingTo("300");
    }

    @Test
    void whoYouPaidCountsThePerson() {
        // The user's money went to the friend who paid: a person, never "Not sure", which "Tell us who" could
        // not shrink -- there is no payment to ask about.
        friendDinner(month.atDay(6), 2000);
        repaid(debit(2000, month.atDay(10), PRIYA, transfers.getId(), CounterpartyType.PERSON));
        debit(300, month.atDay(12), "vpa:sample.grocer", dining.getId(), CounterpartyType.BUSINESS);

        ReportDto r = reportService.forMonth(userId, month.toString());

        assertThat(r.whoYouPaid()).extracting(ReportDto.WhoAmount::type).containsExactly("PERSON", "BUSINESS");
        assertThat(r.whoYouPaid().get(0).amount()).isEqualByComparingTo("2000");
    }

    @Test
    void insightsTopMerchantIsNeverAFriendsBill() {
        // A friend's bill is not a purchase from a merchant: its note must never be named as one.
        friendDinner(month.atDay(6), 2000);
        repaid(debit(2000, month.atDay(10), PRIYA, transfers.getId(), CounterpartyType.PERSON));
        Transaction grocer = debit(300, month.atDay(12), "vpa:sample.grocer", dining.getId(), CounterpartyType.BUSINESS);
        grocer.setMerchant("Sample Grocer");
        transactionRepository.save(grocer);

        var insights = insightsService.build(userId, month.toString());

        assertThat(insights.topMerchant()).isNotNull();
        assertThat(insights.topMerchant().name()).isEqualTo("Sample Grocer");
        assertThat(insights.topMerchant().amount()).isEqualByComparingTo("300");
    }

    @Test
    void deletingACategoryMovesItsFriendBills() {
        // Like its bank payments, a friend's bill moves to the category the user picks -- never to Uncategorized.
        friendDinner(month.atDay(6), 2000);
        repaid(debit(2000, month.atDay(10), PRIYA, transfers.getId(), CounterpartyType.PERSON));
        Category food = category("Sample Food");

        categoryService.delete(userId, dining.getId(), food.getId());

        assertThat(otherBills.findByUserId(userId)).singleElement()
                .satisfies(b -> assertThat(b.getCategoryId()).isEqualTo(food.getId()));
        assertThat(categoryAmount(reportService.forMonth(userId, month.toString()), "Sample Food")).isEqualByComparingTo("2000");
    }

    @Test
    void aCategoryOnlyAFriendBillUsesIsInUse() {
        // With no bank payment in it, a friend's bill still uses it: the user is asked where to move it.
        friendDinner(month.atDay(6), 2000);

        assertThatThrownBy(() -> categoryService.delete(userId, dining.getId(), null))
                .isInstanceOf(com.finora.exception.ApiException.class)
                .hasMessageContaining("in use");
        assertThat(categoryRepository.findById(dining.getId())).isPresent();
    }

    // ---- "With people" (Task 5): a line lists exactly the spending above, so the section still ties.

    @Test
    void friendBillLineListsCover() {
        friendDinner(month.atDay(6), 2000);
        repaid(debit(2000, month.atDay(10), PRIYA, transfers.getId(), CounterpartyType.PERSON));

        ReportDto.WithPeople section = reportService.forMonth(userId, month.toString()).withPeople();

        assertThat(section.friendBills().kind()).isEqualTo("FRIEND_BILL");
        assertThat(section.friendBills().amount()).isEqualByComparingTo("2000");
        assertThat(section.friendBills().items()).singleElement().satisfies(i -> {
            assertThat(i.txnId()).isNull();
            assertThat(i.date()).isEqualTo(month.atDay(10));
            assertThat(i.label()).endsWith(": Sample dinner");
            assertThat(i.amount()).isEqualByComparingTo("2000");
            // Which category it counts in, so an app can say so where that category's payments are listed.
            assertThat(i.categoryId()).isEqualTo(dining.getId());
        });
    }

    @Test
    void coveredMonthTies() {
        YearMonth earlier = month.minusMonths(1);
        Transaction lent = debit(5000, earlier.atDay(20), PRIYA, transfers.getId(), CounterpartyType.PERSON);
        loanEntries.save(new LoanEntry(userId, PRIYA, lent.getId(), LoanEntry.Direction.LENT, lent.getAmount()));
        friendDinner(month.atDay(6), 2000);

        ReportDto r = reportService.forMonth(userId, month.toString());
        // No bank spending this month, nothing taken off it, and the covered dinner part on top.
        BigDecimal base = BigDecimal.ZERO;
        BigDecimal taken = r.withPeople().notSpending().stream().map(ReportDto.PeopleLine::amount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        assertThat(r.withPeople().friendBills().amount()).isEqualByComparingTo("2000");
        assertThat(r.expense()).isEqualByComparingTo(base.subtract(taken).add(r.withPeople().friendBills().amount()));
        assertThat(r.expense()).isEqualByComparingTo("2000");
        // The month the money went out is unchanged: lent, so in no figure.
        assertThat(reportService.forMonth(userId, earlier.toString()).expense()).isEqualByComparingTo("0");
    }

    @Test
    void tieHoldsWithRepaid() {
        Transaction back = debit(2000, month.atDay(10), PRIYA, transfers.getId(), CounterpartyType.PERSON);
        debit(300, month.atDay(12), "vpa:sample.grocer", dining.getId(), CounterpartyType.BUSINESS);
        BigDecimal base = reportService.forMonth(userId, month.toString()).expense();
        friendDinner(month.atDay(6), 2000);
        repaid(back);

        ReportDto r = reportService.forMonth(userId, month.toString());
        BigDecimal taken = r.withPeople().notSpending().stream().map(ReportDto.PeopleLine::amount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);

        assertThat(base).isEqualByComparingTo("2300");
        assertThat(taken).isEqualByComparingTo("2000");
        assertThat(r.expense()).isEqualByComparingTo(base.subtract(taken).add(r.withPeople().friendBills().amount()));
    }
}
