package com.finora.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.config.CacheConfig;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.integrations.anthropic.LlmClient;
import com.finora.integrations.anthropic.LlmClient.LlmCompletion;
import com.finora.integrations.anthropic.LlmClient.LlmRequest;
import com.finora.integrations.anthropic.LlmClient.ToolUse;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.FynNotice;
import com.finora.service.SubscriptionService;
import com.finora.testsupport.TestSessions;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.cache.CacheManager;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * Typed Ask Fyn answers with cards, over HTTP and a real database, with only the model client replaced. The settings
 * match {@link AiOutboundPayloadIT}'s, so the two share one application context. Every name is invented.
 */
@TestPropertySource(properties = {"app.fyn.anthropic-api-key=test-key-not-real", "app.fyn.insights-audience=all"})
class FynTypedAnswerIT extends AbstractIntegrationTest {

    private static final String SHOP = "Qzxmart Bazaar";
    private static final String PERSON = "Qzxal Korwati";
    private static final String ACCOUNT_NAME = "Zovrin Nest Egg";
    private static final String ACCOUNT_NUMBER = "100000000001";
    private static final LocalDate DAY = LocalDate.of(2025, 10, 5);

    @MockitoBean private LlmClient llmClient;
    @Autowired private TestRestTemplate rest;
    @Autowired private UserRepository users;
    @Autowired private AccountRepository accounts;
    @Autowired private CategoryRepository categories;
    @Autowired private TransactionRepository transactions;
    @Autowired private SubscriptionService subscriptions;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private CacheManager caches;
    private final ObjectMapper mapper = new ObjectMapper();

    private final List<LlmRequest> sent = Collections.synchronizedList(new ArrayList<>());
    private List<ToolUse> choice = List.of();
    private String sentence = "{total} went to {subject} in {period}. The largest was {name1}, at {amount1}.";
    private User user;

    @BeforeEach
    void setUp() {
        flag("FYN_ANSWERS", true);
        flag("FYN_TYPED_ANSWERS", true);
        when(llmClient.complete(any())).thenAnswer(inv -> {
            LlmRequest request = inv.getArgument(0);
            sent.add(request);
            boolean choosing = request.tools().stream().anyMatch(t -> t.name().equals("LOOK_UP_SPENDING"));
            return choosing && !choice.isEmpty()
                    ? new LlmCompletion(null, choice, "claude-haiku-4-5-20251001", 100, 20, "tool_use")
                    : new LlmCompletion(sentence, List.of(), "claude-haiku-4-5-20251001", 100, 20, "end_turn");
        });
        newPerson();
    }

    private void newPerson() {
        user = new User();
        user.setEmail("fyn-typed-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Zovrin Qelthar");
        user.setAccountScope(User.SCOPE_USER);
        user.setPhoneVerified(true);
        user.recordAiProcessingConsent(true, Instant.now());
        user.recordFynNotice(FynNotice.CURRENT_VERSION, Instant.now());
        user = users.save(user);
        subscriptions.provisionFreeSubscription(user.getId());

        Account account = new Account();
        account.setUserId(user.getId());
        account.setName(ACCOUNT_NAME);
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(new BigDecimal("4321"));
        account.setBalanceTypedAt(Instant.now());
        account = accounts.save(account);
        UUID household = category("Household");
        pay(account.getId(), household, SHOP, "900", null);
        pay(account.getId(), household, "UPI-" + PERSON.toUpperCase() + "-qzxalk@okaxis-UPI", "300", CounterpartyType.PERSON);
        pay(account.getId(), category("Travel"), "Qzx Cabs " + ACCOUNT_NUMBER, "200", null);
    }

    @AfterEach
    void switchOff() {
        flag("FYN_ANSWERS", false);
        flag("FYN_TYPED_ANSWERS", false);
    }

