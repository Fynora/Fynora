package com.finora.service;

import com.finora.AbstractIntegrationTest;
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
import com.finora.service.ReportService.CategoryLine;
import com.finora.service.ReportService.MonthSpend;
import com.finora.service.ReportService.PayeeLine;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

/**
 * Spending by month and category, read in one call, is what the Reports page shows for each of those
 * months: every test compares it with {@link ReportService#forMonth}, and also checks a figure worked
 * out by hand, so the two cannot be wrong together unnoticed.
 */
class ReportSpendByMonthIT extends AbstractIntegrationTest {

    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private LoanEntryRepository loanEntries;
    @Autowired private EventRepository events;
    @Autowired private EventOtherBillRepository otherBills;
    @Autowired private EventOtherBillPartRepository otherParts;
    @Autowired private ReportService reportService;

    private static final YearMonth AUG = YearMonth.of(2026, 8);
    private static final YearMonth SEP = YearMonth.of(2026, 9);
    private static final YearMonth OCT = YearMonth.of(2026, 10);
    private static final YearMonth NOV = YearMonth.of(2026, 11);

    private UUID userId;
    private UUID savings;
    private UUID groceries;
    private UUID transport;

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("spend-by-month-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Spend By Month User");
        userId = userRepository.save(u).getId();
        savings = account("Sample Savings", Account.Type.SAVINGS);
        groceries = category("Sample Groceries");
        transport = category("Sample Transport");
    }

    @Test
    void equalsReports_forAFullMonth() {
        buy("300.00", OCT.atDay(1), groceries, "Sample Grocer");
        buy("150.50", OCT.atDay(9), groceries, "Sample Grocer");
        buy("700.00", OCT.atDay(31), groceries, "Sample Bazaar");
        buy("90.00", OCT.atDay(12), transport, "Sample Metro");

        MonthSpend october = onlyMonth(OCT);

        assertSameAsReports(october);
        assertThat(october.spending()).isEqualByComparingTo("1240.50");
        assertThat(october.movedToInvestments()).isEqualByComparingTo("0");
        CategoryLine food = october.categories().get(0);
        assertThat(food.category()).isEqualTo("Sample Groceries");
        assertThat(food.payments()).isEqualTo(3);
        assertThat(food.payees()).extracting(PayeeLine::payee, p -> p.amount().toPlainString(), PayeeLine::payments)
                .containsExactly(tuple("Sample Bazaar", "700.00", 1), tuple("Sample Grocer", "450.50", 2));
    }

    @Test
    void equalsReports_whenARefundArrivesInALaterMonth() {
        Transaction bought = buy("1000.00", OCT.atDay(5), groceries, "Sample Grocer");
        Transaction back = row("400.00", Transaction.Type.INCOME, NOV.atDay(3), groceries, "Sample Grocer", savings);
        back.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        back.setRefundOfTransactionId(bought.getId());
        transactionRepository.save(back);

        List<MonthSpend> months = reportService.spendByMonth(userId, OCT, NOV);

        months.forEach(this::assertSameAsReports);
        assertThat(months.get(0).spending()).isEqualByComparingTo("600.00");
        assertThat(months.get(0).categories().get(0).payees().get(0).amount()).isEqualByComparingTo("600.00");
        assertThat(months.get(1).categories()).isEmpty();
    }

    @Test
    void aPurchaseRefundedInFullIsNotCountedAsAPayment() {
        Transaction bought = buy("1000.00", OCT.atDay(5), groceries, "Sample Bazaar");
        Transaction back = row("1000.00", Transaction.Type.INCOME, OCT.atDay(8), groceries, "Sample Bazaar", savings);
        back.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        back.setRefundOfTransactionId(bought.getId());
        transactionRepository.save(back);
        buy("200.00", OCT.atDay(9), groceries, "Sample Grocer");

        MonthSpend october = onlyMonth(OCT);

        assertSameAsReports(october);
        assertThat(october.categories().get(0).payments()).isEqualTo(1);
        assertThat(october.categories().get(0).payees()).extracting(PayeeLine::payee).containsExactly("Sample Grocer");
    }

    @Test
    void equalsReports_whenARefundIsNotLinked() {
        buy("1000.00", OCT.atDay(5), groceries, "Sample Grocer");
        unlinkedRefund("250.00", OCT.atDay(8), groceries);

        MonthSpend october = onlyMonth(OCT);

        assertSameAsReports(october);
        assertThat(october.spending()).isEqualByComparingTo("750.00");
        assertThat(october.categories().get(0).payments()).isEqualTo(1);
    }

    @Test
    void leavesOutACategoryWhoseRefundsExceedItsPurchases() {
        buy("500.00", OCT.atDay(5), groceries, "Sample Grocer");
        unlinkedRefund("700.00", OCT.atDay(8), groceries);
        buy("90.00", OCT.atDay(12), transport, "Sample Metro");

        MonthSpend october = onlyMonth(OCT);

        assertSameAsReports(october);
        assertThat(october.categories()).extracting(CategoryLine::category).containsExactly("Sample Transport");
        assertThat(october.spending()).isEqualByComparingTo("90.00");
    }

    @Test
    void equalsReports_withACardBillPayment() {
        UUID card = account("Sample Card", Account.Type.CREDIT_CARD);
        transactionRepository.save(row("800.00", Transaction.Type.EXPENSE, OCT.atDay(4), groceries, "Sample Grocer", card));
        Transaction bill = row("800.00", Transaction.Type.EXPENSE, OCT.atDay(20), null, "Sample Card Bill", savings);
        bill.setTransfer(true);
        bill.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        transactionRepository.save(bill);

        MonthSpend october = onlyMonth(OCT);

        assertSameAsReports(october);
        assertThat(october.spending()).isEqualByComparingTo("800.00");
    }

    @Test
    void keepsInvestmentsAsARowAndSaysHowMuch() {
        UUID investments = category("Sample Investments");
        Transaction sip = row("10000.00", Transaction.Type.EXPENSE, OCT.atDay(5), investments, "Sample Fund", savings);
        sip.setReconciliationStatus(Transaction.ReconciliationStatus.INVESTMENT_TRANSFER);
        transactionRepository.save(sip);
        buy("300.00", OCT.atDay(6), groceries, "Sample Grocer");

        MonthSpend october = onlyMonth(OCT);

        assertSameAsReports(october);
        assertThat(october.categories()).extracting(CategoryLine::category)
                .containsExactly("Sample Investments", "Sample Groceries");
        assertThat(october.spending()).isEqualByComparingTo("300.00");
        assertThat(october.movedToInvestments()).isEqualByComparingTo("10000.00");
    }

    @Test
    void putsPaymentsWithoutACategoryUnderUncategorized() {
        buy("300.00", OCT.atDay(6), null, "Sample Shop");

        MonthSpend october = onlyMonth(OCT);

        assertSameAsReports(october);
        assertThat(october.categories()).extracting(CategoryLine::category).containsExactly("Uncategorized");
    }

    @Test
    void equalsReports_whenAFriendsBillIsAddedByPeople() {
        String friend = "vpa:priya.sample";
        Event trip = events.save(new Event(userId, "Sample trip", null, null));
        EventOtherBill dinner = otherBills.save(new EventOtherBill(trip.getId(), userId, friend, OCT.atDay(6),
                new BigDecimal("6000"), "Sample dinner", groceries, BillSplit.Mode.EQUAL, null));
        otherParts.save(new EventOtherBillPart(dinner.getId(), userId, null, 0, new BigDecimal("2000"), null));
        Transaction repaid = row("2000.00", Transaction.Type.EXPENSE, OCT.atDay(10), transport, null, savings);
        repaid.setCounterpartyKey(friend);
        repaid.setCounterpartyType(CounterpartyType.PERSON);
        repaid = transactionRepository.save(repaid);
        loanEntries.save(new LoanEntry(userId, friend, repaid.getId(), LoanEntry.Direction.REPAID, repaid.getAmount()));

        MonthSpend october = onlyMonth(OCT);

        assertSameAsReports(october);
        assertThat(october.spending()).isEqualByComparingTo("2000");
        assertThat(october.categories()).extracting(CategoryLine::category).containsExactly("Sample Groceries");
    }

    @Test
    void doesNotNetARefundAcrossMonths() {
        buy("500.00", AUG.atDay(5), groceries, "Sample Grocer");
        unlinkedRefund("700.00", OCT.atDay(8), groceries);

        List<MonthSpend> months = reportService.spendByMonth(userId, AUG, OCT);

        months.forEach(this::assertSameAsReports);
        assertThat(months.get(0).spending()).isEqualByComparingTo("500.00");
        assertThat(months.get(2).spending()).isEqualByComparingTo("0");
    }

    @Test
    void givesAnEmptyEntryForAMonthWithNothing() {
        buy("500.00", AUG.atDay(5), groceries, "Sample Grocer");
        buy("600.00", OCT.atDay(5), groceries, "Sample Grocer");

        List<MonthSpend> months = reportService.spendByMonth(userId, AUG, OCT);

        assertThat(months).extracting(MonthSpend::month).containsExactly(AUG, SEP, OCT);
        assertThat(months.get(1).categories()).isEmpty();
        assertThat(months.get(1).spending()).isEqualByComparingTo("0");
        assertThat(months.get(1).movedToInvestments()).isEqualByComparingTo("0");
    }

    @Test
    void leavesOutADeletedAccount() {
        UUID closed = account("Sample Old Account", Account.Type.SAVINGS);
        transactionRepository.save(row("900.00", Transaction.Type.EXPENSE, OCT.atDay(4), groceries, "Sample Bazaar", closed));
        buy("100.00", OCT.atDay(5), groceries, "Sample Grocer");
        accountRepository.deleteById(closed);

        MonthSpend october = onlyMonth(OCT);

        assertSameAsReports(october);
        assertThat(october.spending()).isEqualByComparingTo("100.00");
    }

    @Test
    void aPersonWithNoAccountsGetsEmptyMonths() {
        accountRepository.deleteById(savings);

        assertThat(reportService.spendByMonth(userId, SEP, OCT)).hasSize(2)
                .allSatisfy(m -> assertThat(m.categories()).isEmpty());
    }

    private MonthSpend onlyMonth(YearMonth month) {
        List<MonthSpend> months = reportService.spendByMonth(userId, month, month);
        assertThat(months).hasSize(1);
        return months.get(0);
    }

    private void assertSameAsReports(MonthSpend m) {
        ReportDto report = reportService.forMonth(userId, m.month().toString());
        assertThat(m.categories()).extracting(CategoryLine::category)
                .containsExactlyElementsOf(report.categories().stream().map(ReportDto.CategoryAmount::category).toList());
        for (int i = 0; i < m.categories().size(); i++) {
            assertThat(m.categories().get(i).amount()).isEqualByComparingTo(report.categories().get(i).amount());
        }
        assertThat(m.spending()).isEqualByComparingTo(report.expense());
        assertThat(m.spending().add(m.movedToInvestments())).isEqualByComparingTo(
                m.categories().stream().map(CategoryLine::amount).reduce(BigDecimal.ZERO, BigDecimal::add));
    }

    private Transaction buy(String amount, LocalDate date, UUID categoryId, String merchant) {
        return transactionRepository.save(row(amount, Transaction.Type.EXPENSE, date, categoryId, merchant, savings));
    }

    private void unlinkedRefund(String amount, LocalDate date, UUID categoryId) {
        transactionRepository.save(row(amount, Transaction.Type.INCOME, date, categoryId, "REFUND Sample Shop", savings));
    }

    private Transaction row(String amount, Transaction.Type type, LocalDate date, UUID categoryId, String merchant, UUID accountId) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(new BigDecimal(amount));
        t.setTxnDate(date);
        t.setDescription(merchant == null ? "Sample payment" : merchant);
        t.setMerchant(merchant);
        t.setCategoryId(categoryId);
        t.setSource(Transaction.Source.MANUAL);
        return t;
    }

    private UUID account(String name, Account.Type type) {
        Account a = new Account();
        a.setUserId(userId);
        a.setName(name);
        a.setAccountType(type);
        a.setBalance(BigDecimal.ZERO);
        return accountRepository.save(a).getId();
    }

    private UUID category(String name) {
        Category c = new Category();
        c.setUserId(userId);
        c.setName(name);
        return categoryRepository.save(c).getId();
    }
}
