package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.ShareLink;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.ShareLinkRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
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
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * GET /insights/page over HTTP and a real database: that it reads the right rows and agrees with Reports.
 * The rules themselves are InsightsPageMathTest's. Every name and amount is invented.
 */
class InsightsPageIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private ShareLinkRepository shareLinkRepository;
    @Autowired private JwtService jwtService;
    @Autowired private com.finora.service.SubscriptionService subscriptionService;
    @Autowired private RefreshTokenRepository refreshTokens;
    private final ObjectMapper mapper = new ObjectMapper();

    private User user;
    private UUID accountId;

    @BeforeEach
    void setUp() {
        user = newUser();
        accountId = newAccount(user);
    }

    private User newUser() {
        User u = new User();
        u.setEmail("insights-page-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant-for-this-test");
        u.setFullName("Insights Page IT User");
        u.setAccountScope(User.SCOPE_USER);
        u.setPhoneVerified(true);
        return userRepository.save(u);
    }

    private UUID newAccount(User owner) {
        Account a = new Account();
        a.setUserId(owner.getId());
        a.setName("Sample Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.ZERO);
        return accountRepository.save(a).getId();
    }

    private UUID category(String name) {
        Category c = new Category();
        c.setUserId(user.getId());
        c.setName(name);
        return categoryRepository.save(c).getId();
    }

    private Transaction pay(UUID categoryId, String amount, String date, String description) {
        Transaction t = new Transaction();
        t.setUserId(user.getId());
        t.setAccountId(accountId);
        t.setCategoryId(categoryId);
        t.setAmount(new BigDecimal(amount));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setTxnDate(LocalDate.parse(date));
        t.setDescription(description);
        return transactionRepository.save(t);
    }

    private ResponseEntity<String> get(String path, User as) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, as));
        return restTemplate.exchange(path, HttpMethod.GET, new HttpEntity<>(headers), String.class);
    }

    private JsonNode data(String path, User as) throws Exception {
        ResponseEntity<String> response = get(path, as);
        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data");
    }

    /** Two whole months with everything that changes a total: a refund, a shared bill, a card bill, an
     *  unlinked refund larger than its category, a transfer and an investment. */
    private void twoMonths() {
        UUID food = category("Food"), rent = category("Rent"), bills = category("Credit Card bill"), fuel = category("Fuel");
        pay(food, "2000", "2026-08-01", "POS SAMPLE CAFE");
        pay(rent, "10000", "2026-08-31", "Sample rent");
        Transaction order = pay(food, "5000.50", "2026-09-04", "POS SAMPLE CAFE");
        Transaction refund = pay(food, "1000.25", "2026-09-09", "Refund sample cafe");
        refund.setTxnType(Transaction.Type.INCOME);
        refund.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        refund.setRefundOfTransactionId(order.getId());
        transactionRepository.save(refund);
        Transaction bill = pay(rent, "30000", "2026-09-01", "Sample rent");
        Transaction share = pay(rent, "15000", "2026-09-02", "UPI flatmate");
        share.setTxnType(Transaction.Type.INCOME);
        share.setCounterpartyKey("vpa:flatmate.a");
        share.setCounterpartyType(CounterpartyType.PERSON);
        transactionRepository.save(share);
        shareLinkRepository.save(new ShareLink(user.getId(), share.getId(), bill.getId(), new BigDecimal("15000")));
        pay(bills, "8000", "2026-09-10", "Sample card payment");
        Transaction loose = pay(fuel, "700", "2026-09-11", "REFUND SAMPLE FUEL");
        loose.setTxnType(Transaction.Type.INCOME);
        transactionRepository.save(loose);
        pay(fuel, "250", "2026-09-12", "POS SAMPLE FUEL");
        Transaction own = pay(null, "9999", "2026-09-13", "Own transfer");
        own.setTransfer(true);
        own.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        transactionRepository.save(own);
        Transaction sip = pay(null, "4444", "2026-09-14", "Sample fund");
        sip.setReconciliationStatus(Transaction.ReconciliationStatus.INVESTMENT_TRANSFER);
        transactionRepository.save(sip);
        pay(food, "10", "2026-09-30", "POS SAMPLE CAFE");
    }

    @Test
    void theTotalIsReportsTotal_andTheStepsAddUp() throws Exception {
        twoMonths();

        JsonNode page = data("/api/v1/insights/page?month=2026-09", user);
        JsonNode report = data("/api/v1/reports?month=2026-09", user);

        assertThat(page.get("total").decimalValue()).isEqualByComparingTo(report.get("expense").decimalValue());
        assertThat(page.get("state").asText()).isEqualTo("COMPARE_ONE");
        JsonNode c = page.get("comparison");
        assertThat(c.get("cardBillsNote").asText()).isEqualTo("Card bills of ₹8,000 are not compared.");
        BigDecimal sum = c.get("everythingElse").decimalValue();
        for (JsonNode s : c.get("steps")) sum = sum.add(s.get("change").decimalValue());
        assertThat(sum).isEqualByComparingTo(c.get("difference").decimalValue());
        assertThat(page.get("moneyBack")).hasSize(1);
        // The newest month is the default.
        assertThat(data("/api/v1/insights/page", user).get("month").asText()).isEqualTo("2026-09");
    }

    @Test
    void everyMonthAgreesWithReportsOnWhetherItIsWhole() throws Exception {
        twoMonths();
        pay(null, "100", "2026-10-05", "POS SAMPLE CAFE");

        assertThat(data("/api/v1/insights/page?month=2026-10", user).get("state").asText()).isEqualTo("UNFINISHED");
        for (JsonNode point : data("/api/v1/reports/trend?months=3", user)) {
            boolean partial = data("/api/v1/insights/page?month=" + point.get("month").asText(), user)
                    .get("state").asText().equals("UNFINISHED");
            if (!point.get("month").asText().equals("2026-08")) assertThat(partial).isEqualTo(!point.get("complete").asBoolean());
        }
    }

    private ResponseEntity<String> ask(String body, User as) {
        HttpHeaders headers = new HttpHeaders();
        if (as != null) headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, as));
        headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
        return restTemplate.exchange("/api/v1/insights/page/answer", HttpMethod.POST, new HttpEntity<>(body, headers), String.class);
    }

    @Test
    void anAnswerInAisWords_isNotOfferedToACustomerOutsideTheAudience_andNeverAnError() throws Exception {
        twoMonths();
        user.recordAiProcessingConsent(true, java.time.Instant.now());
        user = userRepository.save(user);
        JsonNode page = data("/api/v1/insights/page?month=2026-09", user);
        assertThat(page.get("questions").get(0).get("id").asText()).isEqualTo("HIGHER");
        assertThat(page.get("aiAnswers").asBoolean()).isFalse();
        ResponseEntity<String> answer = ask("{\"question\":\"HIGHER\",\"month\":\"2026-09\"}", user);
        assertThat(answer.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode view = mapper.readTree(answer.getBody()).get("data");
        assertThat(view.get("status").asText()).isEqualTo("none");
        assertThat(view.get("writtenByAi").asBoolean()).isFalse();

        assertThat(ask("{\"question\":\"WHO\"}", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(ask("{\"month\":\"2026-09\"}", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(ask("{\"question\":\"HIGHER\",\"month\":\"2026-13\"}", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(ask("{\"question\":\"HIGHER\"}", null).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void aPageForAnInternalAccountThatSaidYes_offersAiAnswers() throws Exception {
        twoMonths();
        user.setInternalAccount(true);
        user = userRepository.save(user);
        subscriptionService.provisionFreeSubscription(user.getId());
        assertThat(data("/api/v1/insights/page?month=2026-09", user).get("aiAnswers").asBoolean()).as("no consent yet").isFalse();
        user.recordAiProcessingConsent(true, java.time.Instant.now());
        user = userRepository.save(user);
        assertThat(data("/api/v1/insights/page?month=2026-09", user).get("aiAnswers").asBoolean()).isTrue();
        // This server has no key for the model: the page keeps its own answer.
        assertThat(ask("{\"question\":\"HIGHER\",\"month\":\"2026-09\"}", user).getBody()).contains("\"none\"");
    }

    @Test
    void nothingToShowIsAnAnswer_notAnError() throws Exception {
        User fresh = newUser();
        JsonNode none = data("/api/v1/insights/page", fresh);
        assertThat(none.get("state").asText()).isEqualTo("EMPTY");
        assertThat(none.get("month").isNull()).isTrue();

        twoMonths();
        assertThat(data("/api/v1/insights/page?month=2020-01", user).get("state").asText()).isEqualTo("EMPTY");
        assertThat(data("/api/v1/insights/page?month=2026-07", user).get("state").asText()).isEqualTo("EMPTY");
        // Another person's rows are never read.
        JsonNode asked = data("/api/v1/insights/page?month=2026-09", fresh);
        assertThat(asked.get("state").asText()).isEqualTo("EMPTY");
        assertThat(asked.get("month").isNull()).isTrue();
    }

    @Test
    void aMonthThatCannotExistIsRefused_andSoIsNoSignIn() {
        assertThat(get("/api/v1/insights/page?month=2026-13", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(restTemplate.getForEntity("/api/v1/insights/page", String.class).getStatusCode().value()).isIn(401, 403);
    }
}
