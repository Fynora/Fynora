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
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The one-by-one review list and the groups by who you paid, over real rows and the real grouping.
 * A payment in a person group used to come back in both lists, so the review screens asked about it
 * twice and counted it twice. {@code withoutPersonGroups=true} makes the three review lists
 * disjoint; without it the list is unchanged, for app builds already installed.
 */
class NeedsReviewWithoutPersonGroupsIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;

    private final ObjectMapper mapper = new ObjectMapper();
    private User user;
    private UUID accountId;

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("needs-review-person-groups-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant-for-this-test");
        u.setFullName("Needs Review IT User");
        u.setAccountScope(User.SCOPE_USER);
        u.setPhoneVerified(true);
        user = userRepository.save(u);
        Account a = new Account();
        a.setUserId(user.getId());
        a.setName("Review IT Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
    }

    private Transaction waiting(String key, int amount, int day) {
        Transaction t = new Transaction();
        t.setUserId(user.getId());
        t.setAccountId(accountId);
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(LocalDate.of(2026, 9, day));
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setNeedsCategoryReview(true);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private List<String> ids(String path) throws Exception {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        ResponseEntity<String> r = restTemplate.exchange("/api/v1/transactions" + path, HttpMethod.GET,
                new HttpEntity<>(headers), String.class);
        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode data = mapper.readTree(r.getBody()).get("data");
        List<String> out = new ArrayList<>();
        for (JsonNode row : data) {
            if (row.has("transactionIds")) row.get("transactionIds").forEach(id -> out.add(id.asText()));
            else out.add(row.get("id").asText());
        }
        return out;
    }

    @Test
    void theReviewListsAreDisjointWhenTheScreenAsks() throws Exception {
        Transaction toPayee1 = waiting("vpa:payee.one@okbank", 3000, 1);
        Transaction toPayee2 = waiting("vpa:payee.one@okbank", 1500, 5);
        Transaction loner = waiting("vpa:payee.two@okbank", 900, 3);

        List<String> grouped = ids("/groups/needs-review/by-counterparty");
        assertThat(grouped).containsExactlyInAnyOrder(toPayee1.getId().toString(), toPayee2.getId().toString());

        // Before: both grouped payments also came back one by one -- 5 listed for 3 payments.
        assertThat(ids("/needs-review")).containsExactlyInAnyOrder(
                toPayee1.getId().toString(), toPayee2.getId().toString(), loner.getId().toString());

        // After: asked for without person groups, the one-off list holds only the loner.
        assertThat(ids("/needs-review?withoutPersonGroups=true")).containsExactly(loner.getId().toString());
    }
}