    @Test
    void theAnswerHasTheTappedAnswersFigures_andNothingPrivateWasSentOrLogged() throws Exception {
        choice = List.of(spending(List.of("Household"), "10"));

        JsonNode typed = data(chat(Map.of("message", "household in october", "cards", true)));

        assertThat(typed.at("/answer/sentence").asText())
                .isEqualTo("₹1,200 went to Household in October 2025. The largest was " + SHOP + ", at ₹900.");
        assertThat(typed.get("reply").asText()).startsWith(typed.at("/answer/sentence").asText());
        JsonNode tapped = data(post("/api/v1/fyn/ask", Map.of("lookup", "SPENDING", "categories", List.of("Household"),
                "from", "2025-10")));
        assertThat(typed.at("/answer/cards")).isEqualTo(tapped.at("/answer/cards"));
        assertThat(typed.at("/answer/note")).isEqualTo(tapped.at("/answer/note"));
        assertThat(typed.get("next")).isEqualTo(tapped.get("next"));

        // A follow-up, which replays the first two answers.
        choice = List.of(spending(List.of("Travel"), "10"), new ToolUse("b", "LOOK_UP_BALANCE", Map.of()));
        JsonNode more = data(chat(Map.of("message", "and travel, and what do I have?", "cards", true,
                "conversationId", typed.get("conversationId").asText())));
        assertThat(more.get("reply").asText()).contains("₹200 went to Travel").contains("Your balance is ₹4,321");
        assertThat(more.at("/answer/cards")).hasSize(2);

        assertThat(sent).hasSize(3);
        assertPrivate(sent.toString());
        List<Map<String, Object>> log = jdbc.queryForList("SELECT tool_inputs::text AS i, tool_outputs::text AS o, prompt_version, "
                + "error FROM ai_audit_log WHERE user_id = ?", user.getId());
        assertThat(log).hasSize(3).allSatisfy(row -> assertThat(row.get("error")).isNull());
        assertPrivate(log.toString());
        assertThat(log.toString()).contains("LOOK_UP_SPENDING").contains("₹1,200").contains("Household");
        assertPrivate(jdbc.queryForList("SELECT ai_replay::text FROM chat_messages WHERE conversation_id = ?::uuid",
                String.class, typed.get("conversationId").asText()).toString());
    }

    private static void assertPrivate(String text) {
        assertThat(text).doesNotContainIgnoringCase("qzx").doesNotContainIgnoringCase("korwati")
                .doesNotContain(ACCOUNT_NAME).doesNotContain(ACCOUNT_NUMBER).doesNotContainIgnoringCase("okaxis");
    }

    @Test
    void aPastChatOpensWithItsCards() throws Exception {
        choice = List.of(spending(List.of("Household"), "10"));
        JsonNode typed = data(chat(Map.of("message", "household in october", "cards", true)));

        JsonNode chat = data(rest.exchange("/api/v1/fyn/chats/" + typed.get("conversationId").asText(), HttpMethod.GET,
                new HttpEntity<>(headers()), String.class));

        assertThat(chat.get("title").asText()).isEqualTo("Household in October 2025");
        assertThat(chat.get("turns")).hasSize(2);
        assertThat(chat.at("/turns/0/content").asText()).isEqualTo("household in october");
        assertThat(chat.at("/turns/1/answer")).isEqualTo(typed.get("answer"));
        assertThat(chat.at("/turns/1/id")).isEqualTo(typed.get("messageId"));
    }

    @Test
    void withoutCardsOrWithEitherSwitchOff_itIsTodaysAnswer() throws Exception {
        sentence = "Here is what I found.";
        for (String off : List.of("no cards", "FYN_ANSWERS", "FYN_TYPED_ANSWERS")) {
            sent.clear();
            Map<String, Object> body = new HashMap<>(Map.of("message", "household in october"));
            if (off.equals("no cards")) {
                body.put("cards", false);
            } else {
                body.put("cards", true);
                flag(off, false);
            }

            JsonNode answer = data(chat(body));

            assertThat(answer.properties().stream().map(Map.Entry::getKey)).as(off)
                    .containsExactlyInAnyOrder("conversationId", "reply", "messageId");
            assertThat(answer.get("reply").asText()).isEqualTo("Here is what I found.");
            assertThat(sent.get(0).tools()).extracting(LlmClient.LlmTool::name).contains("GET_BALANCE");
            if (!off.equals("no cards")) flag(off, true);
        }
    }

