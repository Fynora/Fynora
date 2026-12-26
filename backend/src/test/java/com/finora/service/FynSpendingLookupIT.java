package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.ReportDto;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.FynCard.Row;
import com.finora.service.FynCard.Shape;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;

/** Spending answers over real payments, each figure compared with the Reports page's own. */
class FynSpendingLookupIT extends AbstractIntegrationTest {

    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private StatementImportRepository statementImports;
    @Autowired private ReportService reportService;
    @Autowired private FynSpendingLookup lookup;

    private static final YearMonth AUG = YearMonth.of(2025, 8);
    private static final YearMonth SEP = YearMonth.of(2025, 9);
    private static final YearMonth OCT = YearMonth.of(2025, 10);

    private final Map<String, UUID> categories = new HashMap<>();
    private UUID userId;
    private UUID bank;

    @BeforeEach
    void setUp() {
        userId = user();
        bank = account(userId);
        for (String name : List.of("Transport", "Groceries", "Rent", "Investments")) categories.put(name, category(name));
    }

    @Test
    void allCategoriesOfAMonth() {
        buy("12000", OCT.atDay(1), "Rent", "Sample Landlord");
        buy("300", OCT.atDay(2), "Transport", "Sample Metro");
        buy("4500.40", OCT.atDay(3), "Groceries", "Sample Grocer");

        FynLookupResult result = lookup.answer(userId, List.of(), OCT, OCT);

        assertThat(result.answered()).isTrue();
        assertThat(result.sentence()).isEqualTo("You spent ₹16,800 in October 2025.");
        FynCard card = result.card();
        assertThat(card.kind()).isEqualTo("SPENDING");
        assertThat(card.title()).isEqualTo("Spending in October 2025");
        assertThat(card.shape()).isEqualTo(Shape.BARS);
        assertThat(card.rows()).extracting(Row::label).containsExactly("Rent", "Groceries", "Transport");
        assertThat(card.total().amount()).isEqualByComparingTo(reports(OCT).expense());
        assertThat(card.notes()).isEmpty();
        assertThat(card.asOf()).isNotNull();
    }

    @Test
    void aSipIsNamedNotHidden() {
        buy("300", OCT.atDay(2), "Transport", "Sample Metro");
        Transaction sip = row("10000", OCT.atDay(5), "Investments", "Sample Fund");
        sip.setReconciliationStatus(Transaction.ReconciliationStatus.INVESTMENT_TRANSFER);
        transactionRepository.save(sip);

        FynLookupResult result = lookup.answer(userId, List.of(), OCT, OCT);

        assertThat(result.sentence()).isEqualTo("You spent ₹300 in October 2025.");
        assertThat(result.card().total().amount()).isEqualByComparingTo(reports(OCT).expense());
        assertThat(result.card().rows()).extracting(Row::label).containsExactly("Investments", "Transport");
        assertThat(result.card().notes())
                .containsExactly("₹10,000 moved to investments is listed, but not counted as spending.");
        assertThat(lookup.answer(userId, List.of("Investments"), OCT, OCT).sentence())
                .isEqualTo("₹10,000 went to Investments in October 2025, in 1 payment.");
    }

    @Test
    void oneCategoryShowsItsShopsAndSixMonths() {
        YearMonth may = YearMonth.of(2025, 5);
        statement(may.atDay(1), OCT.atEndOfMonth());
        for (YearMonth m = may.minusMonths(1); !m.isAfter(OCT); m = m.plusMonths(1)) {
            buy("100", m.atDay(m.equals(may.minusMonths(1)) ? 20 : 4), "Transport", "Sample Metro");
        }
        buy("250", OCT.atDay(9), "Transport", "Sample Cabs");
        buy("999", OCT.atDay(9), "Groceries", "Sample Grocer");

        FynLookupResult result = lookup.answer(userId, List.of("transport "), OCT, OCT);

        assertThat(result.sentence()).isEqualTo("₹350 went to Transport in October 2025, in 2 payments.");
        FynCard card = result.card();
        assertThat(card.title()).isEqualTo("Transport in October 2025");
        assertThat(card.shape()).isEqualTo(Shape.MONTHS);
        assertThat(card.rows()).extracting(Row::label).containsExactly("Sample Cabs", "Sample Metro");
        assertThat(card.months()).extracting(Row::label).containsExactly("May 2025", "June 2025", "July 2025",
                "August 2025", "September 2025", "October 2025");
        assertThat(card.months()).noneMatch(Row::partial);
        assertThat(card.months().get(5).amount()).isEqualByComparingTo("350");
        assertThat(card.coverage().note()).isEqualTo("October 2025 is complete.");
    }

    @Test
    void monthsBeforeTheRecordsBeginAreLeftOut_andAPartMonthIsMarked() {
        statement(SEP.atDay(1), OCT.atEndOfMonth());
        buy("70", AUG.atDay(25), "Transport", "Sample Metro");
        buy("100", SEP.atDay(4), "Transport", "Sample Metro");
        buy("100", OCT.atDay(4), "Transport", "Sample Metro");

        List<Row> months = lookup.answer(userId, List.of("Transport"), OCT, OCT).card().months();

        assertThat(months).extracting(Row::label).containsExactly("August 2025", "September 2025", "October 2025");
        assertThat(months).extracting(Row::partial).containsExactly(true, false, false);
    }

