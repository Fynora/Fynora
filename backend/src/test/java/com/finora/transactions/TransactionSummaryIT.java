package com.finora.transactions;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.BillSplit;
import com.finora.entity.Category;
import com.finora.entity.Event;
import com.finora.entity.EventOtherBill;
import com.finora.entity.EventOtherBillPart;
import com.finora.entity.LoanEntry;
import com.finora.entity.ShareLink;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.EventOtherBillPartRepository;
import com.finora.repository.EventOtherBillRepository;
import com.finora.repository.EventRepository;
import com.finora.repository.LoanEntryRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.ShareLinkRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.DashboardService;
import com.finora.service.ReportService;
import com.finora.testsupport.TestSessions;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The totals over a filtered list, checked against the figures Reports and the Dashboard give for the
 * same payments, and against the list itself. Every name and amount is made up.
 */
class TransactionSummaryIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private ShareLinkRepository shareLinks;
    @Autowired private LoanEntryRepository loanEntries;
    @Autowired private EventRepository events;
    @Autowired private EventOtherBillRepository otherBills;
    @Autowired private EventOtherBillPartRepository otherParts;
    @Autowired private ReportService reportService;
    @Autowired private DashboardService dashboardService;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    private final ObjectMapper mapper = new ObjectMapper();

    private static final String PRIYA = "vpa:priya.sample";
    /** Last month and the one before: every day of both is in the past, whatever day the test runs. */
    private final YearMonth month = YearMonth.now().minusMonths(1);
    private final YearMonth earlier = month.minusMonths(1);

    private User user;
    private UUID savings;
    private UUID card;
    private UUID dining;
    private UUID groceries;

    @BeforeEach
    void setUp() {
        user = person();
        savings = account(user, "Sample Savings", Account.Type.SAVINGS);
        card = account(user, "Sample Second", Account.Type.SAVINGS);
        dining = category(user, "Sample Dining");
        groceries = category(user, "Sample Groceries");
    }

    @Test
    void matchesReportsAndTheDashboardForAMonth() throws Exception {
        everyKindOfRow();

        for (YearMonth m : List.of(earlier, month)) {
            JsonNode s = summary("?dateFrom=" + m.atDay(1) + "&dateTo=" + m.atEndOfMonth());
            var reports = reportService.forRange(user.getId(), m.atDay(1), m.atEndOfMonth());
            assertMoney(s, "spending", reports.expense());
            assertMoney(s, "received", reports.income());
            assertThat(s.get("notCounted").get("waiting").decimalValue()).isEqualByComparingTo(reports.unresolvedInflow());
        }
        // Money in a figure that would be zero either way proves nothing.
        JsonNode s = summary("?dateFrom=" + month.atDay(1) + "&dateTo=" + month.atEndOfMonth());
        assertThat(s.get("spending").decimalValue()).isPositive();
        assertThat(s.get("received").decimalValue()).isPositive();
        var dashboard = dashboardService.summarize(user.getId());
        assertThat(dashboard.reportingMonth()).isEqualTo(month.toString());
        assertMoney(s, "spending", dashboard.monthlyExpense());
        assertMoney(s, "received", dashboard.monthlyIncome());

        // Every date, and each month's bar inside it.
        JsonNode all = summary("");
        var reports = reportService.forRange(user.getId(), earlier.atDay(1), month.plusMonths(6).atEndOfMonth());
        assertMoney(all, "spending", reports.expense());
        assertMoney(all, "received", reports.income());
        for (YearMonth m : List.of(earlier, month)) {
            var monthReport = reportService.forRange(user.getId(), m.atDay(1), m.atEndOfMonth());
            assertMoney(bucket(all, m.toString()), "spending", monthReport.expense());
            assertMoney(bucket(all, m.toString()), "received", monthReport.income());
        }
    }

    @Test
    void theCategoriesAddUpToSpending_overallAndInEachBar() throws Exception {
        everyKindOfRow();
        JsonNode s = summary("");
        assertThat(sumOfCategories(s)).isEqualByComparingTo(s.get("spending").decimalValue());
        for (JsonNode b : s.get("buckets")) {
            assertThat(sumOfCategories(b)).as(b.get("period").asText()).isEqualByComparingTo(b.get("spending").decimalValue());
        }
        int counted = 0;
        for (JsonNode c : s.get("categories")) counted += c.get("count").asInt();
        assertThat(counted).isEqualTo(s.get("count").asInt());
    }

    @Test
    void aRefundLowersThePurchasesMonth_notItsOwn() throws Exception {
        Transaction bought = debit("1000", earlier.atEndOfMonth(), dining);
        linkedRefund("400", month.atDay(3), bought);

        JsonNode s = summary("");

        assertMoney(bucket(s, earlier.toString()), "spending", new BigDecimal("600"));
        assertMoney(bucket(s, month.toString()), "spending", BigDecimal.ZERO);
        assertMoney(bucket(s, month.toString()), "received", BigDecimal.ZERO);
        assertMoney(s, "spending", new BigDecimal("600"));
        assertThat(s.get("count").asInt()).isEqualTo(2);
        assertThat(s.get("notCounted").get("count").asInt()).isEqualTo(1);
    }

    @Test
    void aRefundOutsideTheFilterStillCounts() throws Exception {
        Transaction bought = debit("1000", earlier.atEndOfMonth(), dining);
        linkedRefund("400", month.atDay(3), bought);

        assertMoney(summary("?dateTo=" + earlier.atEndOfMonth()), "spending", new BigDecimal("600"));
        assertMoney(summary("?amountMin=900"), "spending", new BigDecimal("600"));
    }

    @Test
    void moneyOutKeepsSpendingWhereItWas() throws Exception {
        debit("500", month.atDay(5), dining);
        unlinkedRefund("200", month.atDay(8), dining);

        JsonNode both = summary("");
        JsonNode out = summary("?type=EXPENSE");
        JsonNode in = summary("?type=INCOME");

        assertMoney(both, "spending", new BigDecimal("300"));
        assertMoney(out, "spending", new BigDecimal("300"));
        assertThat(both.get("count").asInt()).isEqualTo(2);
        assertThat(out.get("count").asInt()).isEqualTo(1);
        assertThat(in.get("count").asInt()).isEqualTo(1);
        assertThat(category(out, dining).get("count").asInt()).isEqualTo(1);
        assertThat(bucket(out, month.toString()).get("count").asInt()).isEqualTo(1);
    }

    @Test
    void moneyInWaitingIsNamed_notReceived() throws Exception {
        waiting("4000", month.atDay(9));

        JsonNode s = summary("");

        assertMoney(s, "received", BigDecimal.ZERO);
        assertThat(s.get("notCounted").get("waiting").decimalValue()).isEqualByComparingTo("4000");
        assertThat(s.get("notCounted").get("waitingCount").asInt()).isEqualTo(1);
    }

    /** Money in that counts nowhere and is not waiting either: the person said it was paid back, or the bank
     *  line says it is a loan. Leaving it out of the count would show money in with nothing to explain it. */
    @Test
    void moneyInThatIsNotIncomeIsNotCounted() throws Exception {
        debit("100", month.atDay(2), dining);
        row("8000", Transaction.Type.INCOME, month.atDay(3), null, "LOAN DISBURSEMENT SAMPLE");
        Transaction paidBack = row("600", Transaction.Type.INCOME, month.atDay(4), category(user, "Friend Repayment"), "UPI from a person");
        paidBack.setCategoryManuallySet(true);
        transactionRepository.save(paidBack);
        waiting("4000", month.atDay(9));

        JsonNode s = summary("");

        assertMoney(s, "received", BigDecimal.ZERO);
        assertMoney(s, "spending", new BigDecimal("100"));
        assertThat(s.get("notCounted").get("waiting").decimalValue()).isEqualByComparingTo("4000");
        // The two above, and not the waiting one, which has its own line.
        assertThat(s.get("notCounted").get("count").asInt()).isEqualTo(2);
        assertThat(summary("?type=EXPENSE").get("notCounted").get("count").asInt()).isZero();
    }

    @Test
    void waitingMoneyIsNamedOnlyWhereItIsListed() throws Exception {
        debit("100", month.atDay(2), dining);
        waiting("4000", month.atDay(9));

        for (String q : List.of("", "?type=INCOME")) {
            assertThat(summary(q).get("notCounted").get("waiting").decimalValue()).as(q).isEqualByComparingTo("4000");
            assertThat(summary(q).get("notCounted").get("waitingCount").asInt()).as(q).isEqualTo(1);
        }
        assertThat(summary("?type=EXPENSE").get("notCounted").get("waiting").decimalValue()).isZero();
        assertThat(summary("?type=EXPENSE").get("notCounted").get("waitingCount").asInt()).isZero();
    }

    @Test
    void aSearchOfOnlySpacesIsNoSearch() throws Exception {
        debit("50", month.atDay(2), dining);
        friendBill("300", month.atDay(6));

        JsonNode s = summary("?keyword=   ");

        assertThat(s.get("count").asInt()).isEqualTo(summary("").get("count").asInt());
        assertMoney(s, "spending", new BigDecimal("350"));
    }

    @Test
    void transfersInvestmentsDuplicatesAndFutureRowsAreListedNotCounted() throws Exception {
        Transaction kept = debit("100", month.atDay(2), dining);
        Transaction transfer = debit("5000", month.atDay(3), null);
        transfer.setTransfer(true);
        transfer.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        transactionRepository.save(transfer);
        investment("3000", month.atDay(4));
        duplicateOf(kept);
        debit("700", LocalDate.now().plusDays(40), dining);

        JsonNode s = summary("");

        assertMoney(s, "spending", new BigDecimal("100"));
        assertThat(s.get("count").asInt()).isEqualTo(5);
        assertThat(s.get("notCounted").get("count").asInt()).isEqualTo(4);
        assertThat(s.get("notCounted").get("waiting").decimalValue()).isZero();
    }

    @Test
    void friendBillsJoinOnlyDatesAndCategory() throws Exception {
        debit("50", month.atDay(2), dining);
        friendBill("300", month.atDay(6));

        assertFriendBills("", "300");
        assertFriendBills("?dateFrom=" + month.atDay(1) + "&dateTo=" + month.atEndOfMonth(), "300");
        assertFriendBills("?categoryId=" + dining, "300");
        assertFriendBills("?type=EXPENSE", "300");
        assertFriendBills("?keyword=", "300");
        assertFriendBills("?dateFrom=" + earlier.atDay(1) + "&dateTo=" + earlier.atEndOfMonth(), "0");
        assertFriendBills("?categoryId=" + groceries, "0");
        assertFriendBills("?keyword=sample", "0");
        assertFriendBills("?accountId=" + savings, "0");
        assertFriendBills("?amountMin=1", "0");
        assertFriendBills("?needsReview=true", "0");
        assertFriendBills("?international=false", "0");
        assertFriendBills("?status=OK", "0");

        JsonNode s = summary("?categoryId=" + dining);
        assertMoney(s, "spending", new BigDecimal("350"));
        // No payment in the list shows it, so no count includes it: only the 50 and the payment to Priya are rows.
        assertThat(s.get("count").asInt()).isEqualTo(1);
        assertThat(category(s, dining).get("count").asInt()).isEqualTo(1);
    }

    @Test
    void sameRowsAsTheList() throws Exception {
        everyKindOfRow();
        Transaction any = transactionRepository.findAll().stream()
                .filter(t -> user.getId().equals(t.getUserId()) && PRIYA.equals(t.getCounterpartyKey())).findFirst().orElseThrow();
        List<String> filters = List.of("", "?accountId=" + savings, "?accountId=" + card, "?categoryId=" + dining,
                "?type=EXPENSE", "?type=INCOME", "?status=REFUND", "?keyword=sample", "?keyword=1000",
                "?dateFrom=" + month.atDay(1), "?dateTo=" + earlier.atEndOfMonth(), "?amountMin=300", "?amountMax=300",
                "?international=true", "?needsReview=true", "?payeeOf=" + any.getId(), "?personOf=" + any.getId(),
                "?categoryId=" + dining + "&type=EXPENSE", "?keyword=sample&dateFrom=" + month.atDay(1),
                "?accountId=" + savings + "&amountMin=300");
        List<Integer> counts = new ArrayList<>();
        for (String q : filters) {
            int listed = body("/api/v1/transactions" + q, user, HttpStatus.OK).get("data").get("totalElements").asInt();
            JsonNode s = summary(q);
            assertThat(s.get("count").asInt()).as(q).isEqualTo(listed);
            int inBars = 0;
            for (JsonNode b : s.get("buckets")) inBars += b.get("count").asInt();
            assertThat(inBars).as("bars " + q).isEqualTo(listed);
            counts.add(listed);
        }
        // The filters must tell rows apart, or the equality above says nothing.
        assertThat(counts.stream().distinct().count()).isGreaterThan(5);
    }

    @Test
    void byDayGivesDays_oldestFirst() throws Exception {
        debit("20", month.atDay(5), dining);
        debit("10", month.atDay(2), dining);
        debit("30", month.atDay(5), null);

        JsonNode s = summary("?by=day");

        assertThat(periods(s)).containsExactly(month.atDay(2).toString(), month.atDay(5).toString());
        assertMoney(s.get("buckets").get(1), "spending", new BigDecimal("50"));
        assertThat(category(s.get("buckets").get(1), null).get("spending").decimalValue()).isEqualByComparingTo("30");
        assertThat(periods(summary(""))).containsExactly(month.toString());
        assertThat(periods(summary("?by="))).containsExactly(month.toString());
    }

    @Test
    void deletedAccountsAreLeftOut() throws Exception {
        debit("100", month.atDay(2), dining);
        Transaction gone = debit("900", month.atDay(2), dining);
        gone.setAccountId(card);
        transactionRepository.save(gone);
        accountRepository.delete(accountRepository.findById(card).orElseThrow());

        JsonNode s = summary("");

        assertThat(s.get("count").asInt()).isEqualTo(1);
        assertMoney(s, "spending", new BigDecimal("100"));
    }

    @Test
    void nothingMatches() throws Exception {
        debit("100", month.atDay(2), dining);
        for (JsonNode s : List.of(summary("?keyword=nothinglikethis"), body("/api/v1/transactions/summary", person(), HttpStatus.OK).get("data"))) {
            assertThat(s.get("count").asInt()).isZero();
            assertMoney(s, "spending", BigDecimal.ZERO);
            assertMoney(s, "received", BigDecimal.ZERO);
            assertThat(s.get("categories")).isEmpty();
            assertThat(s.get("buckets")).isEmpty();
            assertThat(s.get("notCounted").get("count").asInt()).isZero();
            assertThat(s.get("friendBills").decimalValue()).isZero();
        }
    }

    @Test
    void anotherPersonsRowsNeverAppear() throws Exception {
        Transaction theirs = debit("100", month.atDay(2), dining);
        User other = person();
        for (String q : List.of("", "?accountId=" + savings, "?categoryId=" + dining, "?payeeOf=" + theirs.getId(),
                "?personOf=" + theirs.getId())) {
            JsonNode s = body("/api/v1/transactions/summary" + q, other, HttpStatus.OK).get("data");
            assertThat(s.get("count").asInt()).as(q).isZero();
            assertMoney(s, "spending", BigDecimal.ZERO);
        }
    }

    @Test
    void badRequestsAreRefused() throws Exception {
        for (String q : List.of("?by=week", "?type=BOGUS", "?status=BOGUS", "?dateFrom=notadate", "?amountMin=1e999999999")) {
            body("/api/v1/transactions/summary" + q, user, HttpStatus.BAD_REQUEST);
        }
    }

    @Test
    void signingInIsNeeded() {
        assertThat(restTemplate.getForEntity("/api/v1/transactions/summary", String.class).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    // ---- made-up data ----

    private void everyKindOfRow() {
        Transaction bought = debit("1000", earlier.atEndOfMonth(), dining);
        linkedRefund("400", month.atDay(3), bought);
        debit("300", month.atDay(4), groceries);
        debit("250.50", month.atDay(5), null);
        unlinkedRefund("100", month.atDay(6), groceries);
        // A refund in a category with nothing spent that month lowers nothing (RefundNetting.spendTotal).
        unlinkedRefund("70", month.atDay(6), category(user, "Sample Other"));
        waiting("4000", month.atDay(7));
        Transaction salary = row("50000", Transaction.Type.INCOME, month.atDay(1), null, "Sample employer");
        salary.setSource(Transaction.Source.MANUAL);
        transactionRepository.save(salary);
        Transaction bill = debit("900", month.atDay(8), dining);
        Transaction share = waiting("450", month.atDay(9));
        shareLinks.save(new ShareLink(user.getId(), share.getId(), bill.getId(), new BigDecimal("450")));
        Transaction lent = debit("2000", month.atDay(10), null);
        lent.setCounterpartyKey("vpa:friend.sample");
        lent.setCounterpartyType(CounterpartyType.PERSON);
        transactionRepository.save(lent);
        loanEntries.save(new LoanEntry(user.getId(), "vpa:friend.sample", lent.getId(), LoanEntry.Direction.LENT, new BigDecimal("2000")));
        friendBill("300", month.atDay(11));
        Transaction transfer = debit("5000", month.atDay(12), null);
        transfer.setTransfer(true);
        transfer.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        transactionRepository.save(transfer);
        investment("3000", month.atDay(13));
        duplicateOf(debit("60", month.atDay(14), dining));
        Transaction foreign = debit("80", month.atDay(15), dining);
        foreign.setInternational(true);
        foreign.setAccountId(card);
        foreign.setNeedsCategoryReview(true);
        transactionRepository.save(foreign);
        debit("700", LocalDate.now().plusDays(40), dining);
    }

    private User person() {
        User u = new User();
        u.setEmail("txn-summary-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant-for-this-test");
        u.setFullName("Txn Summary IT");
        u.setPhoneVerified(true);
        return userRepository.save(u);
    }

    private UUID account(User owner, String name, Account.Type type) {
        Account a = new Account();
        a.setUserId(owner.getId());
        a.setName(name);
        a.setAccountType(type);
        a.setBalance(BigDecimal.TEN);
        return accountRepository.save(a).getId();
    }

    private UUID category(User owner, String name) {
        Category c = new Category();
        c.setUserId(owner.getId());
        c.setName(name);
        return categoryRepository.save(c).getId();
    }

    private Transaction row(String amount, Transaction.Type type, LocalDate date, UUID categoryId, String description) {
        Transaction t = new Transaction();
        t.setUserId(user.getId());
        t.setAccountId(savings);
        t.setCategoryId(categoryId);
        t.setAmount(new BigDecimal(amount));
        t.setTxnType(type);
        t.setTxnDate(date);
        t.setDescription(description);
        t.setSource(Transaction.Source.CSV_IMPORT);
        return transactionRepository.save(t);
    }

    private Transaction debit(String amount, LocalDate date, UUID categoryId) {
        return row(amount, Transaction.Type.EXPENSE, date, categoryId, "Sample shop");
    }

    private void linkedRefund(String amount, LocalDate date, Transaction purchase) {
        Transaction t = row(amount, Transaction.Type.INCOME, date, purchase.getCategoryId(), "Sample shop refund");
        t.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        t.setRefundOfTransactionId(purchase.getId());
        transactionRepository.save(t);
    }

    private void unlinkedRefund(String amount, LocalDate date, UUID categoryId) {
        row(amount, Transaction.Type.INCOME, date, categoryId, "Sample shop refund");
    }

    private Transaction waiting(String amount, LocalDate date) {
        Transaction t = row(amount, Transaction.Type.INCOME, date, null, "UPI from a person");
        t.setCounterpartyKey("vpa:" + UUID.randomUUID().toString().substring(0, 8) + ".sample");
        t.setCounterpartyType(CounterpartyType.PERSON);
        return transactionRepository.save(t);
    }

    private void investment(String amount, LocalDate date) {
        Transaction t = debit(amount, date, null);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.INVESTMENT_TRANSFER);
        transactionRepository.save(t);
    }

    private void duplicateOf(Transaction kept) {
        Transaction t = debit(kept.getAmount().toPlainString(), kept.getTxnDate(), kept.getCategoryId());
        t.setIsDuplicateOf(kept.getId());
        t.setReconciliationStatus(Transaction.ReconciliationStatus.DUPLICATE);
        transactionRepository.save(t);
    }

    /** A dinner a friend paid for, the user's part of it repaid on the same day. */
    private void friendBill(String part, LocalDate date) {
        Event trip = events.save(new Event(user.getId(), "Sample trip", null, null));
        EventOtherBill b = otherBills.save(new EventOtherBill(trip.getId(), user.getId(), PRIYA, date,
                new BigDecimal(part).multiply(BigDecimal.valueOf(3)), "Sample dinner", dining, BillSplit.Mode.EQUAL, null));
        otherParts.save(new EventOtherBillPart(b.getId(), user.getId(), null, 0, new BigDecimal(part), null));
        Transaction repaid = debit(part, date, null);
        repaid.setCounterpartyKey(PRIYA);
        repaid.setCounterpartyType(CounterpartyType.PERSON);
        transactionRepository.save(repaid);
        loanEntries.save(new LoanEntry(user.getId(), PRIYA, repaid.getId(), LoanEntry.Direction.REPAID, new BigDecimal(part)));
    }

    // ---- reading ----

    private JsonNode body(String path, User who, HttpStatus expected) throws Exception {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, who));
        ResponseEntity<String> response = restTemplate.exchange(path, HttpMethod.GET, new HttpEntity<>(headers), String.class);
        assertThat(response.getStatusCode()).as(path + " " + response.getBody()).isEqualTo(expected);
        return mapper.readTree(response.getBody());
    }

    private JsonNode summary(String query) throws Exception {
        return body("/api/v1/transactions/summary" + query, user, HttpStatus.OK).get("data");
    }

    private void assertFriendBills(String query, String amount) throws Exception {
        assertThat(summary(query).get("friendBills").decimalValue()).as(query).isEqualByComparingTo(amount);
    }

    private static void assertMoney(JsonNode node, String field, BigDecimal expected) {
        assertThat(node.get(field).decimalValue()).as(field).isEqualByComparingTo(expected);
    }

    private static BigDecimal sumOfCategories(JsonNode node) {
        BigDecimal sum = BigDecimal.ZERO;
        for (JsonNode c : node.get("categories")) sum = sum.add(c.get("spending").decimalValue());
        return sum;
    }

    private static JsonNode bucket(JsonNode summary, String period) {
        for (JsonNode b : summary.get("buckets")) if (period.equals(b.get("period").asText())) return b;
        throw new AssertionError("no bucket " + period + " in " + summary.get("buckets"));
    }

    private static JsonNode category(JsonNode node, UUID id) {
        for (JsonNode c : node.get("categories")) {
            if (id == null ? c.get("categoryId").isNull() : id.toString().equals(c.get("categoryId").asText())) return c;
        }
        throw new AssertionError("no category " + id + " in " + node.get("categories"));
    }

    private static List<String> periods(JsonNode summary) {
        List<String> out = new ArrayList<>();
        summary.get("buckets").forEach(b -> out.add(b.get("period").asText()));
        return out;
    }
}
