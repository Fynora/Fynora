package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.FynCoverage.CoverageStatus;
import com.finora.util.UserZone;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** What Fyn says about the statements behind an answer, over real statements and payments. The year is a
 *  past one, so a statement's dates are always over whatever day this runs; notes therefore name the year. */
class FynCoverageReaderIT extends AbstractIntegrationTest {

    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private StatementImportRepository statementImports;
    @Autowired private FynCoverageReader reader;

    private static final YearMonth SEP = YearMonth.of(2025, 9);
    private static final YearMonth OCT = YearMonth.of(2025, 10);
    private static final YearMonth NOV = YearMonth.of(2025, 11);

    private UUID userId;
    private UUID bank;

    @BeforeEach
    void setUp() {
        userId = user();
        bank = account(userId, "Sample Savings", Account.Type.SAVINGS);
    }

    @Test
    void complete_whenPrintedStatementsHoldEveryDay() {
        statement(bank, SEP.atDay(1), OCT.atEndOfMonth());
        pay(bank, SEP.atDay(4));
        pay(bank, OCT.atDay(28));

        FynCoverage october = reader.forMonths(userId, OCT, OCT, true);
        assertThat(october.status()).isEqualTo(CoverageStatus.COMPLETE);
        assertThat(october.note()).isEqualTo("October 2025 is complete.");
        assertThat(october.through()).isEqualTo(OCT.atEndOfMonth());
        assertThat(october.offerStatement()).isFalse();
        assertThat(reader.forMonths(userId, SEP, OCT, true).note()).isEqualTo("September to October 2025 is complete.");
    }

    @Test
    void noStatement_whenNothingCoversThePeriod() {
        statement(bank, SEP.atDay(1), SEP.atEndOfMonth());
        pay(bank, SEP.atDay(4));

        FynCoverage november = reader.forMonths(userId, NOV, NOV, true);

        assertThat(november).isEqualTo(new FynCoverage(CoverageStatus.NO_STATEMENT,
                "We don't have a statement covering November 2025 yet.", null, true));
    }

    @Test
    void noStatement_whenThereIsNoAccount() {
        assertThat(reader.forMonths(user(), OCT, OCT, true).status()).isEqualTo(CoverageStatus.NO_STATEMENT);
    }

    @Test
    void aStatementWithNoPaymentsStillCounts() {
        statement(bank, SEP.atDay(1), NOV.atEndOfMonth());
        pay(bank, SEP.atDay(4));
        pay(bank, NOV.atDay(4));

        assertThat(reader.forMonths(userId, OCT, OCT, true).status()).isEqualTo(CoverageStatus.COMPLETE);
    }

    @Test
    void gap_namesTheDaysAndTheAccount() {
        statement(bank, OCT.atDay(1), NOV.atDay(4));
        statement(bank, NOV.atDay(13), NOV.atEndOfMonth());
        pay(bank, OCT.atDay(4));
        pay(bank, NOV.atDay(20));

        FynCoverage november = reader.forMonths(userId, NOV, NOV, true);

        assertThat(november).isEqualTo(new FynCoverage(CoverageStatus.GAP,
                "5 to 12 November 2025 is missing for your Sample Savings.", null, true));
    }

    @Test
    void aGapOutsideTheMonthIsIgnored() {
        statement(bank, SEP.atDay(1), OCT.atEndOfMonth());
        statement(bank, NOV.atDay(13), NOV.atEndOfMonth());
        pay(bank, SEP.atDay(4));
        pay(bank, OCT.atDay(4));
        pay(bank, NOV.atDay(20));

        assertThat(reader.forMonths(userId, OCT, OCT, true).status()).isEqualTo(CoverageStatus.COMPLETE);
    }

    @Test
    void aGapTouchingOnlyTheFirstDayCounts() {
        statement(bank, SEP.atDay(1), OCT.atDay(27));
        statement(bank, NOV.atDay(2), NOV.atEndOfMonth());
        pay(bank, SEP.atDay(4));
        pay(bank, NOV.atDay(20));

        assertThat(reader.forMonths(userId, NOV, NOV, true).note())
                .isEqualTo("28 October to 1 November 2025 is missing for your Sample Savings.");
    }

    @Test
    void stopsEarly_namesTheAccountThatStops() {
        UUID card = accountWithABillBehind();

        FynCoverage october = reader.forMonths(userId, OCT, OCT, true);

        assertThat(card).isNotNull();
        assertThat(october).isEqualTo(new FynCoverage(CoverageStatus.STOPS_EARLY,
                "Your Sample Card statement ends on 11 October 2025, so the real figures may be higher.",
                OCT.atDay(11), true));
    }

