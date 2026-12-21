package com.finora.imports;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.ImportDto.ConfirmRequest;
import com.finora.dto.ImportDto.ConfirmedRow;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.CategorizationService;
import com.finora.service.CategorySuggestionSweepService;
import com.finora.service.MerchantLearningEventWorker;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The second phase of CategorySuggestionSweepService against rows that came in the way real ones
 * did: through an import confirm, which saves an untouched rule answer for the payee as if the user
 * chose it and teaches it to the merchant. Rows seeded straight into the table carry neither, and
 * hid that the first version of this repair changed nothing for an imported row (local probe,
 * 2026-11-28). Each confirmed row is what the old staging handed the review screen: "Transfer",
 * from the rule, left as it was.
 */
class LooseCardBillTransferRepairIT extends AbstractIntegrationTest {

    private static final String CREDIT_LINE = "UPI/ICICI Bank Credit Line/100000000001/Repayment"; // synthetic-ok
    private static final String CREDIT_LINE_LATER = "UPI/ICICI Bank Credit Line/100000000009/Repayment"; // synthetic-ok
    private static final String CARD_BILL = "UPI/ICICI Bank Cred/100000000002/Paytm"; // synthetic-ok

    @Autowired private ImportService importService;
    @Autowired private CategorySuggestionSweepService sweepService;
    @Autowired private CategorizationService categorizationService;
    @Autowired private MerchantLearningEventWorker learningWorker;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private com.finora.repository.CategoryRuleRepository ruleRepository;

    private UUID userId;
    private UUID accountId;

