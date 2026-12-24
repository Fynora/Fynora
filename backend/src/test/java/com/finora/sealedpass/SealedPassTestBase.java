package com.finora.sealedpass;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.activation.ReportingDay;
import com.finora.dto.ImportDto.ConfirmRequest;
import com.finora.dto.ImportDto.ConfirmedRow;
import com.finora.dto.ImportDto.DetectedAccountInfo;
import com.finora.dto.ImportDto.NewAccountRequest;
import com.finora.entity.Account;
import com.finora.entity.ImportSession;
import com.finora.entity.User;
import com.finora.imports.ImportSessionService;
import com.finora.repository.AccountRepository;
import com.finora.repository.ImportSessionRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import io.micrometer.core.instrument.MeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Date;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doReturn;
import com.finora.entity.Subscription;
import com.finora.repository.PlanRepository;
import com.finora.repository.ReferralGrantRepository;
import com.finora.repository.SubscriptionRepository;
import org.junit.jupiter.api.AfterEach;
import org.springframework.cache.CacheManager;

import java.util.ArrayList;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** People, statements and the switch for the sealed pass tests: one Spring context for all of them. */
abstract class SealedPassTestBase extends AbstractIntegrationTest {

    @Autowired protected TestRestTemplate restTemplate;
    @Autowired protected ObjectMapper mapper;
    @Autowired protected UserRepository userRepository;
    @Autowired protected AccountRepository accountRepository;
    @Autowired protected ImportSessionRepository sessionRepository;
    @Autowired protected ImportSessionService importSessionService;
    @Autowired protected SubscriptionRepository subscriptions;
    @Autowired protected PlanRepository plans;
    @Autowired protected ReferralGrantRepository grants;
    @Autowired protected SealedPassRepository passes;
    @Autowired protected SealedPassService service;
    @Autowired protected JdbcTemplate jdbc;
    @Autowired protected JwtService jwtService;
    @Autowired protected RefreshTokenRepository refreshTokens;
    @Autowired private CacheManager cacheManager;
    @MockitoSpyBean protected ReportingDay reportingDay;

    @BeforeEach
    void switchOn() {
        flag(true);
    }

    @AfterEach
    void switchOff() {
        flag(false);
    }

    protected void flag(boolean on) {
        jdbc.update("UPDATE feature_flags SET enabled = ? WHERE key = 'SEALED_PASS'", on);
        cacheManager.getCache(com.finora.config.CacheConfig.FEATURE_FLAGS_CACHE).clear();
    }

    protected void pinTo(Instant now) {
        doReturn(now).when(reportingDay).now();
        doReturn(now.atZone(java.time.ZoneId.of("Asia/Kolkata")).toLocalDate()).when(reportingDay).today();
    }

    protected User user(String fullName, boolean phoneVerified) {
        User user = new User();
        user.setEmail("sealed-pass-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName(fullName);
        user.setPhoneVerified(phoneVerified);
        return userRepository.save(user);
    }

    /** Someone new: phone verified, nothing saved. */
    protected User friend() {
        return user("Rohan Test", true);
    }

    /** Someone who may send passes: phone verified, one statement saved. */
    protected User sender() {
        User user = user("Asha Test", true);
        statementImport(user, 3, false);
        return user;
    }

    protected Subscription subscription(User user, String planCode, String status) {
        Subscription sub = new Subscription();
        sub.setUserId(user.getId());
        sub.setPlanId(plans.findByCode(planCode).orElseThrow().getId());
        sub.setStatus(status);
        sub.setStartDate(LocalDate.now());
        return subscriptions.save(sub);
    }

    protected SealedPass pass(User sender) {
        return passes.findByCode(service.create(sender.getId(), SealedPassQuestion.SMALL_PAYMENTS).code()).orElseThrow();
    }

    protected SealedPass reload(SealedPass pass) {
        return passes.findById(pass.getId()).orElseThrow();
    }

    /** Runs every task at the same moment; a thrown exception is that task's result. */
    protected List<Object> atOnce(List<Callable<Object>> tasks) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(tasks.size());
        CountDownLatch go = new CountDownLatch(1);
        try {
            List<Future<Object>> futures = new ArrayList<>();
            for (Callable<Object> task : tasks) {
                futures.add(pool.submit(() -> {
                    go.await();
                    try {
                        return task.call();
                    } catch (Exception e) {
                        return e;
                    }
                }));
            }
            go.countDown();
            List<Object> results = new ArrayList<>();
            for (Future<Object> future : futures) results.add(future.get(60, java.util.concurrent.TimeUnit.SECONDS));
            return results;
        } finally {
            pool.shutdownNow();
        }
    }

