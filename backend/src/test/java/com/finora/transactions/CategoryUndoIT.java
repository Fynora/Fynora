package com.finora.transactions;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.CategoryRule;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.CategoryRuleRepository;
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
import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** "Undo" after "Only this one", over real HTTP and a real database. */
class CategoryUndoIT extends AbstractIntegrationTest {

    private static final String PAYEE = "vpa:category-undo-it-shop";

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private CategoryRuleRepository ruleRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private CategoryUndoRetentionSweep sweep;
    @Autowired private TransactionService transactions;
    @Autowired private com.finora.service.AccountPurgeLooseTables looseTables;
    private final ObjectMapper mapper = new ObjectMapper();

    private User user;
    private UUID accountId;
    private UUID groceries;
    private CategoryRule rule;

    @BeforeEach
    void setUp() {
        user = newUser();
        accountId = newAccount(user);
        groceries = category("Groceries");
        rule = rule();
    }

    @Test
    void undoPutsBackExactlyWhatWasThere() throws Exception {
        UUID id = filedByTheRule();
        Transaction.CategoryChoice before = choice(id);

        assertThat(change(id, "Travel", "ONLY_THIS").getStatusCode().value()).isEqualTo(200);
        assertThat(choice(id)).isNotEqualTo(before);

        ResponseEntity<String> undone = undo(id, user);
        assertThat(undone.getStatusCode().value()).isEqualTo(200);
        assertThat(choice(id)).isEqualTo(before);
        JsonNode row = mapper.readTree(undone.getBody()).get("data");
        assertThat(row.get("categoryName").asText()).isEqualTo("Groceries");
        assertThat(row.get("needsCategoryReview").asBoolean()).isTrue();
        assertThat(row.get("categoryManuallySet").asBoolean()).isFalse();
    }

    @Test
    void aFullEditOfOnlyThisOneCanBeUndoneToo() throws Exception {
        UUID id = filedByTheRule();
        Transaction.CategoryChoice before = choice(id);

        assertThat(send(HttpMethod.PUT, "/" + id, "{\"categoryName\":\"Travel\",\"applyTo\":\"ONLY_THIS\"}", user)
                .getStatusCode().value()).isEqualTo(200);
        assertThat(undo(id, user).getStatusCode().value()).isEqualTo(200);
        assertThat(choice(id)).isEqualTo(before);
    }

    @Test
    void confirmingTheSameCategoryCanBeUndoneToo() throws Exception {
        UUID id = filedByTheRule();
        change(id, "Groceries", "ONLY_THIS");
        assertThat(reload(id).isNeedsCategoryReview()).isFalse();

        assertThat(undo(id, user).getStatusCode().value()).isEqualTo(200);
        assertThat(reload(id).isNeedsCategoryReview()).isTrue();
    }

    /** A retried or doubled request changes nothing the second time, so it must not become the "before". */
    @Test
    void theSameRequestSentTwiceStillUndoesTheRealChange() throws Exception {
        UUID id = filedByTheRule();
        Transaction.CategoryChoice before = choice(id);
        change(id, "Travel", "ONLY_THIS");
        change(id, "Travel", "ONLY_THIS");

        assertThat(undo(id, user).getStatusCode().value()).isEqualTo(200);
        assertThat(choice(id)).isEqualTo(before);
    }

    @Test
    void aSecondChangeUndoesToTheFirstOne() throws Exception {
        UUID id = filedByTheRule();
        change(id, "Travel", "ONLY_THIS");
        Transaction.CategoryChoice travel = choice(id);
        change(id, "Shopping", "ONLY_THIS");

        assertThat(undo(id, user).getStatusCode().value()).isEqualTo(200);
        assertThat(choice(id)).isEqualTo(travel);
        assertUndoGone(id);
    }

    @Test
    void undoWorksWhenTheRuleWasDeletedSince() throws Exception {
        UUID id = filedByTheRule();
        change(id, "Travel", "ONLY_THIS");
        ruleRepository.deleteById(rule.getId());

        assertThat(undo(id, user).getStatusCode().value()).isEqualTo(200);
        assertThat(reload(id).getCategoryId()).isEqualTo(groceries);
        assertThat(reload(id).getDecisionRuleId()).isNull();
    }

    @Test
    void undoIsRefusedWhenTheOldCategoryWasDeleted() throws Exception {
        UUID id = filedByTheRule();
        change(id, "Travel", "ONLY_THIS");
        ruleRepository.deleteById(rule.getId());
        categoryRepository.deleteById(groceries);

        assertUndoGone(id);
    }

    @Test
    void undoIsRefusedAfterAnotherChange() throws Exception {
        UUID id = filedByTheRule();
        change(id, "Travel", "ONLY_THIS");
        change(id, "Shopping", null);

        assertUndoGone(id);
    }

