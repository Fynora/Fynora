package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.util.BankActivityCategory;
import com.finora.util.CounterpartyAnswers;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The re-check end to end: real Postgres, the real waterfall, the real category resolver. Survives
 * other classes' rows the same way CounterpartyBackfillSweepIT does: drains, and asserts only on
 * ids seeded here.
 */
class CategorySuggestionSweepIT extends AbstractIntegrationTest {

    // The bank's own interest credit in the shape the rules read ("Int.Pd" with the period after it).
    private static final String INTEREST = "1234567890:Int.Pd:01-03-2026 to 31-05-2026"; // synthetic-ok

    @Autowired private CategorySuggestionSweepService sweepService;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private UserMerchantCategoryResolutionService resolutionService;
    @Autowired private com.finora.repository.UserMerchantCategoryResolutionRepository resolutionRepository;
    @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbc;

    private UUID userId;
    private UUID accountId;
    private UUID otherId;

    @BeforeEach
    void setUp() {
        User user = new User();
        user.setEmail("suggestion-sweep-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Test User");
        userId = userRepository.save(user).getId();

        Account account = new Account();
        account.setUserId(userId);
        account.setName("Test Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.valueOf(10000));
        accountId = accountRepository.save(account).getId();

        Category other = new Category();
        other.setUserId(userId);
        other.setName("Other");
        otherId = categoryRepository.save(other).getId();

        ReflectionTestUtils.setField(sweepService, "batchSize", 500);
        // The bean outlives a test; a pass that drained the second phase in an earlier test would
        // otherwise stop it from seeing this one's rows.
        ReflectionTestUtils.setField(sweepService, "looseTransfersDrained", false);
        ReflectionTestUtils.setField(sweepService, "personCreditsDrained", false);
    }

    @Test
    void aWaitingInterestCreditImportedBeforeTheRuleIsFiledAndLeavesTheQueue() {
        UUID id = seed(INTEREST, Transaction.Type.INCOME, true, false);

        drain();

        Transaction t = reload(id);
        Category category = categoryRepository.findById(t.getCategoryId()).orElseThrow();
        // The user had no such category: the re-check created it, as an import confirm would.
        assertThat(category.getName()).isEqualTo(BankActivityCategory.INTEREST_AND_CASHBACK);
        assertThat(category.getUserId()).isEqualTo(userId);
        assertThat(t.getDecisionSource()).isEqualTo(Transaction.DecisionSource.KEYWORD_MATCH);
        assertThat(t.isNeedsCategoryReview()).isFalse();
        assertThat(t.isCategoryManuallySet()).isFalse();
        assertThat(t.getSuggestionVersion()).isEqualTo(CategorizationService.SUGGESTION_VERSION);
    }

    @Test
    void aRowTheUserChoseIsNeverTouched() {
        UUID id = seed(INTEREST, Transaction.Type.INCOME, true, true);

        drain();

        Transaction t = reload(id);
        assertThat(t.getCategoryId()).isEqualTo(otherId);
        assertThat(t.getSuggestionVersion()).isZero();
    }

    @Test
    void aRowNotWaitingIsNeverTouched() {
        UUID id = seed(INTEREST, Transaction.Type.INCOME, false, false);

        drain();

        assertThat(reload(id).getCategoryId()).isEqualTo(otherId);
    }

    @Test
    void aRowTheRulesStillCannotPlaceStaysWaitingAndIsNotReExamined() {
        UUID id = seed("UPI/REF96/UPI", Transaction.Type.EXPENSE, true, false); // synthetic-ok
        long versionBefore = reload(id).getVersion();

        drain();

        Transaction t = reload(id);
        assertThat(t.getCategoryId()).isEqualTo(otherId);
        assertThat(t.isNeedsCategoryReview()).isTrue();
        assertThat(t.getSuggestionVersion()).isEqualTo(CategorizationService.SUGGESTION_VERSION);
        assertThat(t.getVersion()).isEqualTo(versionBefore);
    }

    @Test
    void aRowWithNoNarrationIsStampedRatherThanRetriedForever() {
        // description is a nullable column. A row the waterfall cannot read must not fail, stay
        // unstamped and be retried (and logged) on every pass for good.
        UUID id = seed(null, Transaction.Type.EXPENSE, true, false);

        drain();

        Transaction t = reload(id);
        assertThat(t.getCategoryId()).isEqualTo(otherId);
        assertThat(t.isNeedsCategoryReview()).isTrue();
        assertThat(t.getSuggestionVersion()).isEqualTo(CategorizationService.SUGGESTION_VERSION);
    }

    // ---- Second phase: debits the loose issuer rule (#2570 to #2659) filed "Transfer" ----

    private static final String CREDIT_LINE = "UPI/ICICI Bank Credit Line/100000000001/Repayment"; // synthetic-ok
    private static final String CARD_BILL = "UPI/ICICI Bank Cred/100000000001/Paytm"; // synthetic-ok

    @Test
    void aCreditLineTheLooseRuleFiledTransfer_isFiledAgain_andWaitsForTheUser() {
        UUID transferId = transferCategory();
        UUID id = seedTransfer(CREDIT_LINE, Transaction.Type.EXPENSE, transferId, false);
        long versionBefore = reload(id).getVersion();

        drain();

        Transaction t = reload(id);
        assertThat(categoryRepository.findById(t.getCategoryId()).orElseThrow().getName()).isEqualTo("Other");
        assertThat(t.getDecisionSource()).isEqualTo(Transaction.DecisionSource.MERCHANT_DEFAULT);
        assertThat(t.isNeedsCategoryReview()).isTrue();
        assertThat(t.isCategoryManuallySet()).isFalse();
        assertThat(t.getSuggestionVersion()).isEqualTo(CategorizationService.SUGGESTION_VERSION);
        // Another device must learn of the new category (ChangeStampService).
        assertThat(t.getVersion()).isGreaterThan(versionBefore);
    }

    @Test
    void aCreditLineTheEarlierReCheckFiledTransfer_isFiledAgain() {
        // The first phase at version 8 (the loose rule's version; 9 shipped with the strict rule) could
        // itself have moved a waiting "Other" row to "Transfer", and stamped it 8.
        UUID transferId = transferCategory();
        UUID id = seedTransfer(CREDIT_LINE, Transaction.Type.EXPENSE, transferId, false,
                t -> t.setSuggestionVersion((short) 8));

        drain();

        assertThat(categoryRepository.findById(reload(id).getCategoryId()).orElseThrow().getName()).isEqualTo("Other");
    }

    @Test
    void aRealCardBill_staysTransfer_andIsOnlyStamped() {
        UUID transferId = transferCategory();
        UUID id = seedTransfer(CARD_BILL, Transaction.Type.EXPENSE, transferId, false);
        long versionBefore = reload(id).getVersion();

        drain();

        Transaction t = reload(id);
        assertThat(t.getCategoryId()).isEqualTo(transferId);
        assertThat(t.isNeedsCategoryReview()).isFalse();
        assertThat(t.getSuggestionVersion()).isEqualTo(CategorizationService.SUGGESTION_VERSION);
        assertThat(t.getVersion()).isEqualTo(versionBefore);
    }

    @Test
    void anOldRuleRowAnotherKeywordStillFilesTransfer_staysTransfer() {
        // "rtgs" is in the keyword table's "Transfer" list, a step before the bank's own activity.
        UUID transferId = transferCategory();
        UUID id = seedTransfer("RTGS/HDFC BANK CREDIT SHIELD PREMIUM/100000000001", // synthetic-ok
                Transaction.Type.EXPENSE, transferId, false);
        Transaction before = reload(id);

        drain();

        Transaction t = reload(id);
        assertThat(t.getCategoryId()).isEqualTo(transferId);
        // Only stamped: nothing the user sees changed, so the row is not written (no sync to devices).
        assertThat(t.getDecisionSource()).isEqualTo(Transaction.DecisionSource.KEYWORD_MATCH);
        assertThat(t.getVersion()).isEqualTo(before.getVersion());
        assertThat(t.getSuggestionVersion()).isEqualTo(CategorizationService.SUGGESTION_VERSION);
    }

    @Test
    void aTransferTheOldRuleNeverMatched_isOnlyStamped() {
        // "Ltd" between the bank and the product: the old rule never read this, so it did not file it.
        UUID transferId = transferCategory();
        UUID id = seedTransfer("NEFT DR-HDFC0XXXXXX-HDFC BANK LTD CREDIT LINE-100000000001", // synthetic-ok
                Transaction.Type.EXPENSE, transferId, false);

        drain();

        Transaction t = reload(id);
        assertThat(t.getCategoryId()).isEqualTo(transferId);
        assertThat(t.getSuggestionVersion()).isEqualTo(CategorizationService.SUGGESTION_VERSION);
    }

    @Test
    void aCreditLineWhosePayeeHasASavedTransfer_isFiledAgain_andTheSavedAnswerIsGone() {
        // Confirming an import saves the row's category for its payee as the user's own answer, and
        // the waterfall serves it before any rule. Nobody chose "Transfer" by hand here, so it goes.
        UUID transferId = transferCategory();
        UUID id = seedTransfer(CREDIT_LINE, Transaction.Type.EXPENSE, transferId, false);
        String key = reload(id).getCounterpartyKey();
        resolutionService.pin(userId, key, Transaction.Type.EXPENSE, transferId);

        drain();

        assertThat(categoryRepository.findById(reload(id).getCategoryId()).orElseThrow().getName()).isEqualTo("Other");
        assertThat(resolutionRepository.findByUserIdAndCounterpartyKeyAndDirection(userId, key,
                Transaction.Type.EXPENSE)).isEmpty();
    }

    @Test
    void anOldRuleRowAnotherKeywordFilesTransfer_keepsItsSavedAnswer() {
        // "rtgs" is a "Transfer" keyword: the saved answer agrees with a rule, so nothing is withdrawn.
        UUID transferId = transferCategory();
        UUID id = seedTransfer("RTGS/HDFC BANK CREDIT SHIELD PREMIUM/100000000001", // synthetic-ok
                Transaction.Type.EXPENSE, transferId, false);
        String key = reload(id).getCounterpartyKey();
        resolutionService.pin(userId, key, Transaction.Type.EXPENSE, transferId);

        drain();

        assertThat(reload(id).getCategoryId()).isEqualTo(transferId);
        assertThat(resolutionRepository.findByUserIdAndCounterpartyKeyAndDirection(userId, key,
                Transaction.Type.EXPENSE)).isPresent();
    }

    @Test
    void aCreditLineTheUserChoseAsTransfer_isNeverTouched() {
        UUID transferId = transferCategory();
        UUID id = seedTransfer(CREDIT_LINE, Transaction.Type.EXPENSE, transferId, true);

        drain();

        Transaction t = reload(id);
        assertThat(t.getCategoryId()).isEqualTo(transferId);
        assertThat(t.getSuggestionVersion()).isZero();
    }

    @Test
    void aLinkedOwnAccountTransfer_isNeverTouched() {
        UUID transferId = transferCategory();
        UUID id = seedTransfer(CREDIT_LINE, Transaction.Type.EXPENSE, transferId, false, t -> t.setTransfer(true));

        drain();

        Transaction t = reload(id);
        assertThat(t.getCategoryId()).isEqualTo(transferId);
        assertThat(t.getSuggestionVersion()).isZero();
    }

    @Test
    void aCredit_isNeverTouched() {
        UUID transferId = transferCategory();
        UUID id = seedTransfer(CREDIT_LINE, Transaction.Type.INCOME, transferId, false);

        drain();

        assertThat(reload(id).getCategoryId()).isEqualTo(transferId);
        assertThat(reload(id).getSuggestionVersion()).isZero();
    }

    @Test
    void aCreditLineMarkedAsALinkedCardBill_isFiledAgain_andWaitsOnceReconciliationDropsTheMark() {
        // The mark with no card statement behind it: the reconciliation the sweep runs afterwards
        // unmarks it (syncCardBillLinks), and the review decision held while marked is applied.
        UUID transferId = transferCategory();
        UUID id = seedTransfer(CREDIT_LINE, Transaction.Type.EXPENSE, transferId, false,
                t -> t.setCardBillLinked(true));

        drain();

        Transaction t = reload(id);
        assertThat(categoryRepository.findById(t.getCategoryId()).orElseThrow().getName()).isEqualTo("Other");
        assertThat(t.isCardBillLinked()).isFalse();
        assertThat(t.isNeedsCategoryReview()).isTrue();
    }

    // ---- Third phase: a person's money in that the direction-blind learned step filed ----

    private static final String COOK = "UPI-SAMPLE COOK-samplecook@ybl-REF100000000001"; // synthetic-ok
    private static final String SHOP_REFUND = "POS REFUND SAMPLE MART RETAIL 100000000001"; // synthetic-ok

    @Autowired private CategorizationService categorizationService;

    @Test
    void aPersonCreditAnEarlierReCheckFiledByTheLearnedStep_isFiledAgain_andWaitsForTheUser() {
        UUID diningId = learned(COOK, "Dining");
        UUID id = seedLearned(COOK, Transaction.Type.INCOME, diningId, (short) 7, false);
        assertThat(reload(id).getCounterpartyType()).isEqualTo(com.finora.util.CounterpartyType.PERSON);
        long versionBefore = reload(id).getVersion();

        drain();

        Transaction t = reload(id);
        assertThat(categoryRepository.findById(t.getCategoryId()).orElseThrow().getName())
                .isEqualTo(CategorizationService.P2P_CATEGORY);
        assertThat(t.getDecisionSource()).isEqualTo(Transaction.DecisionSource.STRUCTURAL_P2P);
        assertThat(t.isNeedsCategoryReview()).isTrue();
        assertThat(t.isCategoryManuallySet()).isFalse();
        assertThat(t.getSuggestionVersion()).isEqualTo(CategorizationService.SUGGESTION_VERSION);
        assertThat(t.getVersion()).isGreaterThan(versionBefore);
    }

    @Test
    void aPersonCreditWithASavedMoneyInChoice_keepsIt_andIsOnlyStamped() {
        UUID diningId = learned(COOK, "Dining");
        UUID id = seedLearned(COOK, Transaction.Type.INCOME, diningId, (short) 7, false);
        resolutionService.pin(userId, reload(id).getCounterpartyKey(), Transaction.Type.INCOME, diningId);

        drain();

        Transaction t = reload(id);
        assertThat(t.getCategoryId()).isEqualTo(diningId);
        assertThat(t.isNeedsCategoryReview()).isFalse();
        assertThat(t.getSuggestionVersion()).isEqualTo(CategorizationService.SUGGESTION_VERSION);
    }

    @Test
    void aPersonCreditTheUserChose_isNeverTouched() {
        UUID diningId = learned(COOK, "Dining");
        UUID id = seedLearned(COOK, Transaction.Type.INCOME, diningId, (short) 7, true);

        drain();

        assertThat(reload(id).getCategoryId()).isEqualTo(diningId);
        assertThat(reload(id).getSuggestionVersion()).isEqualTo((short) 7);
    }

    @Test
    void aPersonCreditFiledAtImport_isNeverTouched() {
        // Stamp 0: filed when the statement was staged, so the user saw it on the review screen.
        UUID diningId = learned(COOK, "Dining");
        UUID id = seedLearned(COOK, Transaction.Type.INCOME, diningId, (short) 0, false);

        drain();

        assertThat(reload(id).getCategoryId()).isEqualTo(diningId);
        assertThat(reload(id).getSuggestionVersion()).isEqualTo((short) 0);
    }

    @Test
    void moneyOutToAPersonFiledByTheLearnedStep_isNeverTouched() {
        UUID diningId = learned(COOK, "Dining");
        UUID id = seedLearned(COOK, Transaction.Type.EXPENSE, diningId, (short) 7, false);

        drain();

        assertThat(reload(id).getCategoryId()).isEqualTo(diningId);
        assertThat(reload(id).getSuggestionVersion()).isEqualTo((short) 7);
    }

    @Test
    void aShopRefundFiledByTheLearnedStep_isNeverTouched() {
        UUID groceriesId = learned(SHOP_REFUND, "Groceries");
        UUID id = seedLearned(SHOP_REFUND, Transaction.Type.INCOME, groceriesId, (short) 7, false);
        assertThat(reload(id).getCounterpartyType()).isNotEqualTo(com.finora.util.CounterpartyType.PERSON);

        drain();

        assertThat(reload(id).getCategoryId()).isEqualTo(groceriesId);
        assertThat(reload(id).getSuggestionVersion()).isEqualTo((short) 7);
    }

    /** Teaches a category for the narration's merchant, as a hand-set money-out row does. */
    private UUID learned(String narration, String name) {
        Category c = new Category();
        c.setUserId(userId);
        c.setName(name);
        UUID id = categoryRepository.save(c).getId();
        categorizationService.learn(userId, narration, id);
        return id;
    }

    private UUID seedLearned(String description, Transaction.Type type, UUID categoryId, short stamp,
                             boolean chosen) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setCategoryId(categoryId);
        t.setTxnDate(LocalDate.now());
        t.setAmount(BigDecimal.valueOf(812));
        t.setTxnType(type);
        t.setDescription(description);
        t.applyCounterpartyTyping(description, CounterpartyAnswers.NONE);
        t.setDecisionSource(Transaction.DecisionSource.LEARNED_PATTERN);
        t.setNeedsCategoryReview(false);
        t.setCategoryManuallySet(chosen);
        t.setSuggestionVersion(stamp);
        return transactionRepository.save(t).getId();
    }

