package com.finora.transactions;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * An edit made from an out-of-date copy of a payment is refused, over real HTTP. The version a client
 * is given must be the one in the database once the request is done: one that is behind would have the
 * client's very next save refused for no reason.
 */
class StaleEditIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private JdbcTemplate jdbc;
    private final ObjectMapper mapper = new ObjectMapper();

    private User user;
    private UUID accountId;

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("stale-edit-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant-for-this-test");
        u.setFullName("Stale Edit IT");
        u.setPhoneVerified(true);
        user = userRepository.save(u);
        accountId = account();
    }

    @Test
    void anOldVersionIsRefusedAndNothingChanges() throws Exception {
        JsonNode opened = create("2026-07-10", "SAMPLE SHOP", "450", "EXPENSE", accountId);
        UUID id = id(opened);
        current(send(HttpMethod.PATCH, "/" + id + "/category", "{\"category\":\"Travel\",\"applyTo\":\"ONLY_THIS\"}"));
        BigDecimal balance = balance();

        ResponseEntity<String> refused = put(id, "{\"amount\":999,\"notes\":\"late\",\"version\":" + version(opened) + "}");

        assertThat(refused.getStatusCode().value()).as(refused.getBody()).isEqualTo(409);
        assertThat(mapper.readTree(refused.getBody()).get("errorCode").asText()).isEqualTo("TXN_037");
        Transaction t = transactionRepository.findById(id).orElseThrow();
        assertThat(t.getAmount()).isEqualByComparingTo("450");
        assertThat(t.getNotes()).isNotEqualTo("late");
        assertThat(balance()).isEqualByComparingTo(balance);
    }

    @Test
    void aVersionFromTheFutureIsRefusedToo() throws Exception {
        JsonNode opened = create("2026-07-10", "SAMPLE SHOP", "450", "EXPENSE", accountId);
        assertThat(put(id(opened), "{\"amount\":999,\"version\":" + (version(opened) + 5) + "}").getStatusCode().value())
                .isEqualTo(409);
    }

    @Test
    void noVersionSavesAsBefore() throws Exception {
        UUID id = id(create("2026-07-10", "SAMPLE SHOP", "450", "EXPENSE", accountId));
        current(send(HttpMethod.PATCH, "/" + id + "/category", "{\"category\":\"Travel\"}"));
        assertThat(current(put(id, "{\"amount\":460}")).get("amount").decimalValue()).isEqualByComparingTo("460");
        assertThat(current(put(id, "{\"amount\":470,\"version\":null}")).get("amount").decimalValue()).isEqualByComparingTo("470");
    }

    @Test
    void theCurrentVersionSavesAndTheAnswersVersionIsHigher() throws Exception {
        JsonNode opened = create("2026-07-10", "SAMPLE SHOP", "450", "EXPENSE", accountId);
        JsonNode saved = current(put(id(opened), "{\"amount\":460,\"version\":" + version(opened) + "}"));
        assertThat(version(saved)).isGreaterThan(version(opened));
    }

    /** The first save makes a duplicate, so reconciliation writes the row again after the edit. */
    @Test
    void theVersionInAnAnswerCanBeUsedStraightAway() throws Exception {
        create("2026-07-10", "SAMPLE SHOP", "450", "EXPENSE", accountId);
        JsonNode second = create("2026-07-10", "SAMPLE SHOP", "451", "EXPENSE", accountId);
        UUID id = id(second);

        JsonNode twin = current(put(id, "{\"amount\":450,\"version\":" + version(second) + "}"));
        assertThat(twin.get("reconciliationStatus").asText()).isEqualTo("DUPLICATE");
        JsonNode apart = current(put(id, "{\"amount\":452,\"version\":" + version(twin) + "}"));
        current(put(id, "{\"notes\":\"ok\",\"version\":" + version(apart) + "}"));
    }

    /** Every request that answers with the payment gives the version that is really stored. */
    @Test
    void everyAnswerCarriesTheStoredVersion() throws Exception {
        UUID other = account();
        UUID id = id(create("2026-07-10", "SAMPLE SHOP", "450", "EXPENSE", accountId));
        UUID twin = id(create("2026-07-10", "SAMPLE SHOP", "450", "EXPENSE", accountId));
        UUID in = id(create("2026-08-20", "SAMPLE MONEY IN", "777", "INCOME", other));
        UUID out = id(create("2026-06-01", "SAMPLE MONEY OUT", "777", "EXPENSE", accountId));
        UUID back = id(create("2026-07-12", "SAMPLE SHOP REFUND", "100", "INCOME", accountId));

        current(send(HttpMethod.POST, "/" + twin + "/not-duplicate", null));
        current(send(HttpMethod.PATCH, "/" + id + "/category", "{\"category\":\"Travel\",\"applyTo\":\"ONLY_THIS\"}"));
        current(send(HttpMethod.POST, "/" + id + "/category/undo", null));
        current(send(HttpMethod.PATCH, "/" + id + "/category", "{\"category\":\"Investments\"}"));
        current(send(HttpMethod.PATCH, "/" + id + "/category", "{\"category\":\"Travel\",\"applyTo\":\"SIMILAR\"}"));
        current(send(HttpMethod.POST, "/" + out + "/mark-transfer", "{\"pairedTransactionId\":\"" + in + "\"}"));
        current(send(HttpMethod.POST, "/" + out + "/unmark-transfer", null));
        current(send(HttpMethod.POST, "/" + back + "/unlink-refund?askAgain=true", null));
        current(send(HttpMethod.POST, "/" + back + "/link-refund", "{\"purchaseTransactionId\":\"" + id + "\"}"));
        current(send(HttpMethod.POST, "/" + back + "/unlink-refund", null));
        jdbc.update("UPDATE transactions SET pending_bank_correction = true, version = version + 1 WHERE id = ?", id);
        current(send(HttpMethod.POST, "/" + id + "/acknowledge-bank-correction", null));

        for (JsonNode row : ok(send(HttpMethod.GET, "?size=50", null)).get("content")) {
            assertThat(version(row)).isEqualTo(stored(id(row)));
        }
    }

    private JsonNode create(String date, String description, String amount, String type, UUID account) throws Exception {
        return current(send(HttpMethod.POST, "", "{\"accountId\":\"" + account + "\",\"categoryName\":\"Shopping\",\"date\":\""
                + date + "\",\"description\":\"" + description + "\",\"amount\":" + amount + ",\"type\":\"" + type + "\"}"));
    }

    /** The answer's payment, once its version is checked against the database. */
    private JsonNode current(ResponseEntity<String> response) throws Exception {
        JsonNode row = ok(response);
        assertThat(version(row)).as(response.getBody()).isEqualTo(stored(id(row)));
        return row;
    }

    private JsonNode ok(ResponseEntity<String> response) throws Exception {
        assertThat(response.getStatusCode().value()).as(response.getBody()).isEqualTo(200);
        return mapper.readTree(response.getBody()).get("data");
    }

    private ResponseEntity<String> put(UUID id, String body) {
        return send(HttpMethod.PUT, "/" + id, body);
    }

    private ResponseEntity<String> send(HttpMethod method, String path, String body) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return restTemplate.exchange("/api/v1/transactions" + path, method, new HttpEntity<>(body, headers), String.class);
    }

    private static UUID id(JsonNode row) {
        return UUID.fromString(row.get("id").asText());
    }

    private static long version(JsonNode row) {
        return row.path("version").asLong(-1);
    }

    private long stored(UUID id) {
        return jdbc.queryForObject("SELECT version FROM transactions WHERE id = ?", Long.class, id);
    }

    private BigDecimal balance() {
        return accountRepository.findById(accountId).orElseThrow().getBalance();
    }

    private UUID account() {
        Account a = new Account();
        a.setUserId(user.getId());
        a.setName("Savings " + UUID.randomUUID());
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(new BigDecimal("10000.00"));
        return accountRepository.save(a).getId();
    }
}
