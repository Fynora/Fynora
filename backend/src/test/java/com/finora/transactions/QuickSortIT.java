package com.finora.transactions;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserMerchantCategoryResolutionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import com.finora.util.CounterpartyType;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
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

/** Quick sort's endpoints through the real security chain, the real answer path and the database. */
class QuickSortIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private UserMerchantCategoryResolutionRepository resolutionRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private MeterRegistry meterRegistry;
    @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbc;
    private final ObjectMapper mapper = new ObjectMapper();

    private User user;
    private UUID accountId;
    private UUID otherId;
    private LocalDate nextDate = LocalDate.of(2026, 9, 30);

    @BeforeEach
    void setUp() {
        user = newUser();
        accountId = newAccount(user.getId());
        otherId = category(user.getId(), "Other");
        category(user.getId(), "Personal Transfer");
    }

    @Test
    void answeringFilesEveryWaitingPaymentOfThatPayeeAndRemembersIt() throws Exception {
        UUID a = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID b = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID c = seed(user.getId(), accountId, "vpa:samplea", 100);

        JsonNode answer = data(post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + a + "\",\"category\":\"Groceries\",\"kind\":\"SHOP\"}", user));

        assertThat(answer.get("filed").asInt()).isEqualTo(3);
        assertThat(answer.get("amount").decimalValue()).isEqualByComparingTo("300");
        assertThat(answer.get("remembered").asBoolean()).isTrue();
        for (UUID id : List.of(a, b, c)) {
            Transaction t = reload(id);
            assertThat(t.isCategoryManuallySet()).isTrue();
            assertThat(t.isNeedsCategoryReview()).isFalse();
            assertThat(t.getQuickSortedAt()).isNotNull();
        }
        assertThat(questionIds(batch(0))).doesNotContain("vpa:samplea|EXPENSE");
        assertThat(resolutionRepository.findByUserIdAndCounterpartyKeyAndDirection(
                user.getId(), "vpa:samplea", Transaction.Type.EXPENSE)).isPresent();
    }

    @Test
    void patternCountsPaymentsThatAreNotWaiting() throws Exception {
        seed(user.getId(), accountId, "vpa:samplea", 100);
        seed(user.getId(), accountId, "vpa:samplea", 200);
        UUID sortedA = seed(user.getId(), accountId, "vpa:samplea", 300);
        UUID sortedB = seed(user.getId(), accountId, "vpa:samplea", 400);
        quickSorted(sortedA, t -> {});
        quickSorted(sortedB, t -> {});

        JsonNode q = questionFor(batch(0), "vpa:samplea|EXPENSE");

        assertThat(q.get("payments").asInt()).isEqualTo(2);
        assertThat(q.get("allPayments").asInt()).isEqualTo(4);
        assertThat(q.get("recent")).hasSize(4);
        assertThat(q.get("typicalLow").decimalValue()).isEqualByComparingTo("100");
        assertThat(q.get("typicalHigh").decimalValue()).isEqualByComparingTo("300");
    }

    @Test
    void patternSkipsDuplicatesAndOtherAccounts() throws Exception {
        seed(user.getId(), accountId, "vpa:samplea", 100);
        seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID duplicate = seed(user.getId(), accountId, "vpa:samplea", 999);
        quickSorted(duplicate, t -> t.setReconciliationStatus(Transaction.ReconciliationStatus.DUPLICATE));
        UUID goneAccount = newAccount(user.getId());
        UUID onGoneAccount = seed(user.getId(), goneAccount, "vpa:samplea", 999);
        quickSorted(onGoneAccount, t -> {});
        accountRepository.deleteById(goneAccount);

        JsonNode q = questionFor(batch(0), "vpa:samplea|EXPENSE");

        assertThat(q.get("allPayments").asInt()).isEqualTo(2);
        assertThat(q.get("recent")).hasSize(2);
    }

    @Test
    void patternLeavesOutRowsNoTotalCounts() throws Exception {
        // A refreshed statement leaves its old rows on file as SUPERSEDED; with transfers and
        // duplicate marks they are out of every total, so they are out of the count too.
        seed(user.getId(), accountId, "vpa:samplea", 100);
        seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID superseded = seed(user.getId(), accountId, "vpa:samplea", 100);
        quickSorted(superseded, t -> t.setReconciliationStatus(Transaction.ReconciliationStatus.SUPERSEDED));
        UUID transfer = seed(user.getId(), accountId, "vpa:samplea", 100);
        quickSorted(transfer, t -> t.setTransfer(true));

        JsonNode q = questionFor(batch(0), "vpa:samplea|EXPENSE");

        assertThat(q.get("allPayments").asInt()).isEqualTo(2);
        assertThat(q.get("recent")).hasSize(2);
    }

    // "See all N in Transactions" opens the Transactions list narrowed to the question's payee
    // (payeeOf). A text search for the payee's name, measured on production, fell short of N for
    // many payees and showed other payees' rows for others; this list must hold exactly the N rows.
    @Test
    void seeAllListsExactlyThePaymentsThePatternCounts() throws Exception {
        UUID waiting = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID filed = seed(user.getId(), accountId, "vpa:samplea", 120);
        quickSorted(filed, t -> { });
        for (Transaction.ReconciliationStatus left : List.of(Transaction.ReconciliationStatus.SUPERSEDED,
                Transaction.ReconciliationStatus.DUPLICATE, Transaction.ReconciliationStatus.REFUND,
                Transaction.ReconciliationStatus.REVERSAL)) {
            quickSorted(seed(user.getId(), accountId, "vpa:samplea", 100), t -> t.setReconciliationStatus(left));
        }
        quickSorted(seed(user.getId(), accountId, "vpa:samplea", 100), t -> t.setTransfer(true));
        quickSorted(seed(user.getId(), accountId, "vpa:samplea", 100), t -> t.setIsDuplicateOf(waiting));
        quickSorted(seed(user.getId(), accountId, "vpa:samplea", 100), t -> t.setTxnType(Transaction.Type.INCOME));
        // Same printed name, another payee: a name search would show it.
        seed(user.getId(), accountId, "vpa:sampleb", 100);

        JsonNode q = questionFor(batch(0), "vpa:samplea|EXPENSE");
        JsonNode list = transactions("size=50&payeeOf=" + q.get("anchorTransactionId").asText());

        assertThat(q.get("allPayments").asInt()).isEqualTo(2);
        assertThat(list.get("totalElements").asInt()).isEqualTo(2);
        assertThat(ids(list)).containsExactlyInAnyOrder(waiting.toString(), filed.toString());
    }

    @Test
    void seeAllContinuesFromARowWithinThePayee() throws Exception {
        UUID newest = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID middle = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID oldest = seed(user.getId(), accountId, "vpa:samplea", 100);
        seed(user.getId(), accountId, "vpa:sampleb", 100);

        JsonNode rest = transactions("size=10&payeeOf=" + newest + "&after=" + newest);

        assertThat(ids(rest)).containsExactly(middle.toString(), oldest.toString());
    }

    @Test
    void seeAllForSomeoneElsesRowListsNothing() throws Exception {
        seed(user.getId(), accountId, "vpa:samplea", 100);
        User other = newUser();
        UUID theirs = seed(other.getId(), newAccount(other.getId()), "vpa:samplea", 100);

        JsonNode list = transactions("payeeOf=" + theirs);

        assertThat(list.get("totalElements").asInt()).isZero();
    }

    private JsonNode transactions(String query) throws Exception {
        return data(restTemplate.exchange("/api/v1/transactions?" + query, HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class));
    }

    private static List<String> ids(JsonNode page) {
        List<String> ids = new ArrayList<>();
        page.get("content").forEach(t -> ids.add(t.get("id").asText()));
        return ids;
    }

    @Test
    void rowQuestionHasNoPattern() throws Exception {
        seed(user.getId(), accountId, null, 100);

        JsonNode q = batch(0).get("questions").get(0);

        assertThat(q.get("id").asText()).startsWith("row:");
        assertThat(q.get("allPayments").isNull()).isTrue();
        assertThat(q.get("recent")).isEmpty();
    }

    private static JsonNode questionFor(JsonNode batch, String id) {
        for (JsonNode q : batch.get("questions")) {
            if (id.equals(q.get("id").asText())) return q;
        }
        throw new AssertionError("no question " + id + " in " + batch);
    }

    // AI sorting after an import files rows as the AI's guess; whether customers keep those guesses is
    // what judges it (spec 2026-11-14-ai-sort-after-import, "Measuring").
    @Test
    void quickSortCountsAnAiGuessKeptOrChanged() throws Exception {
        UUID personalTransfer = categoryRepository.findByUserIdAndName(user.getId(), "Personal Transfer").orElseThrow().getId();
        UUID kept = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID changed = seed(user.getId(), accountId, "vpa:sampleb", 100);
        for (UUID id : List.of(kept, changed)) {
            Transaction t = reload(id);
            t.setCategoryId(personalTransfer);
            t.setDecisionSource(Transaction.DecisionSource.AI_FALLBACK);
            transactionRepository.save(t);
        }
        double keptBefore = aiGuess("kept");
        double changedBefore = aiGuess("changed");

        data(post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + kept + "\",\"category\":\"Personal Transfer\",\"kind\":\"GUESS\"}", user));
        data(post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + changed + "\",\"category\":\"Groceries\",\"kind\":\"GUESS\"}", user));

        assertThat(aiGuess("kept") - keptBefore).isEqualTo(1);
        assertThat(aiGuess("changed") - changedBefore).isEqualTo(1);
    }

    private double aiGuess(String outcome) {
        Counter c = meterRegistry.find("finora.quick_sort.ai_guess_answered").tag("outcome", outcome).counter();
        return c == null ? 0 : c.count();
    }

    @Test
    void answeringWithWhoStampsTheTypeThenFilesTheCategory() throws Exception {
        category(user.getId(), "Groceries");
        UUID a = seed(user.getId(), accountId, "vpa:samplewho", 100);
        UUID b = seed(user.getId(), accountId, "vpa:samplewho", 100);
        for (UUID id : List.of(a, b)) {
            Transaction t = reload(id);
            t.setCounterpartyType(CounterpartyType.UNKNOWN);
            transactionRepository.save(t);
        }

        JsonNode answer = data(post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + a + "\",\"category\":\"Groceries\",\"kind\":\"SHOP\",\"who\":\"BUSINESS\"}", user));

        assertThat(answer.get("filed").asInt()).isEqualTo(2);
        for (UUID id : List.of(a, b)) {
            Transaction t = reload(id);
            assertThat(t.getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
            assertThat(t.isCounterpartyTypeSetByCustomer()).isTrue();
            assertThat(t.isNeedsCategoryReview()).isFalse();
        }
    }

    @Test
    void answeringWithoutWhoLeavesTheTypeAlone() throws Exception {
        // An app build older than the who step sends no "who".
        UUID a = seed(user.getId(), accountId, "vpa:samplenowho", 100);

        data(post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + a + "\",\"category\":\"Personal Transfer\",\"kind\":\"SHOP\"}", user));

        Transaction t = reload(a);
        assertThat(t.getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
        assertThat(t.isCounterpartyTypeSetByCustomer()).isFalse();
        assertThat(t.isNeedsCategoryReview()).isFalse();
    }

    @Test
    void getWhoReturnsTheUnknownPayeesForTheMonth() throws Exception {
        UUID known = seed(user.getId(), accountId, "vpa:sampleknown", 100);
        UUID unknownA = seed(user.getId(), accountId, "vpa:sampleunknown", 300);
        UUID unknownB = seed(user.getId(), accountId, "vpa:sampleunknown", 200);
        for (UUID id : List.of(unknownA, unknownB)) {
            Transaction t = reload(id);
            t.setCounterpartyType(CounterpartyType.UNKNOWN);
            transactionRepository.save(t);
        }
        String month = java.time.YearMonth.from(reload(known).getTxnDate()).toString();

        JsonNode who = data(restTemplate.exchange("/api/v1/transactions/quick-sort/who?month=" + month,
                HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class));

        assertThat(who.get("total").asInt()).isEqualTo(1);
        JsonNode q = who.get("questions").get(0);
        assertThat(q.get("payments").asInt()).isEqualTo(2);
        assertThat(q.get("total").decimalValue()).isEqualByComparingTo("500");
        assertThat(q.get("anchorTransactionId").asText()).isIn(unknownA.toString(), unknownB.toString());
        assertThat(q.has("counterpartyKey")).isFalse();
    }

    @Test
    void answerWithoutSourceStillFilesThePayee() throws Exception {
        // An app build older than the Dashboard questions sends no source.
        seed(user.getId(), accountId, "vpa:samplea", 100);
        seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID anchor = seed(user.getId(), accountId, "vpa:samplea", 100);

        JsonNode answer = data(post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + anchor + "\",\"category\":\"Groceries\",\"kind\":\"SHOP\"}", user));

        assertThat(answer.get("filed").asInt()).isEqualTo(3);
    }

    @Test
    void dashboardSourceIsAcceptedOnBatchAndAnswer() throws Exception {
        seed(user.getId(), accountId, "vpa:samplea", 100);
        seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID anchor = seed(user.getId(), accountId, "vpa:samplea", 100);
        seed(user.getId(), accountId, "vpa:sampleb", 50);

        JsonNode fromDashboard = data(restTemplate.exchange("/api/v1/transactions/quick-sort?skip=0&source=DASHBOARD",
                HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class));
        assertThat(questionIds(fromDashboard)).isEqualTo(questionIds(batch(0)));

        JsonNode answer = data(post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + anchor + "\",\"category\":\"Groceries\",\"kind\":\"SHOP\","
                        + "\"source\":\"DASHBOARD\"}", user));
        assertThat(answer.get("filed").asInt()).isEqualTo(3);
    }

    @Test
    void answeringNeverRefilesAPaymentOfThePayeeThatWasNotWaiting() throws Exception {
        UUID a = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID b = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID filedByRule = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID shoppingId = category(user.getId(), "Shopping");
        Transaction ruled = reload(filedByRule);
        ruled.setNeedsCategoryReview(false);
        ruled.setDecisionSource(Transaction.DecisionSource.KEYWORD_MATCH);
        ruled.setCategoryId(shoppingId);
        transactionRepository.save(ruled);

        JsonNode answer = data(post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + a + "\",\"category\":\"Groceries\",\"kind\":\"SHOP\"}", user));

        // The question showed the two waiting payments; only those are filed.
        assertThat(answer.get("filed").asInt()).isEqualTo(2);
        assertThat(answer.get("amount").decimalValue()).isEqualByComparingTo("200");
        assertThat(reload(b).isNeedsCategoryReview()).isFalse();
        Transaction untouched = reload(filedByRule);
        assertThat(untouched.getCategoryId()).isEqualTo(shoppingId);
        assertThat(untouched.getDecisionSource()).isEqualTo(Transaction.DecisionSource.KEYWORD_MATCH);
        assertThat(untouched.getQuickSortedAt()).isNull();
        // The payee is still remembered for future imports.
        assertThat(resolutionRepository.findByUserIdAndCounterpartyKeyAndDirection(
                user.getId(), "vpa:samplea", Transaction.Type.EXPENSE)).isPresent();
    }

    @Test
    void theMoneyFiledLeavesOutAWaitingPaymentTheUserChoseByHand() throws Exception {
        UUID a = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID b = seed(user.getId(), accountId, "vpa:samplea", 40);
        UUID chosen = seed(user.getId(), accountId, "vpa:samplea", 700);
        Transaction byHand = reload(chosen);
        byHand.setCategoryManuallySet(true);
        transactionRepository.save(byHand);

        JsonNode answer = data(post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + a + "\",\"category\":\"Groceries\",\"kind\":\"SHOP\"}", user));

        assertThat(answer.get("filed").asInt()).isEqualTo(2);
        assertThat(answer.get("amount").decimalValue()).isEqualByComparingTo("140");
        assertThat(answer.get("remembered").asBoolean()).isTrue();
        assertThat(reload(chosen).getQuickSortedAt()).isNull();
    }

    @Test
    void answeringARowOnAKeyThatNamesNoOneFilesOnlyThatRow() throws Exception {
        UUID a = seed(user.getId(), accountId, "cut:samplepay.12", 100);
        UUID b = seed(user.getId(), accountId, "cut:samplepay.12", 90);

        JsonNode answer = data(post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + a + "\",\"category\":\"Dining\",\"kind\":\"SHOP\"}", user));

        assertThat(answer.get("filed").asInt()).isEqualTo(1);
        assertThat(answer.get("amount").decimalValue()).isEqualByComparingTo("100");
        assertThat(answer.get("remembered").asBoolean()).isFalse();
        assertThat(reload(a).isNeedsCategoryReview()).isFalse();
        assertThat(reload(b).isNeedsCategoryReview()).isTrue();
        assertThat(reload(b).getQuickSortedAt()).isNull();
    }

    @Test
    void answeringOnPurposeWithPersonalTransferResolvesIt() throws Exception {
        UUID a = seed(user.getId(), accountId, "vpa:ravi", 300);

        post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + a + "\",\"category\":\"Personal Transfer\",\"kind\":\"PERSON_PAID\"}", user);

        assertThat(reload(a).isNeedsCategoryReview()).isFalse();
        assertThat(reload(a).getDecisionSource()).isEqualTo(Transaction.DecisionSource.MANUAL);
    }

    @Test
    void answeringARowAlreadyChosenElsewhereDoesNotFail() throws Exception {
        UUID a = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID b = seed(user.getId(), accountId, "vpa:samplea", 100);
        Transaction chosen = reload(b);
        chosen.setCategoryManuallySet(true);
        chosen.setNeedsCategoryReview(false);
        transactionRepository.save(chosen);

        ResponseEntity<String> response = post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + a + "\",\"category\":\"Groceries\",\"kind\":\"SHOP\"}", user);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(data(response).get("filed").asInt()).isEqualTo(1);
        assertThat(reload(b).getQuickSortedAt()).isNull();
    }

    @Test
    void anotherUsersRowCannotBeAnswered() throws Exception {
        User other = newUser();
        UUID theirs = seed(other.getId(), newAccount(other.getId()), "vpa:samplea", 100);

        ResponseEntity<String> response = post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + theirs + "\",\"category\":\"Groceries\",\"kind\":\"SHOP\"}", user);

        assertThat(response.getStatusCode().is4xxClientError()).isTrue();
        assertThat(reload(theirs).isNeedsCategoryReview()).isTrue();
    }

    @Test
    void keepRestClearsTheFlagAndKeepsTheCategory() throws Exception {
        UUID a = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID b = seed(user.getId(), accountId, "vpa:sampleb", 50);
        long versionBefore = reload(a).getVersion();

        JsonNode result = data(post("/api/v1/transactions/quick-sort/keep-rest",
                "{\"transactionIds\":[\"" + a + "\",\"" + b + "\"]}", user));

        assertThat(result.get("cleared").asInt()).isEqualTo(2);
        Transaction t = reload(a);
        assertThat(t.isNeedsCategoryReview()).isFalse();
        assertThat(t.getCategoryId()).isEqualTo(otherId);
        assertThat(t.getDecisionSource()).isEqualTo(Transaction.DecisionSource.MERCHANT_DEFAULT);
        assertThat(t.isCategoryManuallySet()).isFalse();
        assertThat(t.getVersion()).isEqualTo(versionBefore + 1);
    }

    @Test
    void keepRestSkipsRowsNotWaitingChosenOrNotOwned() throws Exception {
        User other = newUser();
        UUID theirs = seed(other.getId(), newAccount(other.getId()), "vpa:samplea", 100);
        UUID chosen = seed(user.getId(), accountId, "vpa:sampleb", 100);
        Transaction c = reload(chosen);
        c.setCategoryManuallySet(true);
        transactionRepository.save(c);
        UUID notWaiting = seed(user.getId(), accountId, "vpa:samplec", 100);
        Transaction n = reload(notWaiting);
        n.setNeedsCategoryReview(false);
        transactionRepository.save(n);

        JsonNode result = data(post("/api/v1/transactions/quick-sort/keep-rest",
                "{\"transactionIds\":[\"" + theirs + "\",\"" + chosen + "\",\"" + notWaiting + "\"]}", user));

        assertThat(result.get("cleared").asInt()).isZero();
        assertThat(reload(theirs).isNeedsCategoryReview()).isTrue();
        assertThat(reload(chosen).isNeedsCategoryReview()).isTrue();
    }

    @Test
    void keepRestRejectsMoreThanTwoThousandIds() throws Exception {
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < 2001; i++) ids.add("\"" + UUID.randomUUID() + "\"");

        ResponseEntity<String> response = post("/api/v1/transactions/quick-sort/keep-rest",
                "{\"transactionIds\":[" + String.join(",", ids) + "]}", user);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void changingAnAnsweredRowLaterIsCounted() throws Exception {
        UUID answered = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID never = seed(user.getId(), accountId, "vpa:sampleb", 100);
        post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + answered + "\",\"category\":\"Groceries\",\"kind\":\"SHOP\"}", user);
        double before = count("finora.quick_sort.answer_changed_later");

        send(HttpMethod.PATCH, "/api/v1/transactions/" + never + "/category", "{\"category\":\"Dining\"}", user);
        assertThat(count("finora.quick_sort.answer_changed_later")).isEqualTo(before);

        send(HttpMethod.PATCH, "/api/v1/transactions/" + answered + "/category", "{\"category\":\"Dining\"}", user);
        assertThat(count("finora.quick_sort.answer_changed_later")).isEqualTo(before + 1);
    }

    @Test
    void countersMove() throws Exception {
        UUID a = seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID b = seed(user.getId(), accountId, "vpa:sampleb", 5);
        double batches = count("finora.quick_sort.batches_shown");
        double shown = count("finora.quick_sort.questions_shown");
        double answered = meterRegistry.find("finora.quick_sort.answered").tag("kind", "SHOP").counter() == null ? 0
                : meterRegistry.find("finora.quick_sort.answered").tag("kind", "SHOP").counter().count();
        double more = count("finora.quick_sort.more_taken");
        double stop = count("finora.quick_sort.stop_asking_taken");
        double stopRows = count("finora.quick_sort.stop_asking_rows");

        int size = batch(0).get("questions").size();
        post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + a + "\",\"category\":\"Groceries\",\"kind\":\"SHOP\"}", user);
        post("/api/v1/transactions/quick-sort/more", "{}", user);
        post("/api/v1/transactions/quick-sort/keep-rest", "{\"transactionIds\":[\"" + b + "\"]}", user);

        assertThat(count("finora.quick_sort.batches_shown")).isEqualTo(batches + 1);
        assertThat(count("finora.quick_sort.questions_shown")).isEqualTo(shown + size);
        assertThat(meterRegistry.find("finora.quick_sort.answered").tag("kind", "SHOP").counter().count())
                .isEqualTo(answered + 1);
        assertThat(count("finora.quick_sort.more_taken")).isEqualTo(more + 1);
        assertThat(count("finora.quick_sort.stop_asking_taken")).isEqualTo(stop + 1);
        assertThat(count("finora.quick_sort.stop_asking_rows")).isEqualTo(stopRows + 1);
    }

    @Test
    void aPreviewIsNotCountedAsABatchShown() throws Exception {
        seed(user.getId(), accountId, "vpa:samplea", 100);
        double batches = count("finora.quick_sort.batches_shown");

        JsonNode preview = data(restTemplate.exchange("/api/v1/transactions/quick-sort?preview=true", HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class));

        assertThat(preview.get("questions").size()).isEqualTo(1);
        assertThat(count("finora.quick_sort.batches_shown")).isEqualTo(batches);
    }

    @Test
    void theBatchIsTheUsersOwnWaitingRows() throws Exception {
        seed(user.getId(), accountId, "vpa:samplea", 100);
        User other = newUser();
        seed(other.getId(), newAccount(other.getId()), "vpa:theirs", 900);

        JsonNode batch = batch(0);

        assertThat(questionIds(batch)).containsExactly("vpa:samplea|EXPENSE");
        assertThat(batch.get("waitingTotal").decimalValue()).isEqualByComparingTo("100");
    }

    // The progress a person sees: what Quick sort already filed, beside what still waits. Each visit
    // used to start at 0% because only the waiting money came back.
    @Test
    void theBatchCarriesTheMoneyAlreadyQuickSorted() throws Exception {
        UUID a = seed(user.getId(), accountId, "vpa:samplea", 100);
        seed(user.getId(), accountId, "vpa:samplea", 100);
        seed(user.getId(), accountId, "vpa:sampleb", 50);
        assertThat(batch(0).get("sortedTotal").decimalValue()).isEqualByComparingTo("0");

        data(post("/api/v1/transactions/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + a + "\",\"category\":\"Groceries\",\"kind\":\"SHOP\"}", user));

        JsonNode after = batch(0);
        assertThat(after.get("sortedTotal").decimalValue()).isEqualByComparingTo("200");
        assertThat(after.get("waitingTotal").decimalValue()).isEqualByComparingTo("50");
    }

    // Counted the way waitingTotal is: the user's own rows, on accounts they still have, duplicates
    // left out, money in and out both as a positive amount. A sorted row that is waiting again is
    // counted as waiting only, so no money is counted twice.
    @Test
    void theSortedMoneyIsTheUsersOwnLiveRowsWithoutDuplicates() throws Exception {
        seed(user.getId(), accountId, "vpa:stillwaiting", 10);
        quickSorted(seed(user.getId(), accountId, "vpa:samplea", 100), t -> { });
        quickSorted(seed(user.getId(), accountId, "vpa:samplec", 30), t -> t.setTxnType(Transaction.Type.INCOME));
        quickSorted(seed(user.getId(), accountId, "vpa:sampled", 400),
                t -> t.setReconciliationStatus(Transaction.ReconciliationStatus.DUPLICATE));
        quickSorted(seed(user.getId(), accountId, "vpa:samplef", 600), t -> t.setNeedsCategoryReview(true));
        UUID goneAccount = newAccount(user.getId());
        quickSorted(seed(user.getId(), goneAccount, "vpa:samplee", 800), t -> { });
        accountRepository.deleteById(goneAccount);
        User other = newUser();
        quickSorted(seed(other.getId(), newAccount(other.getId()), "vpa:theirs", 900), t -> { });

        JsonNode batch = batch(0);
        assertThat(batch.get("sortedTotal").decimalValue()).isEqualByComparingTo("130");
        assertThat(batch.get("waitingTotal").decimalValue()).isEqualByComparingTo("610");
    }

    @Test
    void aSkippedQuestionStaysAwayOnEveryLaterFetchAndItsMoneyStillWaits() throws Exception {
        seed(user.getId(), accountId, "vpa:samplea", 100);
        seed(user.getId(), accountId, "vpa:sampleb", 50);
        double skippedBefore = count("finora.quick_sort.skipped");

        java.time.Instant before = java.time.Instant.now();
        JsonNode skipped = data(skip("vpa:samplea|EXPENSE", user));
        // A refresh is a new fetch with nothing from the screen before it.
        JsonNode first = current();
        JsonNode second = current();

        java.time.Instant askAgainAt = java.time.Instant.parse(skipped.get("askAgainAt").asText());
        assertThat(java.time.Duration.between(before, askAgainAt).toDays()).isEqualTo(30);
        for (JsonNode b : List.of(first, second)) {
            assertThat(questionIds(b)).containsExactly("vpa:sampleb|EXPENSE");
            assertThat(b.get("skipped").asInt()).isEqualTo(1);
            assertThat(b.get("waitingTotal").decimalValue()).isEqualByComparingTo("150");
        }
        assertThat(count("finora.quick_sort.skipped") - skippedBefore).isEqualTo(1);

        // A double tap, or the same question skipped on another device: same snooze, counted once.
        JsonNode again = data(skip("vpa:samplea|EXPENSE", user));
        assertThat(java.time.Instant.parse(again.get("askAgainAt").asText())).isEqualTo(askAgainAt);
        assertThat(count("finora.quick_sort.skipped") - skippedBefore).isEqualTo(1);
        assertThat(skipCount("vpa:samplea|EXPENSE")).isEqualTo(1);
    }

    @Test
    void aSkipWhoseSnoozeRanOutIsAskedAgainAndASecondAndThirdSkipLastLonger() throws Exception {
        seed(user.getId(), accountId, "vpa:samplea", 100);
        data(skip("vpa:samplea|EXPENSE", user));

        endSnooze("vpa:samplea|EXPENSE");
        assertThat(questionIds(current())).containsExactly("vpa:samplea|EXPENSE");
        assertThat(current().get("skipped").asInt()).isZero();

        java.time.Instant before = java.time.Instant.now();
        JsonNode second = data(skip("vpa:samplea|EXPENSE", user));
        assertThat(java.time.Duration.between(before, java.time.Instant.parse(second.get("askAgainAt").asText())).toDays())
                .isEqualTo(90);
        assertThat(skipCount("vpa:samplea|EXPENSE")).isEqualTo(2);

        endSnooze("vpa:samplea|EXPENSE");
        JsonNode third = data(skip("vpa:samplea|EXPENSE", user));
        assertThat(third.get("askAgainAt").isNull()).isTrue();
        assertThat(skipCount("vpa:samplea|EXPENSE")).isEqualTo(3);
        assertThat(questionIds(current())).isEmpty();
        assertThat(current().get("skipped").asInt()).isEqualTo(1);
    }

    @Test
    void askSkippedAgainBringsBackEverySkippedQuestion() throws Exception {
        seed(user.getId(), accountId, "vpa:samplea", 100);
        seed(user.getId(), accountId, "vpa:sampleb", 50);
        data(skip("vpa:samplea|EXPENSE", user));
        data(skip("vpa:sampleb|EXPENSE", user));
        assertThat(questionIds(current())).isEmpty();

        JsonNode cleared = data(post("/api/v1/transactions/quick-sort/ask-skipped-again", "", user));

        assertThat(cleared.get("cleared").asInt()).isEqualTo(2);
        JsonNode b = current();
        assertThat(questionIds(b)).containsExactly("vpa:samplea|EXPENSE", "vpa:sampleb|EXPENSE");
        assertThat(b.get("skipped").asInt()).isZero();
    }

    @Test
    void oneCustomersSkipNeverHidesAnotherCustomersQuestion() throws Exception {
        seed(user.getId(), accountId, "vpa:samplea", 100);
        User other = newUser();
        newAccount(other.getId());
        data(skip("vpa:samplea|EXPENSE", other));

        assertThat(questionIds(current())).containsExactly("vpa:samplea|EXPENSE");
        assertThat(skipCount("vpa:samplea|EXPENSE")).isZero();

        // And "Ask the skipped ones again" clears only the caller's own.
        data(skip("vpa:samplea|EXPENSE", user));
        data(post("/api/v1/transactions/quick-sort/ask-skipped-again", "", other));
        assertThat(questionIds(current())).isEmpty();
    }

    @Test
    void aSkipNamesAQuestionWithinLimits() {
        assertThat(skip("  ", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(skip("k".repeat(293) + "|EXPENSE", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(post("/api/v1/transactions/quick-sort/skip", "{}", user).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        // Not a question's id: no direction, another direction, a row that is not a payment id.
        assertThat(skip("vpa:samplea", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(skip("vpa:samplea|TRANSFER", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(skip("|EXPENSE", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(skip("row:not-a-payment", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(skipCount("vpa:samplea")).isZero();

        assertThat(skip("k".repeat(292) + "|EXPENSE", user).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(skip("vpa:samplea|INCOME", user).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(skip("row:" + UUID.randomUUID(), user).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(skip(" vpa:samplea|EXPENSE ", user).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(skipCount("vpa:samplea|EXPENSE")).isEqualTo(1);
    }

    @Test
    void anOlderAppBuildStillGetsSkippedQuestionsAndNoSkippedCount() throws Exception {
        // A build from before saved skips always sends skip, and can neither show nor clear a saved
        // skip: it gets the batch as before, so it never says "all sorted" while money waits.
        seed(user.getId(), accountId, "vpa:samplea", 500);
        assertThat(skip("vpa:samplea|EXPENSE", user).getStatusCode()).isEqualTo(HttpStatus.OK);

        JsonNode old = batch(0);
        assertThat(questionIds(old)).containsExactly("vpa:samplea|EXPENSE");
        assertThat(old.get("skipped").asInt()).isZero();
        assertThat(questionIds(current())).isEmpty();
        assertThat(current().get("skipped").asInt()).isEqualTo(1);
    }



    @Test
    void aPayeeSkippedInTellUsWhoStaysAwayAfterARefreshAndInOtherMonths() throws Exception {
        unknown("vpa:samplea", 300, LocalDate.of(2026, 9, 20));
        unknown("vpa:samplea", 100, LocalDate.of(2026, 8, 20));
        unknown("vpa:sampleb", 200, LocalDate.of(2026, 9, 19));
        double skippedBefore = count("finora.quick_sort.who_skipped");
        JsonNode before = who("2026-09");
        assertThat(whoIds(before)).containsExactly("who:vpa:samplea", "who:vpa:sampleb");

        java.time.Instant at = java.time.Instant.now();
        JsonNode skipped = data(whoSkip("who:vpa:samplea", user));
        // A refresh, or the screen opened again: a new fetch with nothing from the screen before it.
        for (JsonNode b : List.of(who("2026-09"), who("2026-09"))) {
            assertThat(whoIds(b)).containsExactly("who:vpa:sampleb");
            assertThat(b.get("total").asInt()).isEqualTo(1);
            assertThat(b.get("skipped").asInt()).isEqualTo(1);
        }
        // A skip names the payee, so another month's list leaves it out too.
        JsonNode august = who("2026-08");
        assertThat(whoIds(august)).isEmpty();
        assertThat(august.get("skipped").asInt()).isEqualTo(1);
        assertThat(java.time.Duration.between(at, java.time.Instant.parse(skipped.get("askAgainAt").asText())).toDays())
                .isEqualTo(30);
        // A double tap, or another device: the same snooze, counted once.
        data(whoSkip("who:vpa:samplea", user));
        assertThat(skipCount("who:vpa:samplea")).isEqualTo(1);
        assertThat(count("finora.quick_sort.who_skipped") - skippedBefore).isEqualTo(1);
        // Nothing is said about who the payee is.
        assertThat(transactionRepository.findAll().stream()
                .filter(t -> user.getId().equals(t.getUserId()) && "vpa:samplea".equals(t.getCounterpartyKey()))
                .map(Transaction::getCounterpartyType)).containsOnly(CounterpartyType.UNKNOWN);

        endSnooze("who:vpa:samplea");
        assertThat(whoIds(who("2026-09"))).containsExactly("who:vpa:samplea", "who:vpa:sampleb");
    }

    @Test
    void tellUsWhoAndQuickSortSkipsAreSeparateAndAskAgainClearsOnlyItsOwn() throws Exception {
        unknown("vpa:samplea", 300, LocalDate.of(2026, 9, 20));
        data(whoSkip("who:vpa:samplea", user));
        // Quick sort still asks its own question about the payee's payments.
        assertThat(questionIds(current())).containsExactly("vpa:samplea|EXPENSE");
        data(skip("vpa:samplea|EXPENSE", user));
        assertThat(questionIds(current())).isEmpty();

        JsonNode quickCleared = data(post("/api/v1/transactions/quick-sort/ask-skipped-again", "", user));
        assertThat(quickCleared.get("cleared").asInt()).isEqualTo(1);
        assertThat(questionIds(current())).containsExactly("vpa:samplea|EXPENSE");
        assertThat(whoIds(who("2026-09"))).isEmpty();

        data(skip("vpa:samplea|EXPENSE", user));
        JsonNode whoCleared = data(post("/api/v1/transactions/quick-sort/who/ask-skipped-again", "", user));
        assertThat(whoCleared.get("cleared").asInt()).isEqualTo(1);
        JsonNode back = who("2026-09");
        assertThat(whoIds(back)).containsExactly("who:vpa:samplea");
        assertThat(back.get("skipped").asInt()).isZero();
        assertThat(questionIds(current())).isEmpty();
    }

    @Test
    void anOlderAppBuildStillGetsSkippedPayeesInTellUsWho() throws Exception {
        // A build from before saved skips always sends skip=0, and can neither save, show nor clear one.
        unknown("vpa:samplea", 300, LocalDate.of(2026, 9, 20));
        unknown("vpa:sampleb", 200, LocalDate.of(2026, 9, 19));
        data(whoSkip("who:vpa:samplea", user));

        JsonNode old = data(restTemplate.exchange("/api/v1/transactions/quick-sort/who?month=2026-09&skip=0",
                HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class));
        assertThat(whoIds(old)).containsExactly("who:vpa:samplea", "who:vpa:sampleb");
        assertThat(old.get("total").asInt()).isEqualTo(2);
        assertThat(old.get("skipped").asInt()).isZero();
        JsonNode oldAfterOne = data(restTemplate.exchange("/api/v1/transactions/quick-sort/who?month=2026-09&skip=1",
                HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class));
        assertThat(whoIds(oldAfterOne)).containsExactly("who:vpa:sampleb");
        assertThat(whoIds(who("2026-09"))).containsExactly("who:vpa:sampleb");
    }

    @Test
    void oneCustomersTellUsWhoSkipNeverHidesAnotherCustomersPayee() throws Exception {
        unknown("vpa:samplea", 300, LocalDate.of(2026, 9, 20));
        User other = newUser();
        newAccount(other.getId());
        data(whoSkip("who:vpa:samplea", other));
        assertThat(whoIds(who("2026-09"))).containsExactly("who:vpa:samplea");

        data(whoSkip("who:vpa:samplea", user));
        data(post("/api/v1/transactions/quick-sort/who/ask-skipped-again", "", other));
        assertThat(whoIds(who("2026-09"))).isEmpty();
    }

    @Test
    void aTellUsWhoSkipNamesAPayeeWithinLimits() {
        assertThat(whoSkip("  ", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(whoSkip("who:", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(whoSkip(" who:vpa:samplea", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(whoSkip("who: vpa:a", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(whoSkip("vpa:samplea", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        // A Quick sort question's id is not a "Tell us who" one, nor the other way round.
        assertThat(whoSkip("vpa:samplea|EXPENSE", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(skip("who:vpa:samplea", user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(whoSkip("who:" + "k".repeat(297), user).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(post("/api/v1/transactions/quick-sort/who/skip", "{}", user).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM quick_sort_skips WHERE user_id = ?", Integer.class,
                user.getId())).isZero();

        assertThat(whoSkip("who:" + "k".repeat(296), user).getStatusCode()).isEqualTo(HttpStatus.OK);
        // A name key holds spaces.
        assertThat(whoSkip("who:name:sample shop", user).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(skipCount("who:name:sample shop")).isEqualTo(1);
    }

    @Test
    void aPayeeWhoseLongNameWasCutAtASpaceStaysSkipped() throws Exception {
        // keyOf cuts a name key to 120 characters, which can leave a space at its end.
        String name = "sample ".repeat(16) + "ab shops";
        String key = com.finora.util.CounterpartyIdentity.keyOf("POS/" + name);
        assertThat(key).hasSize(120).endsWith(" ");
        unknown(key, 300, LocalDate.of(2026, 9, 20));

        data(whoSkip(whoIds(who("2026-09")).get(0), user));

        assertThat(whoIds(who("2026-09"))).isEmpty();
        assertThat(who("2026-09").get("skipped").asInt()).isEqualTo(1);
    }

    private ResponseEntity<String> whoSkip(String questionId, User who) {
        return post("/api/v1/transactions/quick-sort/who/skip", "{\"questionId\":\"" + questionId + "\"}", who);
    }

    /** "Tell us who" for {@code month} as a current app build asks for it: no skip parameter. */
    private JsonNode who(String month) throws Exception {
        return data(restTemplate.exchange("/api/v1/transactions/quick-sort/who?month=" + month, HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class));
    }

    private static List<String> whoIds(JsonNode batch) {
        List<String> ids = new java.util.ArrayList<>();
        batch.get("questions").forEach(q -> ids.add(q.get("id").asText()));
        return ids;
    }

    /** A payment of the user's to a payee nothing says who they are, on {@code date}. */
    private UUID unknown(String key, double amount, LocalDate date) {
        UUID id = seed(user.getId(), accountId, key, amount);
        Transaction t = reload(id);
        t.setCounterpartyType(CounterpartyType.UNKNOWN);
        t.setTxnDate(date);
        transactionRepository.save(t);
        return id;
    }

    private ResponseEntity<String> skip(String questionId, User who) {
        return post("/api/v1/transactions/quick-sort/skip",
                "{\"questionId\":\"" + questionId + "\",\"source\":\"QUICK_SORT\"}", who);
    }

    /** The user's skip count for {@code key}; 0 when never skipped. */
    private int skipCount(String key) {
        List<Integer> counts = jdbc.queryForList("SELECT skip_count FROM quick_sort_skips WHERE user_id = ? AND question_key = ?",
                Integer.class, user.getId(), key);
        return counts.isEmpty() ? 0 : counts.get(0);
    }

    /** As if the snooze ran out: a second ago. */
    private void endSnooze(String key) {
        assertThat(jdbc.update("UPDATE quick_sort_skips SET snoozed_until = now() - interval '1 second' "
                + "WHERE user_id = ? AND question_key = ?", user.getId(), key)).isEqualTo(1);
    }

    // --- helpers ---

    /** The batch as a current app build asks for it: no skip parameter. */
    private JsonNode current() throws Exception {
        return data(restTemplate.exchange("/api/v1/transactions/quick-sort", HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class));
    }

    /** The batch as an app build from before saved skips asks for it: always with skip. */
    private JsonNode batch(int skip) throws Exception {
        return data(restTemplate.exchange("/api/v1/transactions/quick-sort?skip=" + skip, HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class));
    }

    private List<String> questionIds(JsonNode batch) {
        List<String> ids = new ArrayList<>();
        batch.get("questions").forEach(q -> ids.add(q.get("id").asText()));
        return ids;
    }

    private ResponseEntity<String> post(String path, String body, User who) {
        return send(HttpMethod.POST, path, body, who);
    }

    private ResponseEntity<String> send(HttpMethod method, String path, String body, User who) {
        return restTemplate.exchange(path, method, new HttpEntity<>(body, bearerFor(who)), String.class);
    }

    private JsonNode data(ResponseEntity<String> response) throws Exception {
        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data");
    }

    private double count(String name) {
        Counter c = meterRegistry.find(name).counter();
        return c == null ? 0 : c.count();
    }

    private HttpHeaders bearerFor(User who) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, who));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }

    // Money a person sent, not counted as income until the user says what it was, is asked about by
    // the import Done step and Money Review ("what was it?"). Quick sort asking for its category as
    // well asked twice, and its category answers mostly left the money still not counted.
    @Test
    void theBatchLeavesOutMoneyInThatIsNotCountedAsIncomeYet() throws Exception {
        seed(user.getId(), accountId, "vpa:samplea", 100);
        moneyIn(user.getId(), "vpa:friend", 6000, CounterpartyType.PERSON);

        JsonNode batch = batch(0);

        assertThat(questionIds(batch)).containsExactly("vpa:samplea|EXPENSE");
        assertThat(batch.get("waitingTotal").decimalValue()).isEqualByComparingTo("100");
    }

    @Test
    void theBatchLeavesOutMoneyInTheUserAlreadySaidWhatItWas() throws Exception {
        seed(user.getId(), accountId, "vpa:samplea", 100);
        UUID credit = moneyIn(user.getId(), "vpa:friend", 6000, CounterpartyType.PERSON);
        JsonNode kinds = data(send(HttpMethod.GET, "/api/v1/inflow-kinds", null, user));
        String incomeKind = null;
        for (JsonNode k : kinds) if ("INCOME".equals(k.path("builtIn").asText())) incomeKind = k.get("id").asText();
        assertThat(send(HttpMethod.PUT, "/api/v1/transactions/" + credit + "/inflow-kind",
                "{\"kindId\":\"" + incomeKind + "\",\"scope\":\"ROW\"}", user).getStatusCode().is2xxSuccessful()).isTrue();

        assertThat(questionIds(batch(0))).containsExactly("vpa:samplea|EXPENSE");
    }

    // The sender is remembered, so this later payment is already counted: nothing else asks about
    // it, and leaving it out here too left its "Needs Review" badge on for good.
    @Test
    void theBatchAsksOnceAboutALaterPaymentFromASenderAlreadyAnsweredFor() throws Exception {
        UUID first = moneyIn(user.getId(), "vpa:friend", 6000, CounterpartyType.PERSON);
        JsonNode kinds = data(send(HttpMethod.GET, "/api/v1/inflow-kinds", null, user));
        String family = null;
        for (JsonNode k : kinds) if ("FAMILY_SUPPORT".equals(k.path("builtIn").asText())) family = k.get("id").asText();
        assertThat(send(HttpMethod.PUT, "/api/v1/transactions/" + first + "/inflow-kind",
                "{\"kindId\":\"" + family + "\",\"scope\":\"SENDER\"}", user).getStatusCode().is2xxSuccessful()).isTrue();
        assertThat(questionIds(batch(0))).isEmpty();

        moneyIn(user.getId(), "vpa:friend", 4000, CounterpartyType.PERSON);

        assertThat(questionIds(batch(0))).containsExactly("vpa:friend|INCOME");
    }

    @Test
    void theBatchStillAsksAboutMoneyInThatAlreadyCountsAsIncome() throws Exception {
        moneyIn(user.getId(), "vpa:sampleemployer", 50000, CounterpartyType.BUSINESS);

        assertThat(questionIds(batch(0))).containsExactly("vpa:sampleemployer|INCOME");
    }

    /** People Part 8, over HTTP: the name the user gave, until they go back to the bank's; theirs alone. */
    @Test
    void aRenamedPersonIsAskedAboutByTheNameTheUserGave() throws Exception {
        seed(user.getId(), accountId, "vpa:samplea", 100);
        String bankName = questionFor(batch(0), "vpa:samplea|EXPENSE").get("payee").asText();

        rename(user, "\"Bablu\"");
        assertThat(questionFor(batch(0), "vpa:samplea|EXPENSE").get("payee").asText()).isEqualTo("Bablu");

        User other = newUser();
        seed(other.getId(), newAccount(other.getId()), "vpa:samplea", 100);
        JsonNode theirs = data(restTemplate.exchange("/api/v1/transactions/quick-sort?skip=0", HttpMethod.GET,
                new HttpEntity<>(bearerFor(other)), String.class));
        assertThat(questionFor(theirs, "vpa:samplea|EXPENSE").get("payee").asText()).isEqualTo(bankName);

        rename(user, "null");
        assertThat(questionFor(batch(0), "vpa:samplea|EXPENSE").get("payee").asText()).isEqualTo(bankName);
    }

    // ---- "Who is X to you?" in Quick sort (people relationships spec, section 6) ----

    private static final String COOK_KEY = "vpa:samplecook@okaxis";

    @Test
    void aPersonQuestionCanTagUntilThePersonIsTagged() throws Exception {
        personPaid(COOK_KEY, 300, true);
        seed(user.getId(), accountId, "vpa:sampleshop", 200);

        assertThat(questionFor(batch(0), COOK_KEY + "|EXPENSE").get("canTag").asBoolean()).isTrue();
        assertThat(questionFor(batch(0), "vpa:sampleshop|EXPENSE").get("canTag").asBoolean()).isFalse();

        tag(personPaid(COOK_KEY, 50, true), "FRIEND");
        assertThat(questionFor(batch(0), COOK_KEY + "|EXPENSE").get("canTag").asBoolean()).isFalse();
    }

    @Test
    void tag_serviceTagFilesPastAndWaitingRowsAndAnswersTheQuestion() throws Exception {
        UUID past = personPaid(COOK_KEY, 1000, false);
        UUID waitingA = personPaid(COOK_KEY, 300, true);
        UUID waitingB = personPaid(COOK_KEY, 200, true);

        JsonNode result = tag(waitingA, "COOK");

        assertThat(result.get("answered").asBoolean()).isTrue();
        assertThat(result.get("categoryName").asText()).isEqualTo("Household help");
        assertThat(result.get("filed").asInt()).isEqualTo(3);
        assertThat(result.get("amount").decimalValue()).isEqualByComparingTo("1500");
        assertThat(result.get("undoId").asText()).isNotBlank();
        assertThat(result.get("personKey").asText()).isEqualTo(COOK_KEY);
        UUID household = categoryRepository.findByUserId(user.getId()).stream()
                .filter(c -> c.getName().equals("Household help")).findFirst().orElseThrow().getId();
        for (UUID id : List.of(past, waitingA, waitingB)) {
            Transaction t = reload(id);
            assertThat(t.getCategoryId()).isEqualTo(household);
            assertThat(t.isNeedsCategoryReview()).isFalse();
        }
        assertThat(reload(waitingA).getQuickSortedAt()).isNotNull();
        assertThat(reload(waitingB).getQuickSortedAt()).isNotNull();
        assertThat(reload(past).getQuickSortedAt()).isNull();
        assertThat(questionIds(batch(0))).doesNotContain(COOK_KEY + "|EXPENSE");
    }

    @Test
    void tag_aWaitingRowAlreadyInTheTagsCategoryIsFiledToo() throws Exception {
        UUID household = category(user.getId(), "Household help");
        UUID guessed = personPaid(COOK_KEY, 300, true);
        Transaction t = reload(guessed);
        t.setCategoryId(household);
        transactionRepository.save(t);

        JsonNode result = tag(guessed, "COOK");

        assertThat(result.get("filed").asInt()).isEqualTo(1);
        assertThat(reload(guessed).isNeedsCategoryReview()).isFalse();
        assertThat(reload(guessed).getQuickSortedAt()).isNotNull();
        assertThat(questionIds(batch(0))).doesNotContain(COOK_KEY + "|EXPENSE");
    }

    @Test
    void tag_keepsARowTheCustomerSetByHand() throws Exception {
        UUID handSet = personPaid(COOK_KEY, 700, false);
        Transaction h = reload(handSet);
        h.setCategoryManuallySet(true);
        h.setCategoryId(otherId);
        transactionRepository.save(h);
        UUID waiting = personPaid(COOK_KEY, 300, true);

        JsonNode result = tag(waiting, "COOK");

        assertThat(result.get("filed").asInt()).isEqualTo(1);
        assertThat(result.get("amount").decimalValue()).isEqualByComparingTo("300");
        assertThat(reload(handSet).getCategoryId()).isEqualTo(otherId);
    }

    @Test
    void tag_thenRelationshipUndoPutsTheRowsBackAndClearsTheTag() throws Exception {
        UUID past = personPaid(COOK_KEY, 1000, false);
        UUID waiting = personPaid(COOK_KEY, 300, true);
        UUID before = reload(past).getCategoryId();

        JsonNode result = tag(waiting, "COOK");
        ResponseEntity<String> undo = send(HttpMethod.POST, "/api/v1/people/person/relationship-undo",
                "{\"personKey\":\"" + COOK_KEY + "\",\"undoId\":\"" + result.get("undoId").asText()
                        + "\",\"relationship\":\"COOK\",\"previousRelationship\":null}", user);

        assertThat(undo.getStatusCode()).as(undo.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(reload(past).getCategoryId()).isEqualTo(before);
        assertThat(reload(waiting).getCategoryId()).isEqualTo(before);
        assertThat(questionFor(batch(0), COOK_KEY + "|EXPENSE").get("canTag").asBoolean()).isTrue();
    }

    @Test
    void tag_familyFilesNothingAndLeavesTheQuestion() throws Exception {
        UUID waiting = personPaid(COOK_KEY, 300, true);

        JsonNode result = tag(waiting, "RELATIVE");

        assertThat(result.get("answered").asBoolean()).isFalse();
        assertThat(result.get("filed").asInt()).isZero();
        assertThat(result.get("categoryName").isNull()).isTrue();
        assertThat(reload(waiting).isNeedsCategoryReview()).isTrue();
        JsonNode q = questionFor(batch(0), COOK_KEY + "|EXPENSE");
        assertThat(q.get("canTag").asBoolean()).isFalse();
        JsonNode person = data(send(HttpMethod.GET, "/api/v1/people/person?key=" + COOK_KEY, null, user));
        assertThat(person.get("relationship").asText()).isEqualTo("RELATIVE");
    }

    @Test
    void tag_moneyInIsRefusedAndSavesNothing() throws Exception {
        UUID in = moneyIn(user.getId(), COOK_KEY, 300, CounterpartyType.PERSON);

        ResponseEntity<String> r = send(HttpMethod.POST, "/api/v1/transactions/quick-sort/tag",
                "{\"anchorTransactionId\":\"" + in + "\",\"relationship\":\"COOK\"}", user);

        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(reload(in).isNeedsCategoryReview()).isTrue();
    }

    @Test
    void tag_aWeakKeyIsRefusedAndSavesNothing() throws Exception {
        UUID weak = personPaid("cut:samplepay.12", 300, true);

        ResponseEntity<String> r = send(HttpMethod.POST, "/api/v1/transactions/quick-sort/tag",
                "{\"anchorTransactionId\":\"" + weak + "\",\"relationship\":\"COOK\"}", user);

        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
        assertThat(reload(weak).isNeedsCategoryReview()).isTrue();
    }

    @Test
    void tag_anotherUsersRowIsRefused() throws Exception {
        User other = newUser();
        UUID theirs = seed(other.getId(), newAccount(other.getId()), COOK_KEY, 300);

        ResponseEntity<String> r = send(HttpMethod.POST, "/api/v1/transactions/quick-sort/tag",
                "{\"anchorTransactionId\":\"" + theirs + "\",\"relationship\":\"COOK\"}", user);

        assertThat(r.getStatusCode().is2xxSuccessful()).isFalse();
        assertThat(reload(theirs).isNeedsCategoryReview()).isTrue();
    }

    @Test
    void tag_withWhoSavesTheWhoAnswerFirst() throws Exception {
        UUID unknown = personPaid(COOK_KEY, 300, true);
        Transaction t = reload(unknown);
        t.setCounterpartyType(CounterpartyType.UNKNOWN);
        t.setDecisionSource(Transaction.DecisionSource.KEYWORD_MATCH);
        transactionRepository.save(t);

        JsonNode result = data(post("/api/v1/transactions/quick-sort/tag",
                "{\"anchorTransactionId\":\"" + unknown + "\",\"relationship\":\"COOK\",\"who\":\"PERSON\"}", user));

        assertThat(result.get("answered").asBoolean()).isTrue();
        assertThat(reload(unknown).getCounterpartyType()).isEqualTo(CounterpartyType.PERSON);
        assertThat(reload(unknown).isNeedsCategoryReview()).isFalse();
    }

    @Test
    void tag_overAnExistingTag_saysWhichSoUndoPutsItBack() throws Exception {
        personPaid(COOK_KEY, 1000, false);
        // Tagged on the person page since this batch was loaded: the line was still showing.
        ResponseEntity<String> maid = send(HttpMethod.PUT, "/api/v1/people/person/settings",
                "{\"personKey\":\"" + COOK_KEY + "\",\"relationship\":\"MAID\"}", user);
        assertThat(maid.getStatusCode()).as(maid.getBody()).isEqualTo(HttpStatus.OK);
        UUID waiting = personPaid(COOK_KEY, 300, true);

        JsonNode result = tag(waiting, "LANDLORD");
        assertThat(result.get("previousRelationship").asText()).isEqualTo("MAID");

        ResponseEntity<String> undo = send(HttpMethod.POST, "/api/v1/people/person/relationship-undo",
                "{\"personKey\":\"" + COOK_KEY + "\",\"undoId\":\"" + result.get("undoId").asText()
                        + "\",\"relationship\":\"LANDLORD\",\"previousRelationship\":\"MAID\"}", user);
        assertThat(undo.getStatusCode()).as(undo.getBody()).isEqualTo(HttpStatus.OK);
        JsonNode person = data(send(HttpMethod.GET, "/api/v1/people/person?key=" + COOK_KEY, null, user));
        assertThat(person.get("relationship").asText()).isEqualTo("MAID");
    }

    @Test
    void tag_onAnUntaggedPerson_previousRelationshipIsNull() throws Exception {
        JsonNode result = tag(personPaid(COOK_KEY, 300, true), "COOK");
        assertThat(result.get("previousRelationship").isNull()).isTrue();
    }

    @Test
    void tag_withAWhoOtherThanPerson_isRefusedAndSavesNothing() throws Exception {
        UUID unknown = personPaid(COOK_KEY, 300, true);
        Transaction t = reload(unknown);
        t.setCounterpartyType(CounterpartyType.UNKNOWN);
        transactionRepository.save(t);

        ResponseEntity<String> r = send(HttpMethod.POST, "/api/v1/transactions/quick-sort/tag",
                "{\"anchorTransactionId\":\"" + unknown + "\",\"relationship\":\"COOK\",\"who\":\"BUSINESS\"}", user);

        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(reload(unknown).getCounterpartyType()).isEqualTo(CounterpartyType.UNKNOWN);
        assertThat(reload(unknown).isNeedsCategoryReview()).isTrue();
    }

    @Test
    void tag_aShopPayment_isRefusedAndSavesNothing() throws Exception {
        UUID shop = personPaid("vpa:sampleshop@okicici", 300, true);
        Transaction t = reload(shop);
        t.setCounterpartyType(CounterpartyType.BUSINESS);
        transactionRepository.save(t);

        ResponseEntity<String> r = send(HttpMethod.POST, "/api/v1/transactions/quick-sort/tag",
                "{\"anchorTransactionId\":\"" + shop + "\",\"relationship\":\"COOK\"}", user);

        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(reload(shop).isNeedsCategoryReview()).isTrue();
    }

    private JsonNode tag(UUID anchor, String relationship) throws Exception {
        return data(post("/api/v1/transactions/quick-sort/tag",
                "{\"anchorTransactionId\":\"" + anchor + "\",\"relationship\":\"" + relationship + "\"}", user));
    }

    /** Money paid to a person, as the structural P2P step files it: Personal Transfer, waiting or not. */
    private UUID personPaid(String key, double amount, boolean waiting) {
        Transaction t = new Transaction();
        t.setUserId(user.getId());
        t.setAccountId(accountId);
        t.setCategoryId(categoryRepository.findByUserId(user.getId()).stream()
                .filter(c -> c.getName().equals("Personal Transfer")).findFirst().orElseThrow().getId());
        t.setTxnDate(nextDate);
        nextDate = nextDate.minusDays(1);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setDescription("UPI/DR/900011112203/SAMPLE COOK/" + key + "/Payment"); // synthetic-ok
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setDecisionSource(Transaction.DecisionSource.STRUCTURAL_P2P);
        t.setSource(Transaction.Source.CSV_IMPORT);
        t.setNeedsCategoryReview(waiting);
        return transactionRepository.save(t).getId();
    }

    private void rename(User who, String jsonName) {
        ResponseEntity<String> r = send(HttpMethod.PUT, "/api/v1/people/person/name",
                "{\"personKey\":\"vpa:samplea\",\"displayName\":" + jsonName + "}", who);
        assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
    }

    private UUID moneyIn(UUID owner, String key, double amount, CounterpartyType type) {
        Transaction t = new Transaction();
        t.setUserId(owner);
        t.setAccountId(accountId);
        t.setCategoryId(otherId);
        t.setTxnDate(nextDate);
        nextDate = nextDate.minusDays(1);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnType(Transaction.Type.INCOME);
        t.setDescription(type == CounterpartyType.PERSON
                ? "UPI/900011112201/CR/SAMPLE FRIEND/HDF/Payment" // synthetic-ok
                : "NEFT CR SAMPLE EMPLOYER PVT LTD 900011112202"); // synthetic-ok
        t.setCounterpartyKey(key);
        t.setCounterpartyType(type);
        // Imported, as these credits are: the default MANUAL is a hand-entered row, which the flow
        // reading counts as income on the user's word.
        t.setSource(Transaction.Source.CSV_IMPORT);
        t.setNeedsCategoryReview(true);
        return transactionRepository.save(t).getId();
    }

    private User newUser() {
        User u = new User();
        u.setEmail("quick-sort-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant-for-this-test");
        u.setFullName("Quick Sort Test User");
        u.setAccountScope(User.SCOPE_USER);
        u.setPhoneVerified(true);
        return userRepository.save(u);
    }

    private UUID newAccount(UUID owner) {
        Account account = new Account();
        account.setUserId(owner);
        account.setName("Test Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.valueOf(10000));
        return accountRepository.save(account).getId();
    }

    private UUID category(UUID owner, String name) {
        Category c = new Category();
        c.setUserId(owner);
        c.setName(name);
        return categoryRepository.save(c).getId();
    }

    private UUID seed(UUID owner, UUID account, String key, double amount) {
        Transaction t = new Transaction();
        t.setUserId(owner);
        t.setAccountId(account);
        t.setCategoryId(owner.equals(user.getId()) ? otherId : null);
        t.setTxnDate(nextDate);
        nextDate = nextDate.minusDays(1);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setDescription("UPI/SAMPLE PAYEE/" + key + "/900011112200"); // synthetic-ok
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.BUSINESS);
        t.setDecisionSource(Transaction.DecisionSource.MERCHANT_DEFAULT);
        t.setNeedsCategoryReview(true);
        return transactionRepository.save(t).getId();
    }

    private Transaction reload(UUID id) {
        return transactionRepository.findById(id).orElseThrow();
    }

    /** A row as a Quick sort answer leaves it: chosen, no longer waiting, stamped; then {@code change}. */
    private void quickSorted(UUID id, java.util.function.Consumer<Transaction> change) {
        Transaction t = reload(id);
        t.setNeedsCategoryReview(false);
        t.setCategoryManuallySet(true);
        t.setQuickSortedAt(java.time.Instant.now());
        change.accept(t);
        transactionRepository.save(t);
    }
}
