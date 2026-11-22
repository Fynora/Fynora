package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.repository.CategoryRepository;
import com.finora.entity.Merchant;
import com.finora.entity.Transaction;
import com.finora.entity.TransactionRelationship;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRelationshipRepository;
import com.finora.repository.TransactionRepository;
import java.math.BigDecimal;
import java.time.LocalDate;
import com.finora.entity.User;
import com.finora.integrations.google.GmailApiClient;
import com.finora.integrations.google.GmailConnection;
import com.finora.integrations.google.GmailConnectionRepository;
import com.finora.integrations.google.GmailProcessedMessage;
import com.finora.integrations.google.GmailProcessedMessageRepository;
import com.finora.repository.MerchantRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.web.util.UriComponentsBuilder;

import java.net.URI;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Admin merchant catalog (AdminMerchantStatsService) -- proves MERCHANT_MANAGE gating and runs the
 * real purchase query: only customers' real purchases count, names are grouped ignoring case, and
 * bad parameters are refused. Also covers the same controller's Gmail parser-health endpoint (C6.2)
 * -- {@code GmailMerchantStatsServiceTest}/{@code -ServiceIT} cover that endpoint's own aggregation
 * logic in depth; this only proves the HTTP-layer wiring (permission gating, the required
 * {@code since} param, real end-to-end serialization).
 */
class AdminMerchantStatsControllerIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private MerchantRepository merchantRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    private final java.util.Map<UUID, UUID> categoryIds = new java.util.HashMap<>();
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private TransactionRelationshipRepository relationshipRepository;
    @Autowired private GmailConnectionRepository gmailConnectionRepository;
    @Autowired private GmailProcessedMessageRepository gmailProcessedMessageRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    private final ObjectMapper mapper = new ObjectMapper();

    private User createUser(String role) {
        User user = new User();
        user.setEmail("admin-merchant-stats-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Admin Merchant Stats IT Test User");
        user.setRole(role);
        // An admin is an ADMIN-PORTAL account. Since V52 the scope is what decides whether a
        // role's permissions are granted at all (AuthorizationService), so a fixture setting
        // only the role builds a state the application refuses to create -- RoleService
        // .requireScopeCanHold rejects attaching a permission-bearing role to a USER-scope row.
        user.setAccountScope("USER".equals(role) ? User.SCOPE_USER : User.SCOPE_ADMIN);
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    private HttpHeaders bearerFor(User user) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }

    private Merchant merchantFor(User user, String canonicalName) {
        Merchant m = new Merchant();
        m.setUserId(user.getId());
        m.setCanonicalName(canonicalName);
        return merchantRepository.save(m);
    }

    @Test
    void plainUser_isForbiddenFromViewingPlatformMerchantStats() {
        User user = createUser("USER");
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/merchants/stats", HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }

    private Account accountFor(User user) {
        Account account = new Account();
        account.setUserId(user.getId());
        account.setName("Test Account");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        return accountRepository.save(account);
    }

    private Transaction purchase(User user, Account account, Merchant merchant, LocalDate date) {
        Transaction t = new Transaction();
        t.setUserId(user.getId());
        t.setAccountId(account.getId());
        t.setMerchantId(merchant.getId());
        t.setCategoryId(categoryIds.computeIfAbsent(user.getId(), id -> {
            Category category = new Category();
            category.setUserId(id);
            category.setName("Test Category");
            return categoryRepository.save(category).getId();
        }));
        t.setTxnDate(date);
        t.setAmount(new BigDecimal("100.00"));
        t.setTxnType(Transaction.Type.EXPENSE);
        return t;
    }

    private JsonNode catalog(User admin, String query) throws Exception {
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/merchants/stats" + query, HttpMethod.GET, new HttpEntity<>(bearerFor(admin)), String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data");
    }

    /**
     * Runs the real purchase query. Each row below that is not a purchase must be left out: a
     * duplicate, a linked transfer, a replaced statement's row, a card-bill payment matched in the
     * graph, a row on a deleted account, a row dated after today, and a staff account's own row.
     * Only the three customers' four real purchases count, one of them still to sort.
     */
    @Test
    void countsOnlyRealPurchasesByCustomers() throws Exception {
        User admin = createUser("ADMIN");
        String name = "Test Merchant " + UUID.randomUUID();
        LocalDate day = LocalDate.now().minusDays(3);

        User one = createUser("USER");
        User two = createUser("USER");
        User three = createUser("USER");
        Account accountOne = accountFor(one);
        Account accountTwo = accountFor(two);
        Account accountThree = accountFor(three);
        Merchant merchantOne = merchantFor(one, name);
        Merchant merchantTwo = merchantFor(two, name.toUpperCase());
        Merchant merchantThree = merchantFor(three, name);

        Transaction first = transactionRepository.save(purchase(one, accountOne, merchantOne, day));
        transactionRepository.save(purchase(one, accountOne, merchantOne, day.minusDays(1)));
        Transaction flagged = purchase(two, accountTwo, merchantTwo, day);
        flagged.setNeedsCategoryReview(true);
        transactionRepository.save(flagged);
        Transaction latest = transactionRepository.save(purchase(three, accountThree, merchantThree, day.plusDays(1)));

        Transaction duplicate = purchase(one, accountOne, merchantOne, day);
        duplicate.setIsDuplicateOf(first.getId());
        transactionRepository.save(duplicate);
        Transaction transfer = purchase(one, accountOne, merchantOne, day);
        transfer.setTransfer(true);
        transactionRepository.save(transfer);
        Transaction superseded = purchase(two, accountTwo, merchantTwo, day);
        superseded.setReconciliationStatus(Transaction.ReconciliationStatus.SUPERSEDED);
        transactionRepository.save(superseded);
        Transaction cardBill = transactionRepository.save(purchase(two, accountTwo, merchantTwo, day));
        TransactionRelationship edge = new TransactionRelationship();
        edge.setUserId(two.getId());
        edge.setFromTransactionId(cardBill.getId());
        edge.setToTransactionId(latest.getId());
        edge.setRelationshipType(TransactionRelationship.RelationshipType.CC_PAYMENT);
        edge.setStatus(TransactionRelationship.Status.CANDIDATE);
        edge.setDetectionMethod(TransactionRelationship.DetectionMethod.RULE_ENGINE);
        relationshipRepository.save(edge);
        Account closed = accountFor(three);
        transactionRepository.save(purchase(three, closed, merchantThree, day));
        accountRepository.delete(closed);
        transactionRepository.save(purchase(three, accountThree, merchantThree, LocalDate.now().plusDays(30)));
        User staff = createUser("ADMIN");
        transactionRepository.save(purchase(staff, accountFor(staff), merchantFor(staff, name), day));

        JsonNode data = catalog(admin, "?q=" + name.substring(14));

        JsonNode rows = data.get("rows").get("content");
        assertThat(rows).hasSize(1);
        JsonNode row = rows.get(0);
        assertThat(row.get("name").asText()).isEqualTo(name);
        assertThat(row.get("customers").asLong()).isEqualTo(3);
        assertThat(row.get("purchases").asLong()).isEqualTo(4);
        assertThat(row.get("toSortPurchases").asLong()).isEqualTo(1);
        assertThat(row.get("spellings").asInt()).isEqualTo(2);
        assertThat(row.get("lastSeen").asText()).isEqualTo(day.plusDays(1).toString());
        assertThat(data.get("minCustomers").asInt()).isEqualTo(3);
        assertThat(data.get("summary").get("starterTotal").asLong()).isEqualTo(34);
    }

    @Test
    void aBadFilterSortPageOrSizeIsABadRequest() {
        User admin = createUser("ADMIN");
        for (String query : new String[]{"?filter=EVERYTHING", "?sort=SIZE", "?page=-1", "?size=0", "?size=101", "?page=x"}) {
            ResponseEntity<String> response = restTemplate.exchange(
                    "/api/v1/admin/merchants/stats" + query, HttpMethod.GET, new HttpEntity<>(bearerFor(admin)), String.class);
            assertThat(response.getStatusCode()).as(query).isEqualTo(HttpStatus.BAD_REQUEST);
        }
    }

    @Test
    void plainUser_isForbiddenFromViewingGmailParserStats() {
        User user = createUser("USER");
        ResponseEntity<String> response = restTemplate.exchange(
                gmailParserStatsUrl(Instant.now().minus(1, ChronoUnit.DAYS)),
                HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    void gmailParserStats_reportsRealOutcomeCountsPerDomain() throws Exception {
        User admin = createUser("ADMIN");
        String domain = "unique-merchant-" + UUID.randomUUID() + ".test";
        UUID connectionId = persistGmailConnection(admin).getId();
        gmailProcessedMessageRepository.saveAndFlush(GmailProcessedMessage.trusted(
                connectionId, "msg-1", GmailProcessedMessage.Outcome.PARSED, domain));
        gmailProcessedMessageRepository.saveAndFlush(GmailProcessedMessage.trusted(
                connectionId, "msg-2", GmailProcessedMessage.Outcome.PARSE_FAILED, domain));

        ResponseEntity<String> response = restTemplate.exchange(
                gmailParserStatsUrl(Instant.now().minus(1, ChronoUnit.DAYS)),
                HttpMethod.GET, new HttpEntity<>(bearerFor(admin)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode data = mapper.readTree(response.getBody()).get("data");
        JsonNode row = null;
        for (JsonNode candidate : data) {
            if (candidate.get("domain").asText().equals(domain)) {
                row = candidate;
                break;
            }
        }
        assertThat(row).as("gmail parser stats row for " + domain).isNotNull();
        assertThat(row.get("parsed").asLong()).isEqualTo(1);
        assertThat(row.get("parseFailed").asLong()).isEqualTo(1);
        assertThat(row.get("successRate").asDouble()).isEqualTo(0.5);
    }

    @Test
    void gmailParserStats_requiresTheSinceParameter() {
        User admin = createUser("ADMIN");
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/merchants/gmail-parser-stats",
                HttpMethod.GET, new HttpEntity<>(bearerFor(admin)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    private URI gmailParserStatsUrl(Instant since) {
        return UriComponentsBuilder.fromPath("/api/v1/admin/merchants/gmail-parser-stats")
                .queryParam("since", since.toString())
                .build(true).toUri();
    }

    private GmailConnection persistGmailConnection(User owner) {
        GmailConnection connection = new GmailConnection();
        connection.setUserId(owner.getId());
        connection.setGoogleUserId("google-sub-" + UUID.randomUUID());
        connection.setGoogleEmail("mailbox-" + UUID.randomUUID() + "@example.test");
        connection.setGrantedScopes(GmailApiClient.GMAIL_READONLY_SCOPE);
        connection.setStatus(GmailConnection.Status.CONNECTED);
        return gmailConnectionRepository.saveAndFlush(connection);
    }
}
