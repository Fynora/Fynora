package com.finora.payee;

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
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;
import org.junit.jupiter.api.AfterEach;
import org.springframework.test.util.ReflectionTestUtils;

import static org.assertj.core.api.Assertions.assertThat;

/** Payee joins over HTTP: shapes, the switch, and another customer's payments. */
class PayeeJoinControllerIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private PayeeJoinService service;

    private final ObjectMapper mapper = new ObjectMapper();

    @AfterEach
    void switchOff() {
        ReflectionTestUtils.setField(service, "offered", true);
    }

    private User createUser() {
        User user = new User();
        user.setEmail("payee-join-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Payee Join IT User");
        user.setAccountScope(User.SCOPE_USER);
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    private HttpHeaders bearerFor(User user) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }

    private Transaction txn(User owner, String key) {
        Account a = new Account();
        a.setUserId(owner.getId());
        a.setName("Join IT Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(1000));
        UUID accountId = accountRepository.save(a).getId();
        Transaction t = new Transaction();
        t.setUserId(owner.getId());
        t.setAccountId(accountId);
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setAmount(BigDecimal.valueOf(100));
        t.setTxnDate(LocalDate.of(2026, 9, 1));
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private ResponseEntity<String> call(User user, HttpMethod method, String path, String body) {
        return restTemplate.exchange("/api/v1/payees/joins" + path, method, new HttpEntity<>(body, bearerFor(user)), String.class);
    }

    @Test
    void offOfferedNothing_onJoinsAndUndoes() throws Exception {
        User user = createUser();
        Transaction a = txn(user, "name:ravi kumar");
        Transaction b = txn(user, "vpa:ravi.k");
        String body = "{\"txnId\":\"" + a.getId() + "\",\"mainTxnId\":\"" + b.getId() + "\"}";
        ReflectionTestUtils.setField(service, "offered", false);

        assertThat(mapper.readTree(call(user, HttpMethod.GET, "?txnId=" + a.getId(), null).getBody()).at("/data/joinsOffered").asBoolean()).isFalse();
        ResponseEntity<String> off = call(user, HttpMethod.POST, "", body);
        assertThat(off.getStatusCode().value()).isEqualTo(409);
        assertThat(mapper.readTree(off.getBody()).at("/errorCode").asText()).isEqualTo("TXN_032");

        ReflectionTestUtils.setField(service, "offered", true);
        ResponseEntity<String> made = call(user, HttpMethod.POST, "", body);
        assertThat(made.getStatusCode().is2xxSuccessful()).as(made.getBody()).isTrue();
        String id = mapper.readTree(made.getBody()).at("/data/id").asText();
        assertThat(mapper.readTree(call(user, HttpMethod.GET, "?txnId=" + b.getId(), null).getBody()).at("/data/joined/0/id").asText()).isEqualTo(id);
        assertThat(call(user, HttpMethod.POST, "/" + id + "/undo-preview", null).getStatusCode().is2xxSuccessful()).isTrue();
        assertThat(call(user, HttpMethod.DELETE, "/" + id, null).getStatusCode().is2xxSuccessful()).isTrue();
    }

    @Test
    void anotherCustomersPaymentOrJoinIsNotFound() throws Exception {
        ReflectionTestUtils.setField(service, "offered", true);
        User owner = createUser();
        User other = createUser();
        Transaction a = txn(owner, "name:ravi kumar");
        Transaction b = txn(owner, "vpa:ravi.k");
        String body = "{\"txnId\":\"" + a.getId() + "\",\"mainTxnId\":\"" + b.getId() + "\"}";

        assertThat(call(other, HttpMethod.POST, "", body).getStatusCode().value()).isEqualTo(404);
        assertThat(call(other, HttpMethod.GET, "/candidates?txnId=" + a.getId(), null).getStatusCode().value()).isEqualTo(404);
        String id = mapper.readTree(call(owner, HttpMethod.POST, "", body).getBody()).at("/data/id").asText();
        assertThat(call(other, HttpMethod.DELETE, "/" + id, null).getStatusCode().value()).isEqualTo(404);
        assertThat(call(other, HttpMethod.POST, "/" + id + "/undo-preview", null).getStatusCode().value()).isEqualTo(404);
    }
}