    /** Chosen again in bulk, even as the same category: it is a newer choice, so Undo must leave it. */
    @Test
    void undoIsRefusedAfterABulkChoiceOfTheSameCategory() throws Exception {
        UUID id = filedByTheRule();
        change(id, "Travel", "ONLY_THIS");
        assertThat(send(HttpMethod.POST, "/bulk-category", "{\"ids\":[\"" + id + "\"],\"category\":\"Travel\"}", user)
                .getStatusCode().value()).isEqualTo(200);

        assertUndoGone(id);
    }

    /** The other ways of choosing for many payments at once: "all from this payee", Quick sort and a person's tag. */
    @Test
    void undoIsRefusedAfterAnyOtherChoiceOfTheSameCategory() throws Exception {
        UUID payee = filedByTheRule();
        change(payee, "Travel", "ONLY_THIS");
        jdbc.update("UPDATE transactions SET category_manually_set = false WHERE id = ?", payee);
        change(filedByTheRule(), "Travel", "SIMILAR");
        assertUndoGone(payee);

        UUID quick = filedByTheRule();
        change(quick, "Travel", "ONLY_THIS");
        transactions.fileWithChosenCategory(user.getId(), java.util.List.of(quick), "Travel");
        assertUndoGone(quick);

        UUID tagged = filedByTheRule();
        change(tagged, "Travel", "ONLY_THIS");
        Transaction t = reload(tagged);
        transactions.fileForPersonTag(user.getId(), java.util.List.of(t),
                categoryRepository.findById(t.getCategoryId()).orElseThrow());
        assertUndoGone(tagged);
    }

    @Test
    void undoIsRefusedAfterTenMinutes() throws Exception {
        UUID id = filedByTheRule();
        change(id, "Travel", "ONLY_THIS");
        age(id, "10 minutes");

        assertUndoGone(id);
    }

    @Test
    void undoIsRefusedASecondTime() throws Exception {
        UUID id = filedByTheRule();
        change(id, "Travel", "ONLY_THIS");
        assertThat(undo(id, user).getStatusCode().value()).isEqualTo(200);

        assertUndoGone(id);
    }

    @Test
    void choosingAllLeavesNothingToUndo() throws Exception {
        for (String scope : new String[]{"SIMILAR", null}) {
            UUID id = filedByTheRule();
            change(id, "Travel", "ONLY_THIS");
            change(id, "Travel", scope);
            assertUndoGone(id);
        }
    }

    @Test
    void anotherPersonsPaymentIsRefusedLikeAnyOther() throws Exception {
        UUID id = filedByTheRule();
        change(id, "Travel", "ONLY_THIS");
        Transaction.CategoryChoice now = choice(id);
        User stranger = newUser();

        int usual = send(HttpMethod.GET, "/" + id + "/similar", null, stranger).getStatusCode().value();
        assertThat(usual).isIn(403, 404);
        assertThat(undo(id, stranger).getStatusCode().value()).isEqualTo(usual);
        assertThat(choice(id)).isEqualTo(now);
        assertThat(undo(id, user).getStatusCode().value()).as("the owner's undo is still there").isEqualTo(200);
        assertThat(undo(UUID.randomUUID(), user).getStatusCode().value()).isEqualTo(404);
    }

    /** Account Aggregator rows arrive with no category; a broker's is left out of spending by its words. */
    @Test
    void undoToNoCategoryPutsAnInvestmentBackOutOfSpending() throws Exception {
        Transaction t = row();
        t.setDescription("UPI-GROWW INVEST TECH");
        t.setCategoryId(null);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.INVESTMENT_TRANSFER);
        UUID id = transactionRepository.save(t).getId();
        change(id, "Shopping", "ONLY_THIS");
        assertThat(reload(id).getReconciliationStatus()).isEqualTo(Transaction.ReconciliationStatus.OK);