    private UUID transferCategory() {
        Category transfer = new Category();
        transfer.setUserId(userId);
        transfer.setName("Transfer");
        return categoryRepository.save(transfer).getId();
    }

    private UUID seedTransfer(String description, Transaction.Type type, UUID transferId, boolean chosen) {
        return seedTransfer(description, type, transferId, chosen, t -> { });
    }

    private UUID seedTransfer(String description, Transaction.Type type, UUID transferId, boolean chosen,
                              java.util.function.Consumer<Transaction> extra) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setCategoryId(transferId);
        t.setTxnDate(LocalDate.now());
        t.setAmount(BigDecimal.valueOf(812));
        t.setTxnType(type);
        t.setDescription(description);
        t.applyCounterpartyTyping(description, CounterpartyAnswers.NONE);
        t.setDecisionSource(Transaction.DecisionSource.KEYWORD_MATCH);
        t.setNeedsCategoryReview(false);
        t.setCategoryManuallySet(chosen);
        extra.accept(t);
        return transactionRepository.save(t).getId();
    }

    /** Runs passes until nothing is left to re-check; see {@link com.finora.testsupport.SweepDrain}
     *  for why the bound is progress rather than a pass count. */
    private void drain() {
        com.finora.testsupport.SweepDrain.untilEmpty("Category re-check (CategorySuggestionSweepIT)", sweepService::sweep,
                com.finora.service.CategorySuggestionSweepService.Result::drained,
                () -> com.finora.testsupport.CategorySuggestionCandidates.count(transactionRepository),
                () -> com.finora.testsupport.CategorySuggestionCandidates.describe(transactionRepository, jdbc));
    }

    private UUID seed(String description, Transaction.Type type, boolean waiting, boolean chosen) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setCategoryId(otherId);
        t.setTxnDate(LocalDate.now());
        t.setAmount(BigDecimal.valueOf(812));
        t.setTxnType(type);
        t.setDescription(description);
        t.applyCounterpartyTyping(description, com.finora.util.CounterpartyAnswers.NONE);
        t.setDecisionSource(Transaction.DecisionSource.MERCHANT_DEFAULT);
        t.setNeedsCategoryReview(waiting);
        t.setCategoryManuallySet(chosen);
        return transactionRepository.save(t).getId();
    }

    private Transaction reload(UUID id) {
        return transactionRepository.findById(id).orElseThrow();
    }
}