    protected HttpHeaders jsonHeaders(User user) {
        HttpHeaders headers = user == null ? new HttpHeaders() : bearerFor(user);
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }

    protected ResponseEntity<String> call(HttpMethod method, String path, User user, String json) {
        return restTemplate.exchange(path, method, new HttpEntity<>(json, jsonHeaders(user)), String.class);
    }

    protected JsonNode data(ResponseEntity<String> response) {
        try {
            return mapper.readTree(response.getBody()).get("data");
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    protected HttpHeaders bearerFor(User user) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        return headers;
    }

    /** A stored statement with {@code transactionsImported} saved rows, optionally deleted. */
    protected UUID statementImport(User user, int transactionsImported, boolean deleted) {
        return statementImport(user, transactionsImported, deleted, null);
    }

    protected UUID statementImport(User user, int transactionsImported, boolean deleted, String contentHash) {
        Account account = new Account();
        account.setUserId(user.getId());
        account.setName("Sealed Pass IT Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        UUID accountId = accountRepository.save(account).getId();
        return jdbc.queryForObject("INSERT INTO statement_imports (user_id, account_id, file_name, file_content, "
                        + "transactions_imported, content_hash, deleted_at) VALUES (?, ?, ?, ?, ?, ?, "
                        + (deleted ? "now()" : "NULL") + ") RETURNING id",
                UUID.class, user.getId(), accountId, "statement.csv", new byte[] {1}, transactionsImported, contentHash);
    }

    /** A receipt imported from Gmail, stored as the import code stores one: a statement row and its payment. */
    protected void gmailReceipt(User user) {
        UUID id = statementImport(user, 1, false, "a".repeat(64));
        jdbc.update("INSERT INTO transactions (user_id, account_id, statement_import_id, txn_date, amount, txn_type, source) "
                + "SELECT user_id, account_id, id, CURRENT_DATE, 250, 'EXPENSE', 'GMAIL_IMPORT' FROM statement_imports WHERE id = ?", id);
    }

    /** Uploads and confirms {@code csv} the way the apps do. Returns the confirm's statementImportId. */
    protected UUID stageAndConfirm(User user, String csv) throws Exception {
        ResponseEntity<String> confirmed = confirm(user, data(stage(user, csv)));
        assertThat(confirmed.getStatusCode()).as(confirmed.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(data(confirmed).get("imported").asInt()).isPositive();
        return UUID.fromString(data(confirmed).get("statementImportId").asText());
    }

    protected ResponseEntity<String> stage(User user, String csv) {
        HttpHeaders headers = bearerFor(user);
        headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("file", new ByteArrayResource(csv.getBytes(StandardCharsets.UTF_8)) {
            @Override public String getFilename() { return "statement.csv"; }
        });
        ResponseEntity<String> staged = restTemplate.exchange("/api/v1/import/csv/stage", HttpMethod.POST,
                new HttpEntity<>(body, headers), String.class);
        assertThat(staged.getStatusCode()).as(staged.getBody()).isEqualTo(HttpStatus.OK);
        return staged;
    }

    protected ResponseEntity<String> confirm(User user, JsonNode staged) {
        return restTemplate.exchange("/api/v1/import/csv/confirm", HttpMethod.POST,
                new HttpEntity<>(confirmRequest(UUID.fromString(staged.get("sessionId").asText())), jsonHeaders(user)),
                String.class);
    }

    /** Every staged row confirmed into a new account -- the apps' payload when nothing was questioned. */
    private ConfirmRequest confirmRequest(UUID sessionId) {
        ImportSession session = sessionRepository.findById(sessionId).orElseThrow();
        DetectedAccountInfo detected = importSessionService.readDetectedAccount(session);
        List<ConfirmedRow> rows = importSessionService.readStagedRows(session).stream().map(row ->
                new ConfirmedRow(row.date(), row.description(), row.amount(), row.type(),
                        row.suggestedCategory() == null ? "Other" : row.suggestedCategory(),
                        row.duplicateMatch() == null, row.categorySource(), row.ruleId(), row.likelyDuplicate(),
                        row.referenceNumber(), row.balanceAfter(), false, row.categoryConfidence(),
                        row.rowPosition(), row.international(), row.foreignCurrency(), row.foreignAmount())).toList();
        NewAccountRequest account = new NewAccountRequest("Sealed Pass IT account " + UUID.randomUUID(), "SAVINGS", null,
                null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null);
        return new ConfirmRequest(sessionId, rows, null, account, null, null, null,
                detected == null ? null : detected.statementPeriodStart(),
                detected == null ? null : detected.statementPeriodEnd(),
                null, null, null, null);
    }
}
