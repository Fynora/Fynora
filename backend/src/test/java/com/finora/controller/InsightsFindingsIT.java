package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.dto.AdminDtos.FeatureFlagDto;
import com.finora.entity.Account;
import com.finora.entity.Merchant;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.MerchantRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.FeatureFlagService;
import com.finora.testsupport.TestSessions;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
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
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The new page's findings on GET /insights/look-at over HTTP and a real database: that they are sent only to an app
 * that asks, only with their switch on, and that Done, Undo and Check later move them. The rules themselves are
 * InsightFindingsTest's. Every name and amount is invented.
 */
class InsightsFindingsIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private MerchantRepository merchantRepository;
    @Autowired private FeatureFlagService featureFlags;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private JwtService jwtService;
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
        u.setEmail("insights-findings-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant-for-this-test");
        u.setFullName("Insights Findings IT User");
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

    private Transaction pay(String amount, String date, String description, UUID merchantId) {
        Transaction t = new Transaction();
        t.setUserId(user.getId());
        t.setAccountId(accountId);
        t.setMerchantId(merchantId);
        t.setCounterpartyType(merchantId == null ? CounterpartyType.UNKNOWN : CounterpartyType.BUSINESS);
        t.setAmount(new BigDecimal(amount));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setTxnDate(LocalDate.parse(date));
        t.setDescription(description);
        return transactionRepository.save(t);
    }

    private UUID shop(String name) {
        Merchant m = new Merchant();
        m.setUserId(user.getId());
        m.setCanonicalName(name);
        return merchantRepository.save(m).getId();
    }

    private void switchFindings(boolean on) {
        for (FeatureFlagDto f : featureFlags.list()) {
            if (f.key().equals("INSIGHT_EQUAL_PAYMENTS") || f.key().equals("INSIGHT_BANK_CHARGES")) {
                featureFlags.setEnabled(user.getId(), UUID.fromString(f.id()), on);
            }
        }
    }

    @AfterEach
    void switchedOffForTheNextTest() { switchFindings(false); }

    private ResponseEntity<String> call(HttpMethod method, String path, String body) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return restTemplate.exchange(path, method, new HttpEntity<>(body, headers), String.class);
    }

    private JsonNode rows(String query) throws Exception {
        ResponseEntity<String> response = call(HttpMethod.GET, "/api/v1/insights/look-at?month=2026-11" + query, null);
        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data").get("rows");
    }

    private static List<String> kinds(JsonNode rows) {
        List<String> out = new ArrayList<>();
        rows.forEach(r -> out.add(r.get("kind").asText()));
        return out;
    }

    private static final String ASK = "&also=PAGE_V2,EQUAL_PAYMENTS,BANK_CHARGE,PRICE_CHANGE";

    private void november() {
        UUID gym = shop("Fit Sample Gym"), stream = shop("Sample Stream");
        for (String ref : new String[] {"REF1", "REF2"}) {
            Transaction t = pay("1299", "2026-11-09", "POS FIT SAMPLE GYM", gym);
            t.setReferenceNumber(ref);
            transactionRepository.save(t);
        }
        pay("500", "2026-11-18", "MIN BAL CHG", null);
        pay("90", "2026-11-18", "GST", null);
        pay("499", "2026-09-05", "POS SAMPLE STREAM", stream);
        pay("499", "2026-10-05", "POS SAMPLE STREAM", stream);
        pay("649", "2026-11-05", "POS SAMPLE STREAM", stream);
    }

    @Test
    void sentOnlyToAnAppThatAsks_andOnlyWhenSwitchedOn() throws Exception {
        november();
        assertThat(kinds(rows(ASK))).containsExactly("price-change");
        switchFindings(true);
        JsonNode rows = rows(ASK);
        assertThat(kinds(rows)).containsExactly("equal-payments", "bank-charge", "price-change");
        assertThat(rows.get(0).get("title").asText()).isEqualTo("Two payments of ₹1,299 to Fit Sample Gym.");
        assertThat(rows.get(0).get("payments")).hasSize(2);
        assertThat(rows.get(1).get("detail").asText()).isEqualTo("A low balance fee of ₹500, plus ₹90 GST, on 18 November.");
        assertThat(rows.get(1).get("accountName").asText()).isEqualTo("Sample Savings");

        for (String old : new String[] {"", "&also=REPAY_CHECK", "&also=SOMETHING_NEWER"}) {
            for (JsonNode r : rows(old)) {
                assertThat(r.get("kind").asText()).isNotIn("equal-payments", "bank-charge", "price-change");
                assertThat(r.has("title")).isFalse();
                assertThat(r.has("payments")).isFalse();
                assertThat(r.has("saved")).isFalse();
            }
        }
    }

    @Test
    void doneUndoAndCheckLater() throws Exception {
        november();
        switchFindings(true);
        String row = "{\"kind\":\"BANK_CHARGE\",\"itemKey\":\"" + rows(ASK).get(1).get("ackItemKey").asText() + "\"}";

        assertThat(call(HttpMethod.PUT, "/api/v1/insights/saved", row).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(kinds(rows(ASK))).containsExactly("equal-payments", "price-change", "bank-charge");
        assertThat(rows(ASK).get(2).get("saved").asBoolean()).isTrue();

        assertThat(call(HttpMethod.POST, "/api/v1/insights/acknowledgements", row).getStatusCode().is2xxSuccessful()).isTrue();
        assertThat(kinds(rows(ASK))).containsExactly("equal-payments", "price-change");
        assertThat(call(HttpMethod.DELETE, "/api/v1/insights/acknowledgements", row).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(kinds(rows(ASK))).contains("bank-charge");
    }
}