    @BeforeEach
    void setUp() {
        User user = new User();
        user.setEmail("loose-card-bill-repair-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Test User");
        user.setPhoneVerified(true);
        userId = userRepository.save(user).getId();
        Account account = new Account();
        account.setUserId(userId);
        account.setName("Test Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        accountId = accountRepository.save(account).getId();
        ReflectionTestUtils.setField(sweepService, "batchSize", 500);
        ReflectionTestUtils.setField(sweepService, "looseTransfersDrained", false);
        // drain() counts every phase the sweep has, so every phase must run.
        ReflectionTestUtils.setField(sweepService, "personCreditsDrained", false);
    }

    @Test
    void aConfirmedCreditLine_isFiledAgain_andWhatItTaughtIsWithdrawn() throws Exception {
        confirm(row(CREDIT_LINE, 1, "Transfer", "rule"));
        Transaction before = only(CREDIT_LINE);
        // What the confirm left behind, or this test proves nothing.
        assertThat(savedAnswers()).containsExactly("Transfer");
        assertThat(merchantLearned()).containsExactly("Transfer");
        assertThat(suggest(CREDIT_LINE).category()).isEqualTo("Transfer");

        drain();

        Transaction t = transactionRepository.findById(before.getId()).orElseThrow();
        assertThat(categoryName(t)).isEqualTo("Other");
        assertThat(t.isNeedsCategoryReview()).isTrue();
        assertThat(savedAnswers()).isEmpty();
        assertThat(merchantLearned()).isEmpty();
        // The payee's next import is filed by the rules again, not by what the loose rule taught.
        assertThat(suggest(CREDIT_LINE_LATER).category()).isEqualTo("Other");
    }

    @Test
    void thePayeesLaterRowFiledByWhatTheFirstTaught_isFiledAgainToo() throws Exception {
        confirm(row(CREDIT_LINE, 1, "Transfer", "rule"));
        confirm(row(CREDIT_LINE_LATER, 2, "Transfer", "learned"));
        assertThat(only(CREDIT_LINE_LATER).getDecisionSource()).isEqualTo(Transaction.DecisionSource.LEARNED_PATTERN);

        drain();

        assertThat(categoryName(only(CREDIT_LINE))).isEqualTo("Other");
        assertThat(categoryName(only(CREDIT_LINE_LATER))).isEqualTo("Other");
    }

    @Test
    void aPayeeTheUserFiledTransferByHand_keepsItsAnswers_andItsRows() throws Exception {
        confirm(row(CREDIT_LINE, 1, "Transfer", "rule"));
        // Changed to "Transfer" on the review screen: the user's own choice for this payee.
        confirm(row(CREDIT_LINE_LATER, 2, "Transfer", CategorizationService.REVIEW_SOURCE));
        assertThat(only(CREDIT_LINE_LATER).isCategoryManuallySet()).isTrue();

        drain();

        assertThat(categoryName(only(CREDIT_LINE))).isEqualTo("Transfer");
        assertThat(savedAnswers()).containsExactly("Transfer");
        assertThat(merchantLearned()).containsExactly("Transfer");
    }

    @Test
    void aCardBillSharingTheCreditLinesMerchant_staysTransfer_byTheRule() throws Exception {
        // Merchants are grouped loosely: the card bill joins the credit line's merchant, and both
        // confirmations teach it "Transfer" (measured, 2026-11-28).
        confirm(row(CREDIT_LINE, 1, "Transfer", "rule"), row(CARD_BILL, 2, "Transfer", "rule"));
        assertThat(only(CARD_BILL).getMerchantId()).isEqualTo(only(CREDIT_LINE).getMerchantId());

        drain();

        assertThat(categoryName(only(CREDIT_LINE))).isEqualTo("Other");
        Transaction cardBill = only(CARD_BILL);
        assertThat(categoryName(cardBill)).isEqualTo("Transfer");
        assertThat(cardBill.getSuggestionVersion()).isEqualTo(CategorizationService.SUGGESTION_VERSION);
        // The shared merchant's "Transfer" went with the credit line's. The card bill keeps its own
        // saved answer (a different payee key, and a real card bill), and the rule files it anyway.
        assertThat(merchantLearned()).isEmpty();
        assertThat(jdbc.queryForList("SELECT c.name FROM user_merchant_category_resolution r JOIN categories c "
                + "ON c.id = r.category_id WHERE r.user_id = ? AND r.counterparty_key = 'name:icici bank cred'",
                String.class, userId)).containsExactly("Transfer");
        assertThat(suggest(CARD_BILL).category()).isEqualTo("Transfer");
        assertThat(com.finora.util.BankActivityCategory.paysCardBill(CARD_BILL)).isTrue();
    }

    @Test
    void aLooseRowAKeywordStillFilesTransfer_keepsWhatItTaught() throws Exception {
        // "rtgs" is a "Transfer" keyword, but the merchant's learned "Transfer" is served first; a rule
        // agrees with it, so nothing is withdrawn.
        String rtgs = "RTGS/HDFC BANK CREDIT SHIELD PREMIUM/100000000001"; // synthetic-ok
        confirm(row(rtgs, 1, "Transfer", "rule"));
        Transaction before = only(rtgs);
        assertThat(learnedFor(before)).containsExactly("Transfer");
        assertThat(suggest(rtgs).decisionSource()).isEqualTo(Transaction.DecisionSource.LEARNED_PATTERN);

        drain();

        assertThat(categoryName(only(rtgs))).isEqualTo("Transfer");
        assertThat(learnedFor(before)).containsExactly("Transfer");
    }

    @Test
    void aPayeeTheUsersOwnRuleFilesTransfer_keepsWhatItTaught() throws Exception {
        confirm(row(CREDIT_LINE, 1, "Transfer", "rule"));
        // Later the user writes a rule of their own: credit line repayments are transfers.
        com.finora.entity.CategoryRule rule = new com.finora.entity.CategoryRule();
        rule.setUserId(userId);
        rule.setScope(com.finora.entity.CategoryRule.Scope.USER);
        rule.setField(com.finora.entity.CategoryRule.Field.DESCRIPTION);
        rule.setOperator(com.finora.entity.CategoryRule.Operator.CONTAINS);
        rule.setComparisonValue("credit line");
        rule.setActionType(com.finora.entity.CategoryRule.ActionType.ASSIGN_CATEGORY);
        rule.setActionValue("Transfer");
        ruleRepository.save(rule);
        assertThat(suggest(CREDIT_LINE).decisionSource()).isEqualTo(Transaction.DecisionSource.USER_RULE);

        drain();

        assertThat(categoryName(only(CREDIT_LINE))).isEqualTo("Transfer");
        assertThat(savedAnswers()).containsExactly("Transfer");
        assertThat(merchantLearned()).containsExactly("Transfer");
    }

    /** Categories the row's merchant has learned. */
    private List<String> learnedFor(Transaction t) {
        return jdbc.queryForList("SELECT c.name FROM merchant_category_learning l JOIN categories c "
                + "ON c.id = l.category_id WHERE l.user_id = ? AND l.merchant_id = ?", String.class, userId,
                t.getMerchantId());
    }

    private ConfirmedRow row(String description, int day, String category, String source) {
        return new ConfirmedRow(LocalDate.of(2026, 11, day), description, new BigDecimal("2500.00"), "EXPENSE",
                category, true, source, null, false, null, null, false);
    }

    private void confirm(ConfirmedRow... rows) throws Exception {
        importService.confirm(userId, new MockMultipartFile("file", "statement.csv", "text/csv",
                        "irrelevant-the-rows-are-supplied-directly".getBytes(StandardCharsets.UTF_8)),
                new ConfirmRequest(null, new ArrayList<>(List.of(rows)), accountId, null, null, null, null));
        // The learning queue is switched off under test; apply what the confirm queued.
        for (int i = 0; i < 20 && learningWorker.drainOnce() > 0; i++) { }
    }

    /** Runs passes until nothing is left to re-check; see {@link com.finora.testsupport.SweepDrain}
     *  for why the bound is progress rather than a pass count. */
    private void drain() {
        com.finora.testsupport.SweepDrain.untilEmpty("Category re-check (LooseCardBillTransferRepairIT)", sweepService::sweep,
                com.finora.service.CategorySuggestionSweepService.Result::drained,
                () -> com.finora.testsupport.CategorySuggestionCandidates.count(transactionRepository),
                () -> com.finora.testsupport.CategorySuggestionCandidates.describe(transactionRepository, jdbc));
    }

    private Transaction only(String description) {
        List<Transaction> found = transactionRepository.findByUserId(userId).stream()
                .filter(t -> description.equals(t.getDescription())).toList();
        assertThat(found).hasSize(1);
        return found.get(0);
    }

    private String categoryName(Transaction t) {
        return categoryRepository.findById(t.getCategoryId()).orElseThrow().getName();
    }

    private CategorizationService.Suggestion suggest(String description) {
        return categorizationService.suggestReadOnly(categorizationService.ruleSetFor(userId), userId, description,
                new BigDecimal("2500.00"), null, null, Transaction.Type.EXPENSE);
    }

    /** Saved payee answers for the credit line's payee. */
    private List<String> savedAnswers() {
        return jdbc.queryForList("SELECT c.name FROM user_merchant_category_resolution r JOIN categories c "
                + "ON c.id = r.category_id WHERE r.user_id = ? AND r.counterparty_key = 'name:icici bank credit line'",
                String.class, userId);
    }

    /** Categories the credit line's merchant has learned. */
    private List<String> merchantLearned() {
        return jdbc.queryForList("SELECT c.name FROM merchant_category_learning l JOIN categories c "
                + "ON c.id = l.category_id JOIN merchants m ON m.id = l.merchant_id "
                + "WHERE l.user_id = ? AND m.canonical_name = 'Icici Bank Credit Line'", String.class, userId);
    }
}