    @Test
    void aCategoryWithNothingInItSaysSo() {
        buy("300", OCT.atDay(2), "Groceries", "Sample Grocer");

        FynLookupResult result = lookup.answer(userId, List.of("Transport"), OCT, OCT);

        assertThat(result.answered()).isTrue();
        assertThat(result.sentence()).isEqualTo("No Transport spending in October 2025.");
        assertThat(result.card().total()).isNull();
    }

    @Test
    void twoCategoriesAddUp() {
        buy("300", OCT.atDay(2), "Transport", "Sample Metro");
        buy("4500", OCT.atDay(3), "Groceries", "Sample Grocer");
        buy("12000", OCT.atDay(1), "Rent", "Sample Landlord");

        FynLookupResult result = lookup.answer(userId, List.of("Transport", "Groceries", "transport"), OCT, OCT);

        assertThat(result.sentence()).isEqualTo("₹4,800 went to Transport and Groceries in October 2025, in 2 payments.");
        assertThat(result.card().shape()).isEqualTo(Shape.ROWS);
        assertThat(result.card().rows()).extracting(Row::label).containsExactly("Transport", "Groceries");
        assertThat(result.card().total().amount()).isEqualByComparingTo("4800");
    }

    @Test
    void severalMonthsAreNettedMonthByMonth() {
        buy("500", AUG.atDay(4), "Groceries", "Sample Grocer");
        buy("200", SEP.atDay(4), "Groceries", "Sample Grocer");
        Transaction refund = row("700", SEP.atDay(9), "Groceries", "REFUND Sample Shop");
        refund.setTxnType(Transaction.Type.INCOME);
        transactionRepository.save(refund);
        buy("300", OCT.atDay(4), "Groceries", "Sample Grocer");

        FynCard card = lookup.answer(userId, List.of("Groceries"), AUG, OCT).card();

        assertThat(card.title()).isEqualTo("Groceries, August to October 2025");
        assertThat(card.months()).extracting(m -> m.amount().intValueExact()).containsExactly(500, 0, 300);
        BigDecimal reports = List.of(AUG, SEP, OCT).stream().map(m -> reports(m).expense()).reduce(BigDecimal.ZERO, BigDecimal::add);
        assertThat(card.total().amount()).isEqualByComparingTo("800").isEqualByComparingTo(reports);
    }

    @Test
    void aRefundThatMatchesNoPurchaseIsExplained() {
        buy("1000", OCT.atDay(4), "Groceries", "Sample Grocer");
        Transaction refund = row("250", OCT.atDay(9), "Groceries", "REFUND Sample Shop");
        refund.setTxnType(Transaction.Type.INCOME);
        transactionRepository.save(refund);

        FynCard card = lookup.answer(userId, List.of("Groceries"), OCT, OCT).card();

        assertThat(card.total().amount()).isEqualByComparingTo("750");
        assertThat(card.notes()).containsExactly("₹250 that came back is taken off the total.");
    }

    @Test
    void manyShopsAreFoldedIntoOneRow() {
        IntStream.rangeClosed(1, 12).forEach(i -> buy(String.valueOf(i * 10), OCT.atDay(i), "Groceries", "Sample Shop " + i));

        List<Row> rows = lookup.answer(userId, List.of("Groceries"), OCT, OCT).card().rows();

        assertThat(rows).hasSize(11);
        assertThat(rows.get(10).label()).isEqualTo("2 more");
        assertThat(rows.get(10).amount()).isEqualByComparingTo("30");
        assertThat(rows.get(10).payments()).isEqualTo(2);
    }

    @Test
    void paymentsWithoutACategoryAreARowOfTheirOwn() {
        buy("80", OCT.atDay(4), null, "Sample Shop");

        assertThat(lookup.answer(userId, List.of(), OCT, OCT).card().rows()).extracting(Row::label)
                .containsExactly("Uncategorized");
        assertThat(lookup.answer(userId, List.of("Uncategorized"), OCT, OCT).card().total().amount())
                .isEqualByComparingTo("80");
    }

    @Test
    void anUnknownCategoryIsNotZero() {
        FynLookupResult result = lookup.answer(userId, List.of("Cabs"), OCT, OCT);

        assertThat(result).isEqualTo(new FynLookupResult(false, "You don't have a category named Cabs.", null));
    }

    @Test
    void noStatementIsNotZero() {
        FynLookupResult result = lookup.answer(userId, List.of(), OCT, OCT);

        assertThat(result.sentence()).isEqualTo("We don't have a statement covering October 2025 yet.");
        assertThat(result.card().total()).isNull();
        assertThat(result.card().coverage().offerStatement()).isTrue();
    }

    @Test
    void aMonthInTheFutureIsNotZero() {
        buy("80", OCT.atDay(4), "Transport", "Sample Metro");
        YearMonth ahead = YearMonth.now().plusYears(3);

        assertThat(lookup.answer(userId, List.of(), ahead, ahead).sentence()).startsWith("We don't have a statement covering ");
    }