    @Test
    void balancesNeverSayMayBeHigher() {
        accountWithABillBehind();

        assertThat(reader.forMonths(userId, OCT, OCT, false).note())
                .isEqualTo("Your Sample Card statement ends on 11 October 2025.");
    }

    @Test
    void notKnown_forPaymentsWithNoPrintedPeriod() {
        pay(bank, OCT.atDay(4));
        pay(bank, OCT.atDay(20));

        assertThat(reader.forMonths(userId, OCT, OCT, true)).isEqualTo(new FynCoverage(CoverageStatus.NOT_KNOWN, null, null, false));
    }

    @Test
    void aMonthInProgressIsNeverComplete() {
        YearMonth now = YearMonth.now(UserZone.DEFAULT);
        statement(bank, now.minusMonths(1).atDay(1), now.atEndOfMonth());
        pay(bank, now.minusMonths(1).atDay(4));
        pay(bank, now.atDay(1));

        assertThat(reader.forMonths(userId, now, now, true).status()).isNotEqualTo(CoverageStatus.COMPLETE);
    }

    @Test
    void anotherPersonsStatementsAreIgnored() {
        UUID other = user();
        UUID theirs = account(other, "Their Savings", Account.Type.SAVINGS);
        statement(other, theirs, OCT.atDay(1), OCT.atEndOfMonth());
        pay(other, theirs, OCT.atDay(4));

        assertThat(reader.forMonths(userId, OCT, OCT, true).status()).isEqualTo(CoverageStatus.NO_STATEMENT);
        assertThat(reader.balanceDates(userId, accountRepository.findByUserId(userId))).isEmpty();
    }

    @Test
    void balanceDates_areEachAccountsOwn_andATypedBalanceIsFromTheDayItWasTyped() {
        UUID card = accountWithABillBehind();
        Account typed = accountRepository.findById(account(userId, "Sample Wallet", Account.Type.WALLET)).orElseThrow();
        typed.setBalanceTypedAt(Instant.parse("2025-11-20T06:00:00Z"));
        accountRepository.save(typed);

        assertThat(reader.balanceDates(userId, accountRepository.findByUserId(userId))).containsOnly(
                java.util.Map.entry(bank, OCT.atEndOfMonth()), java.util.Map.entry(card, OCT.atDay(11)),
                java.util.Map.entry(typed.getId(), NOV.atDay(20)));
    }

    /** A file with no printed period says nothing about the days between two of its payments. */
    @Test
    void aMonthOnlyPaymentsSpeakForIsNeverCalledComplete() {
        pay(bank, SEP.atDay(4));
        pay(bank, OCT.atDay(4));
        pay(bank, NOV.atDay(4));

        assertThat(reader.forMonths(userId, OCT, OCT, true)).isEqualTo(new FynCoverage(CoverageStatus.NOT_KNOWN, null, null, false));
    }

    @Test
    void oneAccountWithNoPrintedPeriodKeepsAMonthFromBeingCalledComplete() {
        statement(bank, SEP.atDay(1), NOV.atEndOfMonth());
        pay(bank, SEP.atDay(4));
        pay(bank, NOV.atDay(4));
        pay(account(userId, "Sample Wallet", Account.Type.WALLET), OCT.atDay(9));

        assertThat(reader.forMonths(userId, OCT, OCT, true).status()).isEqualTo(CoverageStatus.NOT_KNOWN);
    }

    @Test
    void monthsMissing_inTheMiddleWithNoPrintedPeriods() {
        pay(bank, SEP.atDay(4));
        pay(bank, NOV.atDay(4));
        pay(bank, NOV.plusMonths(1).atDay(4));

        assertThat(reader.forMonths(userId, SEP, NOV, true)).isEqualTo(new FynCoverage(CoverageStatus.MONTHS_MISSING,
                "We have nothing from October 2025 yet, so the real figures may be higher.", null, true));
    }

    @Test
    void monthsMissing_beforeAndAfterTheRecords() {
        statement(bank, SEP.atDay(1), OCT.atEndOfMonth());
        pay(bank, SEP.atDay(4));
        pay(bank, OCT.atDay(28));

        assertThat(reader.forMonths(userId, YearMonth.of(2025, 6), YearMonth.of(2025, 12), true).note()).isEqualTo(
                "We have nothing from June to August 2025 or November to December 2025 yet, so the real figures may be higher.");
    }

