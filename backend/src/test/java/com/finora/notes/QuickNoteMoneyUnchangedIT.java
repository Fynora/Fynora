package com.finora.notes;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.entity.Subscription;
import com.finora.repository.AccountRepository;
import com.finora.repository.PlanRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.SubscriptionRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.SubscriptionService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The promise on the typing screen, "A note, not a payment. Your totals do not change.", checked against the real
 * server: a person with a bank account and payments writes notes, and every money figure the phone reads comes
 * back exactly as it was. QuickNoteIsolationTest is the other half: it stops new code from reading a note.
 */
class QuickNoteMoneyUnchangedIT extends AbstractIntegrationTest {

    /** Every screen that shows a total, a balance or a spending figure reads one of these. */
    private static final List<String> MONEY_PATHS = List.of(
            "/api/v1/dashboard/summary",
            "/api/v1/accounts",
            "/api/v1/budgets",
            "/api/v1/reports/trend",
            "/api/v1/reports/income-trend",
            "/api/v1/analytics/trend",
            "/api/v1/analytics/top-categories",
            "/api/v1/workspace/dashboard");

    @Autowired private TestRestTemplate rest;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private SubscriptionRepository subscriptions;
    @Autowired private PlanRepository plans;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private JdbcTemplate jdbc;
    private final ObjectMapper mapper = new ObjectMapper();

    private User customer() {
        User user = new User();
        user.setEmail("quick-note-money-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant");
        user.setFullName("Quick Note Money IT Customer");
        user.setAccountScope(User.SCOPE_USER);
        user.setPhoneVerified(true);
        user = userRepository.save(user);
        subscriptionService.provisionFreeSubscription(user.getId());
        // On Plus, so the paid reports are read too: a note must not reach any figure on any plan.
        Subscription plus = subscriptions.findByUserIdOrderByCreatedAtDesc(user.getId()).get(0);
        plus.setPlanId(plans.findByCode("PLUS").orElseThrow().getId());
        plus.setStatus(Subscription.STATUS_ACTIVE);
        plus.setPaymentProvider("RAZORPAY");
        plus.setBillingCycle("MONTHLY");
        plus.setRenewalDate(LocalDate.now(ZoneOffset.UTC).plusDays(20));
        subscriptions.save(plus);
        return user;
    }

    private UUID account(User user) {
        Account account = new Account();
        account.setUserId(user.getId());
        account.setName("Quick note money IT savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(new BigDecimal("41250.75"));
        account.setAccountHolderName("Quick Note Money IT Customer");
        account.setPrimarySource(Account.PrimarySource.MANUAL);
        return accountRepository.save(account).getId();
    }

    private void payment(User user, UUID accountId, String amount, Transaction.Type type, LocalDate date) {
        Transaction t = new Transaction();
        t.setUserId(user.getId());
        t.setAccountId(accountId);
        t.setAmount(new BigDecimal(amount));
        t.setTxnType(type);
        t.setTxnDate(date);
        t.setDescription("Quick note money IT row");
        t.setReconciliationStatus(Transaction.ReconciliationStatus.OK);
        transactionRepository.save(t);
    }

    private ResponseEntity<String> call(User user, HttpMethod method, String path, String json) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return rest.exchange(path, method, new HttpEntity<>(json, headers), String.class);
    }

    /** The answer's {@code data}; the envelope around it carries a time and a request id that differ every call. */
    private JsonNode money(User user, String path) throws Exception {
        ResponseEntity<String> response = call(user, HttpMethod.GET, path, null);
        assertThat(response.getStatusCode()).as("%s: %s", path, response.getBody()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data");
    }

    @Test
    void threeNotesChangeNoBalanceNoPaymentCountAndNoMoneyFigure() throws Exception {
        User user = customer();
        UUID accountId = account(user);
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        payment(user, accountId, "52000.00", Transaction.Type.INCOME, today.withDayOfMonth(1));
        payment(user, accountId, "1800.00", Transaction.Type.EXPENSE, today);
        payment(user, accountId, "640.50", Transaction.Type.EXPENSE, today);
        // A budget whose name is also a word the notes below use: a note must not count toward it.
        assertThat(call(user, HttpMethod.PUT, "/api/v1/budgets", "{\"categoryName\":\"Petrol\",\"monthlyLimit\":5000}")
                .getStatusCode()).isEqualTo(HttpStatus.OK);

        BigDecimal balanceBefore = jdbc.queryForObject("SELECT balance FROM accounts WHERE id = ?", BigDecimal.class, accountId);
        Integer paymentsBefore = jdbc.queryForObject("SELECT count(*) FROM transactions WHERE user_id = ?", Integer.class, user.getId());
        JsonNode[] before = new JsonNode[MONEY_PATHS.size()];
        for (int i = 0; i < before.length; i++) before[i] = money(user, MONEY_PATHS.get(i));
        // Guards the test itself: if the dashboard did not see the payments, "unchanged" below would prove nothing.
        assertThat(before[0].get("monthlyExpense").decimalValue()).as("the dashboard counts the payments made above")
                .isEqualByComparingTo("2440.50");
        assertThat(before[0].get("monthlyIncome").decimalValue()).isEqualByComparingTo("52000");
        assertThat(before[2]).as("the budget set above is listed").hasSize(1);

        for (String note : List.of(
                "{\"amount\":250,\"words\":\"chai\",\"paidWith\":\"BANK\",\"noteDate\":\"" + today + "\",\"idempotencyKey\":\"a\"}",
                "{\"amount\":1200.5,\"words\":\"petrol\",\"paidWith\":\"BANK\",\"noteDate\":\"" + today + "\",\"idempotencyKey\":\"b\"}",
                "{\"amount\":80,\"words\":\"auto\",\"paidWith\":\"CASH\",\"noteDate\":\"" + today + "\",\"idempotencyKey\":\"c\"}")) {
            assertThat(call(user, HttpMethod.POST, "/api/v1/notes", note).getStatusCode()).isEqualTo(HttpStatus.OK);
        }
        assertThat(money(user, "/api/v1/notes").get("total").decimalValue()).isEqualByComparingTo("1530.50");
        assertThat(jdbc.queryForObject("SELECT balance FROM accounts WHERE id = ?", BigDecimal.class, accountId))
                .isEqualByComparingTo(balanceBefore).isEqualByComparingTo("41250.75");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM transactions WHERE user_id = ?", Integer.class, user.getId()))
                .isEqualTo(paymentsBefore).isEqualTo(3);
        for (int i = 0; i < before.length; i++) {
            assertThat(money(user, MONEY_PATHS.get(i))).as(MONEY_PATHS.get(i)).isEqualTo(before[i]);
        }

        jdbc.update("DELETE FROM quick_notes WHERE user_id = ?", user.getId());
    }
}
