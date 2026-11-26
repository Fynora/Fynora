package com.finora.budgets;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import com.finora.util.UserZone;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * How far a customer's spending is recorded (BudgetDto.spendRecordedThrough), against real Postgres.
 * Found 2026-11-26: the Budgets screen worked its pace out to today from statements that stopped
 * weeks earlier, and said "On track, ₹1,750 a day safe" from half a month of spending.
 */
class BudgetSpendRecordedThroughIT extends AbstractIntegrationTest {

    @Autowired private BudgetService budgetService;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private StatementImportRepository statementImportRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private TestRestTemplate restTemplate;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;

    private final LocalDate today = LocalDate.now(UserZone.DEFAULT);

    private User user() {
        User user = new User();
        user.setEmail("budget-recorded-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Budget Recorded IT User");
        user.setAccountScope(User.SCOPE_USER);
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    private UUID account(UUID userId, String name) {
        Account account = new Account();
        account.setUserId(userId);
        account.setName(name);
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.valueOf(1000));
        return accountRepository.save(account).getId();
    }

    private StatementImport statement(UUID userId, UUID accountId, LocalDate periodEnd) {
        StatementImport s = new StatementImport();
        s.setUserId(userId);
        s.setAccountId(accountId);
        s.setFileName("statement.csv");
        s.setFileContent(new byte[]{1});
        s.setContentHash("recorded-it-" + UUID.randomUUID());
        s.setStatementPeriodEnd(periodEnd);
        return statementImportRepository.save(s);
    }

    private Transaction spend(UUID userId, UUID accountId, LocalDate date, UUID statementId) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnDate(date);
        t.setAmount(BigDecimal.valueOf(100));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setDescription("SAMPLE MART " + UUID.randomUUID());
        t.setSource(statementId == null ? Transaction.Source.MANUAL : Transaction.Source.CSV_IMPORT);
        t.setStatementImportId(statementId);
        return transactionRepository.save(t);
    }

    private LocalDate recordedThrough(UUID userId) {
        List<UUID> live = accountRepository.findByUserId(userId).stream().map(Account::getId).toList();
        return budgetService.spendRecordedThrough(userId, live, today);
    }

    @Test
    void aStatementAccountReachesTheLaterOfItsPrintedEndAndItsLastRow_andAHandKeptAccountIsIgnored() {
        UUID userId = user().getId();
        UUID savings = account(userId, "Savings");
        StatementImport s = statement(userId, savings, today.minusDays(10));
        spend(userId, savings, today.minusDays(12), s.getId());
        // Cash kept by hand, last entry 20 days ago: it has no statement to fall behind, so it says
        // nothing. Counted, it would reach least far and pull the answer back to its date.
        spend(userId, account(userId, "Cash"), today.minusDays(20), null);

        assertThat(recordedThrough(userId)).isEqualTo(today.minusDays(10));

        // A later row than the printed end (a plain CSV appended to the account) moves it on.
        StatementImport plain = statement(userId, savings, null);
        spend(userId, savings, today.minusDays(3), plain.getId());
        assertThat(recordedThrough(userId)).isEqualTo(today.minusDays(3));
    }

    @Test
    void theAccountThatReachesLeastFarDecides_amongThoseStillImported() {
        UUID userId = user().getId();
        UUID savings = account(userId, "Savings");
        UUID card = account(userId, "Card");
        UUID closed = account(userId, "Closed card");
        statement(userId, savings, today.minusDays(1));
        statement(userId, card, today.minusDays(20));
        // Reaches no further than the month before last: stopped being imported, so it is left out.
        statement(userId, closed, today.withDayOfMonth(1).minusMonths(1).minusDays(1));

        assertThat(recordedThrough(userId)).isEqualTo(today.minusDays(20));
    }

    @Test
    void whenEveryStatementAccountHasStopped_theLatestAnyReachesIsTheAnswer() {
        UUID userId = user().getId();
        LocalDate older = today.withDayOfMonth(1).minusMonths(3);
        LocalDate newer = today.withDayOfMonth(1).minusMonths(2);
        statement(userId, account(userId, "Savings"), older);
        statement(userId, account(userId, "Card"), newer);

        assertThat(recordedThrough(userId)).isEqualTo(newer);
    }

    @Test
    void neverPastToday_deletedRowsAndOtherPeoplesStatementsDoNotCount() {
        UUID userId = user().getId();
        UUID savings = account(userId, "Savings");
        // A printed period that runs to the month's end, imported before it ends.
        statement(userId, savings, today.plusDays(4));
        assertThat(recordedThrough(userId)).isEqualTo(today);

        UUID other = user().getId();
        UUID otherAccount = account(other, "Savings");
        StatementImport deletedOnly = statement(other, otherAccount, today.minusDays(2));
        Transaction deletedRow = spend(other, otherAccount, today.minusDays(1), deletedOnly.getId());
        transactionRepository.delete(deletedRow);
        statementImportRepository.delete(deletedOnly);
        assertThat(recordedThrough(other)).as("its only statement deleted: nothing to go on").isNull();
        assertThat(recordedThrough(userId)).isEqualTo(today);
    }

    @Test
    void nothingToGoOn_isNull() {
        UUID noAccounts = user().getId();
        assertThat(budgetService.spendRecordedThrough(noAccounts, List.of(), today)).isNull();
        UUID handKeptOnly = user().getId();
        spend(handKeptOnly, account(handKeptOnly, "Cash"), today.minusDays(30), null);
        assertThat(recordedThrough(handKeptOnly)).isNull();
    }

    @Test
    void theBudgetsListCarriesTheDate_onEveryBudget_andASavedBudgetToo() throws Exception {
        User user = user();
        statement(user.getId(), account(user.getId(), "Savings"), today.minusDays(9));
        String expected = today.minusDays(9).toString();

        ResponseEntity<String> saved = call(HttpMethod.PUT, "/api/v1/budgets",
                "{\"categoryName\":\"Groceries\",\"monthlyLimit\":5000}", user);
        assertThat(saved.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(new ObjectMapper().readTree(saved.getBody()).get("data").get("spendRecordedThrough").asText())
                .isEqualTo(expected);
        call(HttpMethod.PUT, "/api/v1/budgets", "{\"categoryName\":\"Fuel\",\"monthlyLimit\":2000}", user);

        JsonNode list = new ObjectMapper().readTree(call(HttpMethod.GET, "/api/v1/budgets", null, user).getBody()).get("data");
        assertThat(list).hasSize(2);
        for (JsonNode b : list) assertThat(b.get("spendRecordedThrough").asText()).isEqualTo(expected);
    }

    private ResponseEntity<String> call(HttpMethod method, String path, String body, User user) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return restTemplate.exchange(path, method, new HttpEntity<>(body, headers), String.class);
    }
}