        ResponseEntity<String> undone = undo(id, user);
        assertThat(undone.getStatusCode().value()).isEqualTo(200);
        assertThat(reload(id).getCategoryId()).isNull();
        assertThat(reload(id).getReconciliationStatus()).isEqualTo(Transaction.ReconciliationStatus.INVESTMENT_TRANSFER);
        assertThat(mapper.readTree(undone.getBody()).get("data").get("categoryName").asText()).isEqualTo("Uncategorized");
    }

    /** Quick sort files with the same call, but has no Undo here: one would leave it half answered. */
    @Test
    void aQuickSortAnswerLeavesNothingToUndo() throws Exception {
        Transaction t = row();
        t.setCounterpartyKey("masked:.payu@shopcobk");
        t.setCategoryId(groceries);
        t.setNeedsCategoryReview(true);
        UUID id = transactionRepository.save(t).getId();
        ResponseEntity<String> answered = send(HttpMethod.POST, "/quick-sort/answer",
                "{\"anchorTransactionId\":\"" + id + "\",\"category\":\"Travel\",\"kind\":\"SHOP\"}", user);
        assertThat(answered.getStatusCode().value()).as(answered.getBody()).isEqualTo(200);

        assertUndoGone(id);
    }

    @Test
    void theSweepRemovesOldRowsOnly() throws Exception {
        UUID old = filedByTheRule();
        UUID fresh = filedByTheRule();
        change(old, "Travel", "ONLY_THIS");
        change(fresh, "Travel", "ONLY_THIS");
        age(old, "11 minutes");
        age(fresh, "1 minute");

        sweep.sweep();

        assertThat(kept(old)).isZero();
        assertThat(kept(fresh)).isEqualTo(1);
    }

    @Test
    void deletingAnAccountForgetsWhatWasKept() throws Exception {
        UUID id = filedByTheRule();
        change(id, "Travel", "ONLY_THIS");

        looseTables.forgetUser(user.getId());

        assertThat(kept(id)).isZero();
    }

    private void assertUndoGone(UUID id) throws Exception {
        Transaction.CategoryChoice now = choice(id);
        ResponseEntity<String> refused = undo(id, user);
        assertThat(refused.getStatusCode().value()).as(refused.getBody()).isEqualTo(409);
        assertThat(mapper.readTree(refused.getBody()).get("errorCode").asText()).isEqualTo("TXN_036");
        assertThat(choice(id)).isEqualTo(now);
    }

    private ResponseEntity<String> change(UUID id, String category, String applyTo) {
        String scope = applyTo == null ? "" : ",\"applyTo\":\"" + applyTo + "\"";
        return send(HttpMethod.PATCH, "/" + id + "/category", "{\"category\":\"" + category + "\"" + scope + "}", user);
    }

    private ResponseEntity<String> undo(UUID id, User as) {
        return send(HttpMethod.POST, "/" + id + "/category/undo", null, as);
    }

    private ResponseEntity<String> send(HttpMethod method, String path, String body, User as) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, as));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return restTemplate.exchange("/api/v1/transactions" + path, method, new HttpEntity<>(body, headers), String.class);
    }

    private void age(UUID id, String by) {
        assertThat(jdbc.update("UPDATE transaction_category_undo SET created_at = now() - ?::interval WHERE txn_id = ?", by, id))
                .isEqualTo(1);
    }

    private int kept(UUID id) {
        return jdbc.queryForObject("SELECT count(*) FROM transaction_category_undo WHERE txn_id = ?", Integer.class, id);
    }

    private Transaction reload(UUID id) {
        return transactionRepository.findById(id).orElseThrow();
    }

    private Transaction.CategoryChoice choice(UUID id) {
        return Transaction.CategoryChoice.of(reload(id));
    }

    private UUID filedByTheRule() {
        Transaction t = row();
        t.setCategoryId(groceries);
        t.setNeedsCategoryReview(true);
        t.setDecisionSource(Transaction.DecisionSource.USER_RULE);
        t.setDecisionRuleId(rule.getId());
        t.setDecisionConfidence(80);
        return transactionRepository.save(t).getId();
    }

    private Transaction row() {
        Transaction t = new Transaction();
        t.setUserId(user.getId());
        t.setAccountId(accountId);
        t.setTxnDate(LocalDate.of(2026, 7, 10));
        t.setAmount(new BigDecimal("30.00"));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setDescription("SAMPLE SHOP " + UUID.randomUUID());
        t.setCounterpartyKey(PAYEE);
        return t;
    }

    private CategoryRule rule() {
        CategoryRule r = new CategoryRule();
        r.setUserId(user.getId());
        r.setScope(CategoryRule.Scope.USER);
        r.setField(CategoryRule.Field.DESCRIPTION);
        r.setOperator(CategoryRule.Operator.CONTAINS);
        r.setComparisonValue("SAMPLE SHOP");
        r.setActionType(CategoryRule.ActionType.ASSIGN_CATEGORY);
        r.setActionValue("Groceries");
        return ruleRepository.save(r);
    }

    private UUID category(String name) {
        Category c = new Category();
        c.setUserId(user.getId());
        c.setName(name);
        return categoryRepository.save(c).getId();
    }

    private User newUser() {
        User u = new User();
        u.setEmail("category-undo-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant-for-this-test");
        u.setFullName("Category Undo IT");
        u.setPhoneVerified(true);
        return userRepository.save(u);
    }

    private UUID newAccount(User owner) {
        Account a = new Account();
        a.setUserId(owner.getId());
        a.setName("Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(new BigDecimal("1000.00"));
        return accountRepository.save(a).getId();
    }
}
