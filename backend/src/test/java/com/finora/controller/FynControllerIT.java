package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Budget;
import com.finora.entity.Category;
import com.finora.entity.ChatMessage;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.BudgetRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.ChatMessageRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.SubscriptionService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.cache.CacheManager;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Ask Fyn without AI, through its addresses. No AI key is set under test, and nobody here has said yes to
 *  AI features, so an answer proves that none was needed. */
class FynControllerIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate rest;
    @Autowired private UserRepository users;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private SubscriptionService subscriptions;
    @Autowired private AccountRepository accounts;
    @Autowired private BudgetRepository budgets;
    @Autowired private CategoryRepository categoryRows;
    @Autowired private TransactionRepository transactions;
    @Autowired private StatementImportRepository statements;
    @Autowired private ChatMessageRepository messages;
    @Autowired private CacheManager caches;
    @Autowired private JdbcTemplate jdbc;
    private final ObjectMapper mapper = new ObjectMapper();

    private static final YearMonth SEP = YearMonth.of(2025, 9);
    private static final YearMonth OCT = YearMonth.of(2025, 10);

    private final Map<String, UUID> categories = new HashMap<>();
    private User user;
    private UUID bank;

    @BeforeEach
    void setUp() {
        flag(true);
        user = person();
    }

    @AfterEach
    void switchOff() {
        flag(false);
    }

    // ------------------------------------------------------------------ a tapped question

    @Test
    void aTappedQuestionIsAnsweredWithoutAi() {
        octoberIsWhole();

        JsonNode answer = ask(Map.of("lookup", "SPENDING", "from", "2025-10"));

        assertThat(answer.get("question").asText()).isEqualTo("How much did I spend in October 2025?");
        assertThat(answer.get("reply").asText()).as("a complete month needs no warning").isEqualTo("You spent ₹1,300 in October 2025.");
        assertThat(answer.at("/answer/sentence").asText()).isEqualTo("You spent ₹1,300 in October 2025.");
        assertThat(answer.at("/answer/note").asText()).isEqualTo("October 2025 is complete.");
        assertThat(answer.at("/answer/offerStatement").asBoolean()).isFalse();
        assertThat(answer.at("/answer/cards/0/kind").asText()).isEqualTo("SPENDING");
        assertThat(answer.at("/answer/cards/0/total/amount").decimalValue()).isEqualByComparingTo("1300");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM ai_audit_log WHERE user_id = ?", Integer.class, user.getId())).isZero();
    }

    @Test
    void withoutAMonthItIsTheDashboardsMonth_andTheQuestionNamesIt() {
        octoberIsWhole();

        assertThat(ask(Map.of("lookup", "SPENDING")).get("question").asText()).isEqualTo("How much did I spend in October 2025?");
    }

    @Test
    void aMissingStatementIsSaidInTheReply() {
        statement(OCT.atDay(1), OCT.atDay(8));
        buy("300", OCT.atDay(2), "Transport");

        JsonNode answer = ask(Map.of("lookup", "SPENDING", "from", "2025-10"));

        String note = answer.at("/answer/note").asText();
        assertThat(note).contains("stops at 8 October");
        assertThat(answer.get("reply").asText()).isEqualTo(answer.at("/answer/sentence").asText() + " " + note);
        assertThat(answer.at("/answer/offerStatement").asBoolean()).isTrue();
    }

    @Test
    void theNoteIsNotSaidTwice() {
        octoberIsWhole();

        JsonNode answer = ask(Map.of("lookup", "SPENDING", "from", "2025-03"));

        assertThat(answer.get("reply").asText()).isEqualTo("No statement covers March 2025 yet.");
        assertThat(answer.at("/answer/note").isNull()).isTrue();
        assertThat(answer.at("/answer/offerStatement").asBoolean()).isTrue();
    }

    @Test
    void budgetsAndBalance() {
        octoberIsWhole();
        budget("Transport", "500");

        assertThat(ask(Map.of("lookup", "BUDGETS")).at("/answer/cards/0/kind").asText()).isEqualTo("BUDGETS");
        assertThat(ask(Map.of("lookup", "BALANCE")).at("/answer/cards/0/kind").asText()).isEqualTo("BALANCE");
    }

    @Test
    void anUnknownCategoryIsAnswered() {
        octoberIsWhole();

        JsonNode answer = ask(Map.of("lookup", "SPENDING", "categories", List.of("Pets"), "from", "2025-10"));

        assertThat(answer.get("reply").asText()).isEqualTo("You have no category called Pets.");
        assertThat(answer.at("/answer/cards")).isEmpty();
    }

    @Test
    void questionsJoinOneChatNamedAfterTheFirstCard() {
        octoberIsWhole();

        JsonNode first = ask(Map.of("lookup", "SPENDING", "from", "2025-10"));
        String chat = first.get("conversationId").asText();
        JsonNode second = ask(Map.of("lookup", "BALANCE", "conversationId", chat));

        assertThat(second.get("conversationId").asText()).isEqualTo(chat);
        assertThat(jdbc.queryForObject("SELECT title FROM chat_conversations WHERE id = ?::uuid", String.class, chat))
                .isEqualTo("Spending in October 2025");
        List<ChatMessage> rows = messages.findByConversationIdOrderByCreatedAtAsc(UUID.fromString(chat));
        assertThat(rows).extracting(ChatMessage::getRole).containsExactly("USER", "ASSISTANT", "USER", "ASSISTANT");
        assertThat(rows).extracting(ChatMessage::getOutcome).containsOnly(ChatMessage.OUTCOME_TAPPED);
        assertThat(rows.get(0).getContent()).isEqualTo("How much did I spend in October 2025?");
        assertThat(rows.get(1).getContent()).isEqualTo(first.get("reply").asText());
        assertThat(rows.get(1).getId().toString()).isEqualTo(first.get("messageId").asText());
        assertThat(rows.get(0).getCreatedAt()).isBefore(rows.get(1).getCreatedAt());
    }

    @Test
    void tappedQuestionsNeverUseUpTheDailyLimit() {
        octoberIsWhole();
        for (int i = 0; i < 5; i++) ask(Map.of("lookup", "BALANCE"));

        assertThat(messages.countUserMessagesSince(user.getId(), Instant.now().minusSeconds(3600))).isZero();
    }

    @Test
    void anotherPersonsChatIs404AndNothingIsSaved() {
        octoberIsWhole();
        String chat = ask(Map.of("lookup", "BALANCE")).get("conversationId").asText();
        user = person();

        assertThat(post(Map.of("lookup", "BALANCE", "conversationId", chat)).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(messages.findByConversationIdOrderByCreatedAtAsc(UUID.fromString(chat))).hasSize(2);
    }

    @Test
    void badInputIsA400() {
        List<Object> withANull = new ArrayList<>();
        withANull.add(null);
        assertThat(List.<Map<String, ?>>of(
                Map.of(),
                Map.of("lookup", "TAROT"),
                Map.of("lookup", "SPENDING", "from", "2025-13"),
                Map.of("lookup", "SPENDING", "to", "October"),
                Map.of("lookup", "SPENDING", "categories", withANull),
                Map.of("lookup", "SPENDING", "categories", List.of(" ")),
                Map.of("lookup", "SPENDING", "categories", List.of("x".repeat(101))),
                Map.of("lookup", "BALANCE", "conversationId", "not-an-id")))
                .allSatisfy(body -> assertThat(post(body).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM chat_conversations WHERE user_id = ?", Integer.class, user.getId())).isZero();
    }

    @Test
    void whatToAskNext() {
        octoberIsWhole();
        buy("90", SEP.atDay(4), "Transport");

        assertThat(next(Map.of("lookup", "SPENDING", "from", "2025-10")))
                .containsExactly("How much went to Groceries in October 2025?", "How much did I spend in September 2025?");
        assertThat(next(Map.of("lookup", "SPENDING", "categories", List.of("Transport"), "from", "2025-10")))
                .containsExactly("How much did I spend in October 2025?", "How much went to Transport in September 2025?");
        assertThat(next(Map.of("lookup", "SPENDING", "categories", List.of("Groceries"), "from", "2025-10")))
                .as("nothing went to Groceries in September").containsExactly("How much did I spend in October 2025?");
        assertThat(next(Map.of("lookup", "BALANCE"))).containsExactly("How much did I spend in October 2025?");
        assertThat(next(Map.of("lookup", "SPENDING", "from", "2025-09", "to", "2025-10"))).isEmpty();
    }

    @Test
    void switchedOffIs404() {
        flag(false);

        assertThat(post(Map.of("lookup", "BALANCE")).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void noPlanIs403() throws Exception {
        user = savedUser();

        ResponseEntity<String> response = post(Map.of("lookup", "BALANCE"));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(mapper.readTree(response.getBody()).get("errorCode").asText()).isEqualTo("ENTITLEMENT_001");
    }

    @Test
    void aNewPersonGetsWordsNotAnError() {
        assertThat(ask(Map.of("lookup", "BALANCE")).get("reply").asText()).isEqualTo("Add a statement and I can start checking.");
        assertThat(ask(Map.of("lookup", "BUDGETS")).get("reply").asText()).isEqualTo("You have not set any budgets yet.");
        assertThat(ask(Map.of("lookup", "SPENDING")).get("reply").asText()).startsWith("No statement covers ");
    }

    // ------------------------------------------------------------------ helpers

    private void octoberIsWhole() {
        statement(SEP.atDay(1), OCT.atEndOfMonth());
        buy("300", OCT.atDay(2), "Transport");
        buy("1000", OCT.atDay(3), "Groceries");
    }

    private List<String> next(Map<String, ?> body) {
        List<String> texts = new ArrayList<>();
        ask(body).get("next").forEach(q -> texts.add(q.get("text").asText()));
        return texts;
    }

    private JsonNode ask(Map<String, ?> body) {
        return data(post(body));
    }

    private ResponseEntity<String> post(Map<String, ?> body) {
        return rest.exchange("/api/v1/fyn/ask", HttpMethod.POST, new HttpEntity<>(body, bearer()), String.class);
    }

    private ResponseEntity<String> get(String path) {
        return rest.exchange("/api/v1" + path, HttpMethod.GET, new HttpEntity<>(bearer()), String.class);
    }

    private JsonNode data(ResponseEntity<String> response) {
        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
        try {
            return mapper.readTree(response.getBody()).get("data");
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    private HttpHeaders bearer() {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }

    private void flag(boolean on) {
        jdbc.update("UPDATE feature_flags SET enabled = ? WHERE key = 'FYN_ANSWERS'", on);
        caches.getCache(com.finora.config.CacheConfig.FEATURE_FLAGS_CACHE).evict("FYN_ANSWERS");
    }

    private User person() {
        User saved = savedUser();
        subscriptions.provisionFreeSubscription(saved.getId());
        return saved;
    }

    private User savedUser() {
        User u = new User();
        u.setEmail("fyn-ask-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Fyn Ask User");
        u.setAccountScope(User.SCOPE_USER);
        u.setPhoneVerified(true);
        bank = null;
        categories.clear();
        return users.save(u);
    }

    private UUID account(String name, Account.Type type) {
        Account a = new Account();
        a.setUserId(user.getId());
        a.setName(name);
        a.setAccountType(type);
        a.setBalance(BigDecimal.ZERO);
        return accounts.save(a).getId();
    }

    private UUID bank() {
        if (bank == null) bank = account("Sample Savings", Account.Type.SAVINGS);
        return bank;
    }

    private UUID category(String name) {
        return categories.computeIfAbsent(name, n -> {
            Category c = new Category();
            c.setUserId(user.getId());
            c.setName(n);
            return categoryRows.save(c).getId();
        });
    }

    private void buy(String amount, LocalDate day, String category) {
        Transaction t = new Transaction();
        t.setUserId(user.getId());
        t.setAccountId(bank());
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setAmount(new BigDecimal(amount));
        t.setTxnDate(day);
        t.setDescription("Sample " + category + " Shop");
        t.setMerchant("Sample " + category + " Shop");
        t.setCategoryId(category(category));
        t.setSource(Transaction.Source.MANUAL);
        transactions.save(t);
    }

    private void budget(String category, String limit) {
        Budget b = new Budget();
        b.setUserId(user.getId());
        b.setCategoryId(category(category));
        b.setMonthlyLimit(new BigDecimal(limit));
        budgets.save(b);
    }

    private void statement(LocalDate from, LocalDate to) {
        statement(bank(), from, to);
    }

    private void statement(UUID account, LocalDate from, LocalDate to) {
        StatementImport s = new StatementImport();
        s.setUserId(user.getId());
        s.setAccountId(account);
        s.setFileName("sample.pdf");
        s.setSourceFormat("PDF");
        s.setFileContent(new byte[] {1});
        s.setContentHash("fyn-ask-" + UUID.randomUUID());
        s.setStatementPeriodStart(from);
        s.setStatementPeriodEnd(to);
        s.setImportedAt(Instant.now());
        statements.save(s);
    }
}