    @Test
    void withNoMonthItAnswersForTheMonthTheDashboardShows() {
        buy("80", OCT.atDay(4), "Transport", "Sample Metro");

        assertThat(lookup.answer(userId, List.of(), null, null).card().period()).isEqualTo("October 2025");
        assertThat(lookup.answer(userId, List.of(), null, SEP).card().period()).isEqualTo("September 2025");
        assertThat(lookup.answer(userId, List.of(), OCT, SEP).card().period()).isEqualTo("September to October 2025");
    }

    @Test
    void fiveCategoriesAndTwelveMonthsWork_oneMoreOfEitherDoesNot() {
        category("Fifth");
        category("Sixth");
        buy("80", OCT.atDay(4), "Transport", "Sample Metro");
        List<String> five = List.of("Transport", "Groceries", "Rent", "Investments", "Fifth");
        List<String> six = List.of("Transport", "Groceries", "Rent", "Investments", "Fifth", "Sixth");
        String limit = "I can show up to 5 categories and 12 months at once. You can see the rest in Reports.";

        assertThat(lookup.answer(userId, five, OCT.minusMonths(11), OCT).answered()).isTrue();
        assertThat(lookup.answer(userId, six, OCT, OCT)).isEqualTo(new FynLookupResult(false, limit, null));
        assertThat(lookup.answer(userId, List.of(), OCT.minusMonths(12), OCT)).isEqualTo(new FynLookupResult(false, limit, null));
    }

    @Test
    void anotherPersonsRowsNeverAppear() {
        UUID other = user();
        UUID theirs = account(other);
        Transaction t = row("9999", OCT.atDay(4), "Transport", "Their Shop");
        t.setUserId(other);
        t.setAccountId(theirs);
        transactionRepository.save(t);
        buy("80", OCT.atDay(4), "Transport", "Sample Metro");

        assertThat(lookup.answer(userId, List.of(), OCT, OCT).card().total().amount()).isEqualByComparingTo("80");
    }

    /** A month nobody has a statement for has no figure: ₹0 would say nothing was spent. */
    @Test
    void aMonthWithNothingInItHasNoFigure_andTheTotalSaysItIsMissing() {
        buy("100", AUG.atDay(4), "Transport", "Sample Metro");
        buy("250", OCT.atDay(4), "Transport", "Sample Metro");

        for (List<String> asked : List.of(List.of("Transport"), List.<String>of())) {
            FynCard card = lookup.answer(userId, asked, AUG, OCT).card();
            assertThat(card.months()).extracting(Row::label).containsExactly("August 2025", "September 2025", "October 2025");
            assertThat(card.months().get(1).amount()).isNull();
            assertThat(card.months().get(1).partial()).isTrue();
            assertThat(card.months().get(2).amount()).isEqualByComparingTo("250");
            assertThat(card.coverage().note())
                    .isEqualTo("We have nothing from September 2025 yet, so the real figures may be higher.");
        }
    }

    /** Payments are in, just none in this category: that is a real zero. */
    @Test
    void aMonthWithOtherPaymentsKeepsItsZero() {
        buy("100", AUG.atDay(4), "Transport", "Sample Metro");
        buy("40", SEP.atDay(4), "Groceries", "Sample Grocer");
        buy("250", OCT.atDay(4), "Transport", "Sample Metro");

        assertThat(lookup.answer(userId, List.of("Transport"), AUG, OCT).card().months().get(1).amount())
                .isEqualByComparingTo("0");
    }

    private ReportDto reports(YearMonth month) {
        return reportService.forMonth(userId, month.toString());
    }

    private void buy(String amount, LocalDate day, String category, String merchant) {
        transactionRepository.save(row(amount, day, category, merchant));
    }

    private Transaction row(String amount, LocalDate day, String category, String merchant) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(bank);
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setAmount(new BigDecimal(amount));
        t.setTxnDate(day);
        t.setDescription(merchant);
        t.setMerchant(merchant);
        t.setCategoryId(category == null ? null : categories.get(category));
        t.setSource(Transaction.Source.MANUAL);
        return t;
    }

    private UUID user() {
        User u = new User();
        u.setEmail("fyn-spending-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Fyn Spending User");
        return userRepository.save(u).getId();
    }

    private UUID account(UUID owner) {
        Account a = new Account();
        a.setUserId(owner);
        a.setName("Sample Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.ZERO);
        return accountRepository.save(a).getId();
    }

    private UUID category(String name) {
        Category c = new Category();
        c.setUserId(userId);
        c.setName(name);
        return categoryRepository.save(c).getId();
    }

    private void statement(LocalDate from, LocalDate to) {
        StatementImport s = new StatementImport();
        s.setUserId(userId);
        s.setAccountId(bank);
        s.setFileName("sample.pdf");
        s.setSourceFormat("PDF");
        s.setFileContent(new byte[] {1});
        s.setContentHash("fyn-spending-" + UUID.randomUUID());
        s.setStatementPeriodStart(from);
        s.setStatementPeriodEnd(to);
        s.setImportedAt(Instant.now());
        statementImports.save(s);
    }
}