    @Test
    void monthsMissing_keepsTheGapInAnotherMonth_butDoesNotRepeatItsOwn() {
        statement(bank, SEP.atDay(1), SEP.atDay(20));
        statement(bank, SEP.atDay(25), SEP.atEndOfMonth());
        statement(bank, NOV.atDay(1), NOV.atEndOfMonth());
        pay(bank, SEP.atDay(4));
        pay(bank, NOV.atDay(4));

        assertThat(reader.forMonths(userId, SEP, NOV, true).note()).isEqualTo(
                "We have nothing from October 2025 yet, so the real figures may be higher. "
                        + "21 to 24 September 2025 is missing for your Sample Savings.");
        assertThat(reader.forMonths(userId, OCT, NOV, true).note())
                .isEqualTo("We have nothing from October 2025 yet, so the real figures may be higher.");
    }

    @Test
    void startsLate_whenTheFirstStatementBeginsInsideTheMonth() {
        statement(bank, SEP.atDay(15), OCT.atEndOfMonth());
        pay(bank, SEP.atDay(18));
        pay(bank, OCT.atDay(28));

        assertThat(reader.forMonths(userId, SEP, OCT, true)).isEqualTo(new FynCoverage(CoverageStatus.STARTS_LATE,
                "Your statements start on 15 September 2025, so the real figures may be higher.", null, true));
        assertThat(reader.forMonths(userId, OCT, OCT, true).status()).isEqualTo(CoverageStatus.COMPLETE);
    }

    /** There is no statement to add for a month that has not begun. */
    @Test
    void aMonthAheadOffersNoStatement_andIsNotCalledMissing() {
        pay(bank, OCT.atDay(4));
        YearMonth now = YearMonth.now(UserZone.DEFAULT);
        pay(bank, now.atDay(1));

        assertThat(reader.forMonths(userId, now.plusYears(1), now.plusYears(1), true).offerStatement()).isFalse();
        assertThat(reader.forMonths(userId, now, now.plusMonths(2), true).status()).isEqualTo(CoverageStatus.NOT_KNOWN);
    }

    @Test
    void hasNothing_isTrueOnlyWithNoPaymentAndNoStatement() {
        statement(bank, OCT.atDay(1), OCT.atEndOfMonth());
        pay(bank, SEP.atDay(4));

        var nothing = reader.monthsWithNothing(userId, SEP, NOV);

        assertThat(nothing).containsExactly(NOV);
    }

    /** The bank account holds September and October in full; the card's statement stops on 11 October. */
    @Test
    void covered_namesEachAccountAStatementSpeaksFor() {
        assertThat(reader.covered(userId)).as("no statement yet").isNull();
        accountWithABillBehind();
        account(userId, "Sample Cash", Account.Type.WALLET);

        assertThat(reader.covered(userId))
                .isEqualTo("From your statements: Sample Card to 11 October 2025, Sample Savings to 31 October 2025.");
    }

    private UUID accountWithABillBehind() {
        statement(bank, SEP.atDay(1), OCT.atEndOfMonth());
        pay(bank, SEP.atDay(4));
        pay(bank, OCT.atDay(28));
        UUID card = account(userId, "Sample Card", Account.Type.CREDIT_CARD);
        statement(card, SEP.atDay(12), OCT.atDay(11));
        pay(card, SEP.atDay(20));
        pay(card, OCT.atDay(5));
        return card;
    }

    private UUID user() {
        User u = new User();
        u.setEmail("fyn-coverage-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Fyn Coverage User");
        return userRepository.save(u).getId();
    }

    private UUID account(UUID owner, String name, Account.Type type) {
        Account a = new Account();
        a.setUserId(owner);
        a.setName(name);
        a.setAccountType(type);
        a.setBalance(BigDecimal.ZERO);
        return accountRepository.save(a).getId();
    }

    private void statement(UUID accountId, LocalDate from, LocalDate to) {
        statement(userId, accountId, from, to);
    }

    private void statement(UUID owner, UUID accountId, LocalDate from, LocalDate to) {
        StatementImport s = new StatementImport();
        s.setUserId(owner);
        s.setAccountId(accountId);
        s.setFileName("sample.pdf");
        s.setSourceFormat("PDF");
        s.setFileContent(new byte[] {1});
        s.setContentHash("fyn-coverage-" + UUID.randomUUID());
        s.setStatementPeriodStart(from);
        s.setStatementPeriodEnd(to);
        s.setImportedAt(Instant.now());
        statementImports.save(s);
    }

    private void pay(UUID accountId, LocalDate day) {
        pay(userId, accountId, day);
    }

    private void pay(UUID owner, UUID accountId, LocalDate day) {
        Transaction t = new Transaction();
        t.setUserId(owner);
        t.setAccountId(accountId);
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setAmount(new BigDecimal("100.00"));
        t.setTxnDate(day);
        t.setDescription("Sample payment");
        t.setSource(Transaction.Source.MANUAL);
        transactionRepository.save(t);
    }
}