    @Test
    void nothingIsSentUntilThePersonAgreesToWhatIsSent() throws Exception {
        user.recordFynNotice(null, null);
        user = users.save(user);
        choice = List.of(spending(List.of("Household"), "10"));
        assertThat(typedState()).isEqualTo("AGREE_FIRST");

        ResponseEntity<String> refused = chat(Map.of("message", "household in october", "cards", true));

        assertThat(refused.getStatusCode().value()).isEqualTo(403);
        assertThat(refused.getBody()).contains("PRIVACY_004");
        assertThat(sent).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM chat_conversations WHERE user_id = ?", Integer.class, user.getId())).isZero();

        // An app still showing an earlier wording cannot agree to this one.
        ResponseEntity<String> old = post("/api/v1/fyn/agree", Map.of("version", "2020-01"));
        assertThat(old.getStatusCode().value()).isEqualTo(409);
        assertThat(old.getBody()).contains("PRIVACY_005");
        assertThat(post("/api/v1/fyn/agree", Map.of()).getStatusCode().value()).isEqualTo(400);
        assertThat(typedState()).isEqualTo("AGREE_FIRST");

        assertThat(post("/api/v1/fyn/agree", Map.of("version", FynNotice.CURRENT_VERSION)).getStatusCode().value()).isEqualTo(200);
        assertThat(typedState()).isEqualTo("READY");
        assertThat(chat(Map.of("message", "household in october", "cards", true)).getStatusCode().value()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT metadata::text FROM audit_logs WHERE user_id = ? AND action = 'FYN_NOTICE_AGREED'",
                String.class, user.getId())).contains(FynNotice.CURRENT_VERSION);
    }

    @Test
    void turningAiOffTakesTheAgreementBack() throws Exception {
        assertThat(post("/api/v1/users/me/consent", Map.of("aiProcessing", false)).getStatusCode().value()).isEqualTo(200);
        assertThat(typedState()).isEqualTo("AI_OFF");
        ResponseEntity<String> refused = post("/api/v1/fyn/agree", Map.of("version", FynNotice.CURRENT_VERSION));
        assertThat(refused.getStatusCode().value()).as("agreeing here does not turn AI on everywhere").isEqualTo(403);
        assertThat(refused.getBody()).contains("PRIVACY_001");

        assertThat(post("/api/v1/users/me/consent", Map.of("aiProcessing", true)).getStatusCode().value()).isEqualTo(200);
        assertThat(typedState()).isEqualTo("AGREE_FIRST");
    }

    @Test
    void whileTypedAnswersAreOff_nobodyIsAsked() throws Exception {
        user.recordFynNotice(null, null);
        user = users.save(user);
        flag("FYN_TYPED_ANSWERS", false);
        assertThat(typedState()).isEqualTo("READY");
    }

    private String typedState() throws Exception {
        return data(rest.exchange("/api/v1/fyn/home", HttpMethod.GET, new HttpEntity<>(headers()), String.class)).at("/typed/state").asText();
    }

    @Test
    void onlyAnsweredQuestionsUseUpTheFreeOnes() throws Exception {
        choice = List.of(new ToolUse("t", "NO_LOOKUP", Map.of("reason", "ADVICE")));
        for (int i = 0; i < 4; i++) {
            assertThat(data(chat(Map.of("message", "should I buy gold", "cards", true))).get("reply").asText())
                    .startsWith("I can't give advice");
        }
        choice = List.of(spending(List.of(), "10"));
        for (int i = 0; i < 3; i++) assertThat(chat(Map.of("message", "october", "cards", true)).getStatusCode().value()).isEqualTo(200);

        ResponseEntity<String> fourth = chat(Map.of("message", "october", "cards", true));

        assertThat(fourth.getStatusCode().value()).isEqualTo(403);
        assertThat(fourth.getBody()).contains("ENTITLEMENT_005");
    }

    @Test
    void anotherPersonsChatIsNotFound() throws Exception {
        choice = List.of(spending(List.of(), "10"));
        String theirs = data(chat(Map.of("message", "october", "cards", true))).get("conversationId").asText();
        newPerson();

        ResponseEntity<String> response = chat(Map.of("message", "october", "cards", true, "conversationId", theirs));

        assertThat(response.getStatusCode().value()).isEqualTo(404);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM chat_messages WHERE conversation_id = ?::uuid", Integer.class, theirs))
                .isEqualTo(2);
    }

    // ---------------------------------------------------------------------------------------

    private static ToolUse spending(List<String> categories, String month) {
        return new ToolUse("s" + UUID.randomUUID(), "LOOK_UP_SPENDING", Map.of("categories", categories, "from", month, "to", month));
    }

    private UUID category(String name) {
        Category c = new Category();
        c.setUserId(user.getId());
        c.setName(name);
        return categories.save(c).getId();
    }

    private void pay(UUID account, UUID category, String description, String amount, CounterpartyType type) {
        Transaction t = new Transaction();
        t.setUserId(user.getId());
        t.setAccountId(account);
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setAmount(new BigDecimal(amount));
        t.setTxnDate(DAY);
        t.setDescription(description);
        t.setMerchant(description);
        if (type != null) t.setCounterpartyType(type);
        t.setCategoryId(category);
        t.setSource(Transaction.Source.MANUAL);
        transactions.save(t);
    }

    private void flag(String key, boolean on) {
        assertThat(jdbc.update("UPDATE feature_flags SET enabled = ? WHERE key = ?", on, key)).isEqualTo(1);
        caches.getCache(CacheConfig.FEATURE_FLAGS_CACHE).evict(key);
    }

    private JsonNode data(ResponseEntity<String> response) throws Exception {
        assertThat(response.getStatusCode().value()).as(response.getBody()).isEqualTo(200);
        return mapper.readTree(response.getBody()).get("data");
    }

    private ResponseEntity<String> chat(Map<String, Object> body) {
        return post("/api/v1/fyn/chat", body);
    }

    private ResponseEntity<String> post(String path, Map<String, Object> body) {
        return rest.exchange(path, HttpMethod.POST, new HttpEntity<>(body, headers()), String.class);
    }

    private HttpHeaders headers() {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }
}
