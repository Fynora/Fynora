package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Budget;
import com.finora.entity.Category;
import com.finora.entity.ChatMessage;
import com.finora.entity.Merchant;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.BudgetRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.ChatMessageRepository;
import com.finora.repository.MerchantRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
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
    @Autowired private MerchantRepository merchants;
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
        assertThat(note).contains("ends on 8 October");
        assertThat(answer.get("reply").asText()).isEqualTo(answer.at("/answer/sentence").asText() + " " + note);
        assertThat(answer.at("/answer/offerStatement").asBoolean()).isTrue();
    }

    @Test
    void theNoteIsNotSaidTwice() {
        octoberIsWhole();

        JsonNode answer = ask(Map.of("lookup", "SPENDING", "from", "2025-03"));

        assertThat(answer.get("reply").asText()).isEqualTo("We don't have a statement covering March 2025 yet.");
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

    /** The words alone must say it: an app may leave the card out. */
    @Test
    void anAccountLeftOutOfTheBalanceIsSaidInTheReply() {
        octoberIsWhole();
        account("Sample Wallet", Account.Type.WALLET);

        JsonNode answer = ask(Map.of("lookup", "BALANCE"));

        String warning = "The balance of Sample Wallet isn't known, so it isn't in this.";
        assertThat(answer.at("/answer/cards/0/kind").asText()).isEqualTo("BALANCE");
        assertThat(answer.at("/answer/note").asText()).isEqualTo(warning);
        assertThat(answer.get("reply").asText()).endsWith(". " + warning);
    }

    @Test
    void aBalanceNothingStatedIsNotGivenAsAFigure() {
        buy("300", OCT.atDay(2), "Transport");

        JsonNode answer = ask(Map.of("lookup", "BALANCE"));

        assertThat(answer.get("reply").asText())
                .isEqualTo("I don't know your balance yet. No statement has shown one, and none has been entered.");
        assertThat(answer.at("/answer/cards")).isEmpty();
    }

    @Test
    void aLongTitleIsCut() {
        List<String> names = List.of("Transport and everything about it", "Groceries for the whole house", "Rent and repairs");
        names.forEach(this::category);

        String chat = ask(Map.of("lookup", "SPENDING", "categories", names, "from", "2025-10")).get("conversationId").asText();

        assertThat(data(get("/fyn/chats/" + chat)).get("title").asText()).hasSize(61).endsWith("…");
    }

    @Test
    void anAccountWithNothingInItYetIsStillARecord() {
        account("Sample Cash", Account.Type.WALLET);

        assertThat(data(get("/fyn/home")).get("hasRecords").asBoolean()).isTrue();
    }

    @Test
    void anUnknownCategoryIsAnswered() {
        octoberIsWhole();

        JsonNode answer = ask(Map.of("lookup", "SPENDING", "categories", List.of("Pets"), "from", "2025-10"));

        assertThat(answer.get("reply").asText()).isEqualTo("You don't have a category named Pets.");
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
        assertThat(List.of("/fyn/home", "/fyn/chats", "/fyn/chats/" + UUID.randomUUID()))
                .allSatisfy(path -> assertThat(get(path).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
    }

    @Test
    void noPlanIs403() throws Exception {
        user = savedUser();

        ResponseEntity<String> response = post(Map.of("lookup", "BALANCE"));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(mapper.readTree(response.getBody()).get("errorCode").asText()).isEqualTo("ENTITLEMENT_001");
        assertThat(List.of("/fyn/home", "/fyn/chats", "/fyn/chats/" + UUID.randomUUID()))
                .allSatisfy(path -> assertThat(get(path).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN));
    }

    @Test
    void aNewPersonGetsWordsNotAnError() {
        assertThat(ask(Map.of("lookup", "BALANCE")).get("reply").asText()).isEqualTo("Add a statement to ask me about your spending, budgets and balance.");
        assertThat(ask(Map.of("lookup", "BUDGETS")).get("reply").asText()).isEqualTo("You haven't set up any budgets yet.");
        assertThat(ask(Map.of("lookup", "SPENDING")).get("reply").asText()).startsWith("We don't have a statement covering ");
    }

    // ------------------------------------------------------------------ past chats

    @Test
    void chatsAreNewestFirstAndOnlyMine() {
        octoberIsWhole();
        String older = ask(Map.of("lookup", "BALANCE")).get("conversationId").asText();
        String newer = ask(Map.of("lookup", "SPENDING", "from", "2025-10")).get("conversationId").asText();
        assertThat(ids(data(get("/fyn/chats")))).containsExactly(newer, older);

        ask(Map.of("lookup", "BUDGETS", "conversationId", older));

        JsonNode list = data(get("/fyn/chats"));
        assertThat(ids(list)).as("a chat used again comes first").containsExactly(older, newer);
        assertThat(list.at("/chats/1/title").asText()).isEqualTo("Spending in October 2025");
        assertThat(list.at("/chats/1/updatedAt").asText()).isNotBlank();
        assertThat(list.get("more").asBoolean()).isFalse();
        user = person();
        assertThat(ids(data(get("/fyn/chats")))).isEmpty();
    }

    @Test
    void twentyAPage() {
        for (int i = 0; i < 21; i++) {
            jdbc.update("INSERT INTO chat_conversations (user_id, title, updated_at) VALUES (?, ?, now() - make_interval(mins => ?))",
                    user.getId(), i == 0 ? null : "Chat " + i, i);
        }

        JsonNode first = data(get("/fyn/chats"));
        JsonNode second = data(get("/fyn/chats?page=1"));

        assertThat(first.get("chats")).hasSize(20);
        assertThat(first.get("more").asBoolean()).isTrue();
        assertThat(first.at("/chats/0/title").asText()).as("a chat with no title yet").isEqualTo("Chat");
        assertThat(second.get("chats")).hasSize(1);
        assertThat(second.at("/chats/0/title").asText()).isEqualTo("Chat 20");
        assertThat(second.get("more").asBoolean()).isFalse();
        assertThat(data(get("/fyn/chats?page=99")).get("chats")).isEmpty();
        assertThat(get("/fyn/chats?page=-1").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(get("/fyn/chats?page=x").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(data(get("/fyn/chats?page=" + Integer.MAX_VALUE)).get("chats")).isEmpty();
    }

    @Test
    void anOldCardKeepsItsFigures() {
        octoberIsWhole();
        JsonNode given = ask(Map.of("lookup", "SPENDING", "from", "2025-10"));
        buy("5000", OCT.atDay(20), "Transport");

        JsonNode chat = data(get("/fyn/chats/" + given.get("conversationId").asText()));

        assertThat(chat.get("title").asText()).isEqualTo("Spending in October 2025");
        assertThat(chat.at("/turns/0/role").asText()).isEqualTo("user");
        assertThat(chat.at("/turns/0/answer").isNull()).isTrue();
        assertThat(chat.at("/turns/1/role").asText()).isEqualTo("assistant");
        assertThat(chat.at("/turns/1/createdAt").asText()).isNotBlank();
        assertThat(chat.at("/turns/1/answer")).isEqualTo(given.get("answer"));
    }

    @Test
    void aCardThatCannotBeReadLeavesTheWords() {
        JsonNode given = ask(Map.of("lookup", "BUDGETS"));
        jdbc.update("UPDATE chat_messages SET answer_json = '{\"cards\": 7}' WHERE id = ?::uuid", given.get("messageId").asText());

        JsonNode turn = data(get("/fyn/chats/" + given.get("conversationId").asText())).at("/turns/1");

        assertThat(turn.get("content").asText()).isEqualTo("You haven't set up any budgets yet.");
        assertThat(turn.get("answer").isNull()).isTrue();
    }

    @Test
    void anotherPersonsChatCannotBeOpened() {
        String chat = ask(Map.of("lookup", "BUDGETS")).get("conversationId").asText();
        user = person();

        assertThat(get("/fyn/chats/" + chat).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(get("/fyn/chats/" + UUID.randomUUID()).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }

    /** An installed app opens on its latest chat, which can now hold tapped turns. */
    @Test
    void anOldAppReadsATappedTurnAsWords() {
        JsonNode given = ask(Map.of("lookup", "BUDGETS"));

        JsonNode turn = data(get("/fyn/chat/history")).at("/turns/1");

        assertThat(turn.properties()).extracting(Map.Entry::getKey).containsExactlyInAnyOrder("id", "role", "content", "feedback");
        assertThat(turn.get("content").asText()).isEqualTo(given.get("reply").asText());
    }

    // ------------------------------------------------------------------ the opening screen

    @Test
    void aNewPersonGetsAnEmptyOpeningScreen() {
        JsonNode home = data(get("/fyn/home"));

        assertThat(home.get("hasRecords").asBoolean()).isFalse();
        assertThat(home.get("checks")).isEmpty();
        assertThat(home.get("checksTotal").asInt()).isZero();
        assertThat(home.get("covered").isNull()).isTrue();
        assertThat(home.get("questions")).isEmpty();
        assertThat(home.at("/typed/state").asText()).isEqualTo("AI_OFF");
        assertThat(home.at("/typed/left").asInt()).isEqualTo(3);
        assertThat(home.at("/typed/limit").asInt()).isEqualTo(3);
    }

    @Test
    void readyQuestionsHaveAnswers() {
        octoberIsWhole();
        budget("Transport", "500");

        JsonNode home = data(get("/fyn/home"));

        assertThat(home.get("hasRecords").asBoolean()).isTrue();
        assertThat(home.get("covered").asText()).isEqualTo("From your statements: Sample Savings to 31 October 2025.");
        assertThat(home.get("questions")).extracting(q -> q.get("text").asText()).containsExactly(
                "How much did I spend in October 2025?", "How much went to Groceries in October 2025?",
                "Am I over any budget?", "What is my balance?");
        for (JsonNode question : home.get("questions")) {
            Map<String, Object> body = mapper.convertValue(question, new com.fasterxml.jackson.core.type.TypeReference<>() {});
            JsonNode answer = ask(body);
            assertThat(answer.get("question")).isEqualTo(question.get("text"));
            assertThat(answer.at("/answer/cards")).as(question.toString()).hasSize(1);
        }
    }

    @Test
    void aQuestionWithoutAnAnswerIsNotOffered() {
        bank = account("Sample Card", Account.Type.CREDIT_CARD);
        buy("300", OCT.atDay(2), "Transport");

        assertThat(data(get("/fyn/home")).get("questions")).extracting(q -> q.get("text").asText()).containsExactly(
                "How much did I spend in October 2025?", "How much went to Transport in October 2025?");
    }

    @Test
    void theChecksAreTheInsightsRows() {
        insightFlag(true);
        try {
            statement(OCT.atDay(1), OCT.atEndOfMonth());
            for (String shop : List.of("Alpha", "Bravo", "Delta", "Gamma")) {
                Merchant m = new Merchant();
                m.setUserId(user.getId());
                m.setCanonicalName("Sample " + shop);
                UUID merchant = merchants.save(m).getId();
                for (String reference : List.of("REF-A", "REF-B")) {
                    Transaction t = buy("900", OCT.atDay(5), shop);
                    t.setMerchantId(merchant);
                    t.setCounterpartyType(CounterpartyType.BUSINESS);
                    t.setReferenceNumber(reference);
                    transactions.save(t);
                }
            }
            JsonNode insights = data(get("/insights/look-at?also=PAGE_V2,EQUAL_PAYMENTS,BANK_CHARGE,PRICE_CHANGE,"
                    + "REPAY_CHECK,SETTLE_OWED,PART_CHECK,REPEAT_CHECK")).get("rows");
            assertThat(insights.size()).as("enough rows to fold").isGreaterThan(3);

            JsonNode home = data(get("/fyn/home"));

            assertThat(home.get("checksTotal").asInt()).isEqualTo(insights.size());
            assertThat(home.get("checks")).hasSize(3);
            for (int i = 0; i < 3; i++) assertThat(home.get("checks").get(i)).isEqualTo(insights.get(i));

            JsonNode done = insights.get(0);
            rest.exchange("/api/v1/insights/acknowledgements", HttpMethod.POST, new HttpEntity<>(Map.of(
                    "kind", done.get("ackKind").asText(), "itemKey", done.get("ackItemKey").asText()), bearer()), String.class);

            JsonNode after = data(get("/fyn/home"));
            assertThat(after.get("checksTotal").asInt()).isEqualTo(insights.size() - 1);
            assertThat(after.at("/checks/0/key")).isEqualTo(insights.get(1).get("key"));
        } finally {
            insightFlag(false);
        }
    }

    private void insightFlag(boolean on) {
        jdbc.update("UPDATE feature_flags SET enabled = ? WHERE key = 'INSIGHT_EQUAL_PAYMENTS'", on);
        caches.getCache(com.finora.config.CacheConfig.FEATURE_FLAGS_CACHE).evict("INSIGHT_EQUAL_PAYMENTS");
    }

    private static List<String> ids(JsonNode list) {
        List<String> ids = new ArrayList<>();
        list.get("chats").forEach(c -> ids.add(c.get("id").asText()));
        return ids;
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

    private Transaction buy(String amount, LocalDate day, String category) {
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
        return transactions.save(t);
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
