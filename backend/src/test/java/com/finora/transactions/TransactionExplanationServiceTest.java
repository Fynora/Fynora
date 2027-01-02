package com.finora.transactions;

import com.finora.entity.Category;
import com.finora.entity.CategoryRule;
import com.finora.entity.Merchant;
import com.finora.entity.Transaction;
import com.finora.exception.ApiException;
import com.finora.repository.CategoryRepository;
import com.finora.repository.CategoryRuleRepository;
import com.finora.repository.MerchantRepository;
import com.finora.repository.TransactionRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * "Why this category?" (Transaction Explanation panel) -- every branch reads {@link
 * Transaction#getDecisionSource()}/{@code getDecisionRuleId()}, both already written by {@code
 * CategorizationService} before this class exists; nothing here computes a new answer.
 */
class TransactionExplanationServiceTest {

    private TransactionRepository transactionRepository;
    private CategoryRuleRepository categoryRuleRepository;
    private MerchantRepository merchantRepository;
    private CategoryRepository categoryRepository;
    private com.finora.people.PersonServiceTags personServiceTags;
    private RefundViewService refundViews;
    private TransactionExplanationService service;

    private final UUID userId = UUID.randomUUID();
    private final UUID txnId = UUID.randomUUID();

    @BeforeEach
    void setUp() {
        transactionRepository = mock(TransactionRepository.class);
        categoryRuleRepository = mock(CategoryRuleRepository.class);
        merchantRepository = mock(MerchantRepository.class);
        categoryRepository = mock(CategoryRepository.class);
        // Unstubbed: serviceTagFor() answers Optional.empty(), so no payee is tagged.
        personServiceTags = mock(com.finora.people.PersonServiceTags.class);
        refundViews = mock(RefundViewService.class); // unstubbed: nothing to show about a refund
        service = new TransactionExplanationService(
                transactionRepository, categoryRuleRepository, merchantRepository, categoryRepository, personServiceTags,
                mock(com.finora.repository.PersonRelationshipFilingRepository.class), refundViews);
    }

    @Test
    void manualDecisionNeedsNoFurtherEvidence() {
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.MANUAL);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.decisionSource()).isEqualTo("MANUAL");
        assertThat(result.summary()).isEqualTo("You set this category yourself.");
        assertThat(result.evidence()).isEmpty();
    }

    @Test
    void userRuleExplainsTheActualConditionThatMatched() {
        UUID ruleId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.USER_RULE, ruleId, Transaction.Source.CSV_IMPORT);
        CategoryRule rule = new CategoryRule();
        ReflectionTestUtils.setField(rule, "id", ruleId);
        rule.setField(CategoryRule.Field.DESCRIPTION);
        rule.setOperator(CategoryRule.Operator.CONTAINS);
        rule.setComparisonValue("AMAZON");
        rule.setActionValue("Shopping");
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(categoryRuleRepository.findById(ruleId)).thenReturn(Optional.of(rule));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.decisionSource()).isEqualTo("USER_RULE");
        assertThat(result.summary()).isEqualTo("Matched a rule you created. Description contains \"AMAZON\" → Shopping.");
        assertThat(result.evidence()).contains("Rule condition: description contains \"AMAZON\"");
    }

    @Test
    void anInvestmentRuleWithNoValueNamesTheCategoryItActuallyAssigned() {
        // A MARK_INVESTMENT rule with a blank action value files the row under "Investments"
        // (CategorizationService.investmentCategoryName). Printing the raw action value showed
        // "→ null." for exactly the rule that decided the category.
        UUID ruleId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.GLOBAL_RULE, ruleId, Transaction.Source.CSV_IMPORT);
        CategoryRule rule = new CategoryRule();
        ReflectionTestUtils.setField(rule, "id", ruleId);
        rule.setField(CategoryRule.Field.DESCRIPTION);
        rule.setOperator(CategoryRule.Operator.CONTAINS);
        rule.setComparisonValue("SIP");
        rule.setActionType(CategoryRule.ActionType.MARK_INVESTMENT);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(categoryRuleRepository.findById(ruleId)).thenReturn(Optional.of(rule));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.summary()).isEqualTo("Matched one of Fynora's built-in rules. Description contains \"SIP\" → Investments.");
        assertThat(result.evidence()).contains("Assigns category: Investments");
    }

    /** A recurring-payment answer applies only within its amount range, so "why this category" says so. */
    @Test
    void aBoundedRuleNamesItsAmountRange() {
        UUID ruleId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.USER_RULE, ruleId, Transaction.Source.CSV_IMPORT);
        CategoryRule rule = new CategoryRule();
        ReflectionTestUtils.setField(rule, "id", ruleId);
        rule.setField(CategoryRule.Field.PAYEE);
        rule.setOperator(CategoryRule.Operator.EQUALS);
        rule.setComparisonValue("sample landlord");
        rule.setActionValue("Rent");
        rule.setAmountMin(new java.math.BigDecimal("7999.00"));
        rule.setAmountMax(new java.math.BigDecimal("12001.00"));
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(categoryRuleRepository.findById(ruleId)).thenReturn(Optional.of(rule));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.evidence()).contains("Rule condition: payee equals \"sample landlord\", amount ₹7,999 to ₹12,001");
        assertThat(result.summary()).isEqualTo(
                "Matched a rule you created. Payee equals \"sample landlord\", amount ₹7,999 to ₹12,001 → Rent.");
    }

    /** Same grouping the apps show (₹1,20,000), not the western 120,000. */
    @Test
    void rangeAmountsUseIndianGrouping() {
        UUID ruleId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.USER_RULE, ruleId, Transaction.Source.CSV_IMPORT);
        CategoryRule rule = new CategoryRule();
        ReflectionTestUtils.setField(rule, "id", ruleId);
        rule.setField(CategoryRule.Field.PAYEE);
        rule.setOperator(CategoryRule.Operator.EQUALS);
        rule.setComparisonValue("sample landlord");
        rule.setActionValue("Rent");
        rule.setAmountMax(new java.math.BigDecimal("12345678.00"));
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(categoryRuleRepository.findById(ruleId)).thenReturn(Optional.of(rule));

        assertThat(service.explain(userId, txnId).evidence())
                .contains("Rule condition: payee equals \"sample landlord\", amount up to ₹1,23,45,678");
    }

    @Test
    void aRuleWithOnlyAMinimumSaysSo() {
        UUID ruleId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.USER_RULE, ruleId, Transaction.Source.CSV_IMPORT);
        CategoryRule rule = new CategoryRule();
        ReflectionTestUtils.setField(rule, "id", ruleId);
        rule.setField(CategoryRule.Field.DESCRIPTION);
        rule.setOperator(CategoryRule.Operator.CONTAINS);
        rule.setComparisonValue("sample");
        rule.setActionValue("Rent");
        rule.setAmountMin(new java.math.BigDecimal("500.50"));
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(categoryRuleRepository.findById(ruleId)).thenReturn(Optional.of(rule));

        assertThat(service.explain(userId, txnId).evidence())
                .contains("Rule condition: description contains \"sample\", amount at least ₹500.50");
    }

    @Test
    void aBetweenRuleShowsReadableNumbersNotTheRawStorageEncoding() {
        UUID ruleId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.USER_RULE, ruleId, Transaction.Source.CSV_IMPORT);
        CategoryRule rule = new CategoryRule();
        ReflectionTestUtils.setField(rule, "id", ruleId);
        rule.setField(CategoryRule.Field.AMOUNT);
        rule.setOperator(CategoryRule.Operator.BETWEEN);
        rule.setComparisonValue("1000,5000"); // RuleEngineService's own storage format, "low,high"
        rule.setActionValue("Shopping");
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(categoryRuleRepository.findById(ruleId)).thenReturn(Optional.of(rule));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.summary()).isEqualTo("Matched a rule you created. Amount is between 1000 and 5000 → Shopping.");
        assertThat(result.summary()).doesNotContain("1000,5000");
        assertThat(result.evidence()).contains("Rule condition: amount is between 1000 and 5000");
    }

    /**
     * Seen on the phone 2026-12-04: the summary named the old brand and the rule's condition
     * started a new sentence in lower case ("... built-in rules. description contains ...").
     */
    @Test
    void aBuiltInRuleNamesFynoraAndStartsTheConditionAsASentence() {
        UUID ruleId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.GLOBAL_RULE, ruleId, Transaction.Source.CSV_IMPORT);
        CategoryRule rule = new CategoryRule();
        ReflectionTestUtils.setField(rule, "id", ruleId);
        rule.setField(CategoryRule.Field.DESCRIPTION);
        rule.setOperator(CategoryRule.Operator.CONTAINS);
        rule.setComparisonValue("zomato");
        rule.setActionValue("Dining");
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(categoryRuleRepository.findById(ruleId)).thenReturn(Optional.of(rule));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.decisionSource()).isEqualTo("GLOBAL_RULE");
        assertThat(result.summary())
                .isEqualTo("Matched one of Fynora's built-in rules. Description contains \"zomato\" → Dining.");
        // After a colon the condition reads as it did; only the sentence after a full stop changes.
        assertThat(result.evidence()).containsExactly(
                "Rule condition: description contains \"zomato\"", "Assigns category: Dining");
    }

    /** Every field label opens the sentence with a capital, the two-word one included. */
    @Test
    void anAccountTypeRuleStartsItsConditionWithACapital() {
        UUID ruleId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.USER_RULE, ruleId, Transaction.Source.CSV_IMPORT);
        CategoryRule rule = new CategoryRule();
        ReflectionTestUtils.setField(rule, "id", ruleId);
        rule.setField(CategoryRule.Field.ACCOUNT_TYPE);
        rule.setOperator(CategoryRule.Operator.EQUALS);
        rule.setComparisonValue("CREDIT_CARD");
        rule.setActionValue("Shopping");
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(categoryRuleRepository.findById(ruleId)).thenReturn(Optional.of(rule));

        assertThat(service.explain(userId, txnId).summary())
                .isEqualTo("Matched a rule you created. Account type equals \"CREDIT_CARD\" → Shopping.");
    }

    @Test
    void aDeletedRuleStillGetsAnHonestAnswerNotAnError() {
        UUID ruleId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.GLOBAL_RULE, ruleId, Transaction.Source.CSV_IMPORT);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(categoryRuleRepository.findById(ruleId)).thenReturn(Optional.empty());

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.decisionSource()).isEqualTo("GLOBAL_RULE");
        assertThat(result.summary()).isEqualTo("Matched one of Fynora's built-in rules.");
        assertThat(result.evidence()).anyMatch(s -> s.contains("no longer available"));
    }

    @Test
    void learnedPatternNamesTheMerchant() {
        UUID merchantId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.LEARNED_PATTERN, null, Transaction.Source.CSV_IMPORT);
        t.setMerchantId(merchantId);
        Merchant merchant = new Merchant();
        merchant.setCanonicalName("Swiggy");
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(merchantRepository.findById(merchantId)).thenReturn(Optional.of(merchant));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.summary()).isEqualTo("Categorized based on how you've categorized \"Swiggy\" before.");
        assertThat(result.evidence()).containsExactly(
                "Every time you confirm or correct a category, Fynora remembers it for that merchant.");
    }

    /** Relationships spec §5.6: the tag step labels its answer LEARNED_PATTERN; the panel must say the
     *  tag did it, not that the customer filed this payee that way before. */
    @Test
    void aPaymentFiledByAServiceTagSaysSo() {
        Transaction t = taggedCookPayment("Household help");
        when(personServiceTags.serviceTagFor(userId, "vpa:samplecook", Transaction.Type.EXPENSE))
                .thenReturn(Optional.of(com.finora.people.PersonRelationship.COOK));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.decisionSource()).isEqualTo("LEARNED_PATTERN");
        assertThat(result.summary()).isEqualTo("Filed as Household help because you tagged this person as Cook.");
        assertThat(result.evidence()).containsExactly("Change or remove the tag on their page in People.");
    }

    @Test
    void aTagForAnotherCategoryDoesNotClaimThePayment() {
        taggedCookPayment("Groceries");
        when(personServiceTags.serviceTagFor(userId, "vpa:samplecook", Transaction.Type.EXPENSE))
                .thenReturn(Optional.of(com.finora.people.PersonRelationship.COOK));

        assertThat(service.explain(userId, txnId).summary()).startsWith("Categorized based on how you've categorized");
    }

    private Transaction taggedCookPayment(String categoryName) {
        Transaction t = transaction(Transaction.DecisionSource.LEARNED_PATTERN, null, Transaction.Source.CSV_IMPORT);
        t.setMerchantId(UUID.randomUUID());
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setCounterpartyKey("vpa:samplecook");
        com.finora.entity.Category category = new com.finora.entity.Category();
        category.setName(categoryName);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(categoryRepository.findById(t.getCategoryId())).thenReturn(Optional.of(category));
        return t;
    }

    @Test
    void aRememberedChoiceForALineWithNoMerchantNamesNoMerchant() {
        Transaction t = transaction(Transaction.DecisionSource.LEARNED_PATTERN, null, Transaction.Source.CSV_IMPORT);
        t.setMerchant("NACH payment");
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.summary()).isEqualTo("Categorized the way you categorized this same line before.");
        assertThat(result.evidence()).containsExactly(
                "This line names no shop or person, so Fynora remembers your choice for this exact line.");
        verifyNoInteractions(merchantRepository);
    }

    @Test
    void keywordMatchNeedsNoRuleLookup() {
        Transaction t = transaction(Transaction.DecisionSource.KEYWORD_MATCH, null, Transaction.Source.CSV_IMPORT);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.summary()).isEqualTo("Matched a keyword Fynora recognizes in the description.");
    }

    @Test
    void aStructuralTransferNamesFynoraInItsCorrectionLine() {
        Transaction t = transaction(Transaction.DecisionSource.STRUCTURAL_P2P, null, Transaction.Source.CSV_IMPORT);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.summary())
                .isEqualTo("Recognized as a transfer involving a person, from the wording of the description.");
        assertThat(result.evidence()).containsExactly(
                "No rule, learned pattern, or keyword matched — the description's structure was the signal.",
                "If this isn't right, correcting it teaches Fynora for next time.");
    }

    @Test
    void aSharedCorpusAnswerNamesFynoraUsers() {
        Transaction t = transaction(Transaction.DecisionSource.SHARED_CORPUS, null, Transaction.Source.CSV_IMPORT);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.summary()).isEqualTo(
                "Multiple other Fynora users have independently categorized this merchant the same way.");
        assertThat(result.evidence()).containsExactly(
                "No rule, learned pattern, or keyword matched for you specifically.",
                "If this isn't right, correcting it teaches Fynora for next time.");
    }

    @Test
    void anAiAnswerNamesFynorasAssistant() {
        Transaction t = transaction(Transaction.DecisionSource.AI_FALLBACK, null, Transaction.Source.CSV_IMPORT);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.summary())
                .isEqualTo("Fyn, Fynora's AI assistant, suggested this category from the description.");
        assertThat(result.evidence()).containsExactly(
                "No rule, learned pattern, keyword, or shared merchant history matched.",
                "If this isn't right, correcting it teaches Fynora for next time.");
    }

    @Test
    void fileProvidedIsTakenAtFaceValue() {
        Transaction t = transaction(Transaction.DecisionSource.FILE_PROVIDED, null, Transaction.Source.CSV_IMPORT);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.summary()).isEqualTo("The imported file specified this category directly.");
    }

    @Test
    void defaultForAGmailImportNamesTheMissingCoverageHonestly() {
        Transaction t = transaction(Transaction.DecisionSource.MERCHANT_DEFAULT, null, Transaction.Source.GMAIL_IMPORT);
        t.setMerchant("amazon.in");
        Category category = new Category();
        category.setName("Other");
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(categoryRepository.findById(t.getCategoryId())).thenReturn(Optional.of(category));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.summary()).isEqualTo("Imported from a Gmail receipt (\"amazon.in\"). Fynora doesn't "
                + "auto-detect a category for this merchant yet, so it defaulted to \"Other\".");
    }

    @Test
    void defaultForABankImportIsPlainerAboutTheSameFact() {
        Transaction t = transaction(Transaction.DecisionSource.MERCHANT_DEFAULT, null, Transaction.Source.CSV_IMPORT);
        Category category = new Category();
        category.setName("Other");
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(categoryRepository.findById(t.getCategoryId())).thenReturn(Optional.of(category));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.summary()).doesNotContain("Gmail").contains("No rule, learned pattern, or keyword matched");
    }

    @Test
    void aMissingCategoryRowStillProducesAnAnswer() {
        Transaction t = transaction(Transaction.DecisionSource.MERCHANT_DEFAULT, null, Transaction.Source.CSV_IMPORT);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(categoryRepository.findById(t.getCategoryId())).thenReturn(Optional.empty());

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.summary()).contains("this category");
    }

    @Test
    void explain_includesTheDecisionConfidence_whenPresent() {
        Transaction t = transaction(Transaction.DecisionSource.LEARNED_PATTERN, null, Transaction.Source.CSV_IMPORT);
        t.setDecisionConfidence(82);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.confidence()).isEqualTo(82);
    }

    @Test
    void explain_omitsConfidence_forAManualDecision() {
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.MANUAL);
        // decisionConfidence deliberately left null -- TransactionService never sets it for MANUAL.
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.confidence()).isNull();
    }

    /**
     * "Why this match?" -- Phase 1, docs/proposals/reconciliation-evolution-roadmap-proposal.md.
     * The overwhelming common case: nothing matched this row, so there's nothing to explain.
     */
    @Test
    void reconciliationIsNull_forAnOkTransaction() {
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.MANUAL);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.reconciliation()).isNull();
    }

    @Test
    void reconciliationExplainsARefund_withTheMatchedExpenseIdFromTheEntity_notTheJson() {
        UUID expenseId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.CSV_IMPORT);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        t.setRefundOfTransactionId(expenseId);
        t.setReconciliationExplanation(java.util.Map.of("type", "REFUND", "reason", java.util.Map.of(
                "refundKeyword", true, "sameMerchant", false,
                "refundAmount", "340.00", "purchaseAmount", "340.00", "partialRefund", false)));
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        var reconciliation = service.explain(userId, txnId).reconciliation();

        assertThat(reconciliation.status()).isEqualTo("REFUND");
        assertThat(reconciliation.matchedTransactionId()).isEqualTo(expenseId);
        assertThat(reconciliation.summary()).contains("refund").contains("based on its wording");
        assertThat(reconciliation.evidence()).contains("Full refund");
    }

    private String summaryOfARefundOn(java.time.LocalDate refunded, java.time.LocalDate bought) {
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.CSV_IMPORT);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        t.setRefundOfTransactionId(UUID.randomUUID());
        t.setTxnDate(refunded);
        RefundViewDto view = new RefundViewDto(new RefundViewDto.Purchase(t.getRefundOfTransactionId(), "Exampletrip",
                bought, java.math.BigDecimal.TEN), java.util.List.of(), null, false, "You told us this.", false, false);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        when(refundViews.viewOf(t, "Matched as a refund of an earlier purchase.")).thenReturn(view);

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.refund()).isEqualTo(view);
        assertThat(result.reconciliation().matchedTransactionId()).isEqualTo(t.getRefundOfTransactionId());
        return result.reconciliation().summary();
    }

    /** Phone apps already installed show this text, so they name the purchase with no update. */
    @Test
    void summary_namesThePurchase() {
        java.time.LocalDate refunded = java.time.LocalDate.of(2026, 1, 20);
        assertThat(summaryOfARefundOn(refunded, java.time.LocalDate.of(2026, 1, 2))).isEqualTo("Refund for Exampletrip, 2 Jan");
        assertThat(summaryOfARefundOn(refunded, java.time.LocalDate.of(2025, 10, 11)))
                .isEqualTo("Refund for Exampletrip, 11 Oct 2025");
    }

    @Test
    void missingPurchase_showsTheOldSummary_withoutAnError() {
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.CSV_IMPORT);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        TransactionExplanationDto result = service.explain(userId, txnId);

        assertThat(result.refund()).isNull();
        assertThat(result.reconciliation().summary()).isEqualTo("Matched as a refund of an earlier purchase.");
    }

    @Test
    void reconciliationExplainsAReversal_distinctlyFromARefund() {
        UUID expenseId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.CSV_IMPORT);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.REVERSAL);
        t.setRefundOfTransactionId(expenseId);
        t.setReconciliationExplanation(java.util.Map.of("type", "REVERSAL", "reason", java.util.Map.of(
                "reversalKeyword", true, "sameMerchant", false,
                "reversalAmount", "1200.00", "purchaseAmount", "1200.00", "partialReversal", false)));
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        var reconciliation = service.explain(userId, txnId).reconciliation();

        assertThat(reconciliation.status()).isEqualTo("REVERSAL");
        assertThat(reconciliation.summary()).contains("reversal").doesNotContain("refund");
        assertThat(reconciliation.evidence()).contains("Full reversal");
    }

    @Test
    void reconciliationExplainsATransfer_withTheTransferPairId() {
        UUID pairId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.CSV_IMPORT);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        t.setTransfer(true);
        t.setTransferPairId(pairId);
        t.setReconciliationExplanation(java.util.Map.of("type", "TRANSFER", "reason", java.util.Map.of(
                "differentAccount", true, "oppositeDirection", true,
                "amountDifference", "0.00", "dateDifferenceDays", 2L, "dayWindowApplied", 4L,
                "relationshipIdentifierMatched", false)));
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        var reconciliation = service.explain(userId, txnId).reconciliation();

        assertThat(reconciliation.status()).isEqualTo("TRANSFER");
        assertThat(reconciliation.matchedTransactionId()).isEqualTo(pairId);
        assertThat(reconciliation.summary()).isEqualTo("Matched as a transfer between your own accounts, 2 days apart.");
        assertThat(reconciliation.evidence()).containsExactly("One payment went out and the other came in",
                "Same amount on both sides", "2 days apart. A match can be up to 4 days apart.");
    }

    @Test
    void reconciliationExplainsATransferMatchedByASharedReference() {
        UUID pairId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.CSV_IMPORT);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        t.setTransfer(true);
        t.setTransferPairId(pairId);
        t.setReconciliationExplanation(java.util.Map.of("type", "TRANSFER", "reason", java.util.Map.of(
                "differentAccount", true, "oppositeDirection", true, "amountDifference", "0.00",
                "dateDifferenceDays", 0L, "dayWindowApplied", 4L, "relationshipIdentifierMatched", false,
                "sharedReference", "111111111111")));
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        var reconciliation = service.explain(userId, txnId).reconciliation();

        assertThat(reconciliation.summary()).contains("same reference");
        assertThat(reconciliation.evidence()).anyMatch(line -> line.contains("ending 1111"));
    }

    @Test
    void reconciliationExplainsARefundMatchedByASharedReference() {
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.CSV_IMPORT);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        t.setRefundOfTransactionId(UUID.randomUUID());
        t.setReconciliationExplanation(java.util.Map.of("type", "REFUND", "reason", java.util.Map.of(
                "sameAccount", true, "dateDifferenceDays", 0L, "refundKeyword", false, "sameMerchant", false,
                "refundAmount", "12.00", "purchaseAmount", "1491.00", "partialRefund", true,
                "sharedReference", "111111111111")));
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        var reconciliation = service.explain(userId, txnId).reconciliation();

        assertThat(reconciliation.summary()).isEqualTo(
                "Matched as a refund of an earlier purchase, based on the same reference on both.");
        assertThat(reconciliation.evidence()).anyMatch(line -> line.equals("Same reference on both sides, ending 1111"));
    }

    @Test
    void reconciliationExplainsAOneSidedOwnAccountTransfer() {
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.CSV_IMPORT);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        t.setTransfer(true);
        t.setReconciliationExplanation(java.util.Map.of("type", "TRANSFER", "reason", java.util.Map.of(
                "rule", "OWN_ACCOUNT_NAME", "direction", "SENDER",
                "nameOnPayment", "ASHA VER", "holderName", "ASHA VERMA")));
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        var reconciliation = service.explain(userId, txnId).reconciliation();

        assertThat(reconciliation.matchedTransactionId()).isNull();
        assertThat(reconciliation.summary()).isEqualTo(
                "Money moved between your own accounts: the sender on this payment is you.");
        assertThat(reconciliation.evidence()).containsExactly(
                "Name on the payment: ASHA VER", "Your account holder name: ASHA VERMA");
    }

    @Test
    void reconciliationExplainsATransferToTheUsersOwnPhoneUpiId() {
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.CSV_IMPORT);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        t.setTransfer(true);
        t.setReconciliationExplanation(java.util.Map.of("type", "TRANSFER", "reason", java.util.Map.of(
                "rule", "OWN_ACCOUNT_PHONE", "direction", "PAYEE", "phoneLast4", "1111")));
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        var reconciliation = service.explain(userId, txnId).reconciliation();

        assertThat(reconciliation.summary()).isEqualTo(
                "Money moved between your own accounts: it was paid to your own UPI ID, your mobile number.");
        assertThat(reconciliation.evidence()).containsExactly("UPI ID on the payment: your mobile number, ending 1111");
    }

    @Test
    void reconciliationExplainsADuplicate_withTheOriginalTransactionId() {
        UUID originalId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.CSV_IMPORT);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.DUPLICATE);
        t.setIsDuplicateOf(originalId);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        var reconciliation = service.explain(userId, txnId).reconciliation();

        assertThat(reconciliation.status()).isEqualTo("DUPLICATE");
        assertThat(reconciliation.matchedTransactionId()).isEqualTo(originalId);
        assertThat(reconciliation.summary()).contains("duplicate");
    }

    /** A row that predates V55 (reconciliation_explanation) has a status but no recorded JSON --
     *  still a real, honest answer, not an error. */
    @Test
    void reconciliationStillAnswers_whenTheExplanationJsonPredatesV55() {
        UUID originalId = UUID.randomUUID();
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.CSV_IMPORT);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.DUPLICATE);
        t.setIsDuplicateOf(originalId);
        // reconciliationExplanation deliberately left null
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        var reconciliation = service.explain(userId, txnId).reconciliation();

        assertThat(reconciliation.status()).isEqualTo("DUPLICATE");
        assertThat(reconciliation.evidence()).isEmpty();
    }

    /** The match block for a payment whose stored reason is {@code pairs}: key, value, key, value. */
    private TransactionExplanationDto.ReconciliationExplanationDto matched(
            Transaction.ReconciliationStatus status, Object... pairs) {
        java.util.Map<String, Object> reason = new java.util.HashMap<>();
        for (int i = 0; i < pairs.length; i += 2) reason.put((String) pairs[i], pairs[i + 1]);
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.CSV_IMPORT);
        t.setReconciliationStatus(status);
        t.setReconciliationExplanation(java.util.Map.of("type", status.name(), "reason", reason));
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));
        return service.explain(userId, txnId).reconciliation();
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "0  | 4 | on the same day | On the same day. A match can be up to 4 days apart.",
            "1  | 4 | 1 day apart     | 1 day apart. A match can be up to 4 days apart.",
            "10 | 10 | 10 days apart  | 10 days apart. A match can be up to 10 days apart.",
            "1  | 1 | 1 day apart     | 1 day apart. A match can be up to 1 day apart.",
            "0  | 0 | on the same day | On the same day"})
    void transferDaysReadAsEnglish(int days, int limit, String inSummary, String line) {
        var match = matched(Transaction.ReconciliationStatus.TRANSFER, "dateDifferenceDays", days, "dayWindowApplied", limit);

        assertThat(match.summary()).isEqualTo("Matched as a transfer between your own accounts, " + inSummary + ".");
        assertThat(match.evidence()).containsExactly(line);
    }

    /** A transfer the customer marked stores no day limit; older rows may lack any of these. */
    @Test
    void transferLeavesOutWhatWasNotStored() {
        var status = Transaction.ReconciliationStatus.TRANSFER;

        assertThat(matched(status, "dateDifferenceDays", 1).evidence()).containsExactly("1 day apart");
        assertThat(matched(status, "oppositeDirection", true).evidence())
                .containsExactly("One payment went out and the other came in");
        assertThat(matched(status, "amountDifference", "0.00").evidence()).containsExactly("Same amount on both sides");

        var noDays = matched(status, "dayWindowApplied", 4, "dateDifferenceDays", null);
        assertThat(noDays.summary()).isEqualTo("Matched as a transfer between your own accounts.");
        assertThat(noDays.evidence()).isEmpty();
    }

    @Test
    void transferSaysHowFarTheAmountsDifferAndWhenBothWentTheSameWay() {
        assertThat(matched(Transaction.ReconciliationStatus.TRANSFER,
                "amountDifference", "1250.50", "oppositeDirection", false).evidence())
                .containsExactly("Both payments went in the same direction", "The amounts differ by ₹1,250.50");
    }

    @Test
    void transferWithASharedReferenceOnTheSameDay() {
        var match = matched(Transaction.ReconciliationStatus.TRANSFER,
                "dateDifferenceDays", 0, "sharedReference", "111111111111");

        assertThat(match.summary()).isEqualTo(
                "Matched as a transfer between your own accounts: both sides carry the same reference, on the same day.");
        assertThat(match.evidence()).containsExactly("On the same day", "Same reference on both sides, ending 1111");
    }

    @Test
    void ownAccountTransferLeavesOutANameOrNumberThatWasNotStored() {
        var status = Transaction.ReconciliationStatus.TRANSFER;

        assertThat(matched(status, "rule", "OWN_ACCOUNT_NAME", "direction", "SENDER", "nameOnPayment", "ASHA VER").evidence())
                .containsExactly("Name on the payment: ASHA VER");
        assertThat(matched(status, "rule", "OWN_ACCOUNT_NAME", "direction", "SENDER", "holderName", "ASHA VERMA").evidence())
                .containsExactly("Your account holder name: ASHA VERMA");
        assertThat(matched(status, "rule", "OWN_ACCOUNT_PHONE", "direction", "PAYEE").evidence()).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"REFUND, refundAmount, partialRefund, Refund amount, refund",
            "REVERSAL, reversalAmount, partialReversal, Reversal amount, reversal"})
    void moneyBackLinesLeaveOutWhatWasNotStored(Transaction.ReconciliationStatus status, String amountKey,
                                                String partialKey, String amountLabel, String word) {
        assertThat(matched(status, amountKey, "500.00", "purchaseAmount", "120000.00", partialKey, true).evidence())
                .containsExactly(amountLabel + ": ₹500", "Original purchase: ₹1,20,000", "This is a partial " + word);
        assertThat(matched(status, amountKey, "99.50").evidence()).containsExactly(amountLabel + ": ₹99.50");
        assertThat(matched(status, "purchaseAmount", "99.50").evidence()).containsExactly("Original purchase: ₹99.50");
        assertThat(matched(status, partialKey, false).evidence()).containsExactly("Full " + word);
        // Without the flag, nothing says whether all of the money came back.
        assertThat(matched(status, "sameMerchant", true).evidence()).isEmpty();
    }

    /** The customer chose the other side themselves, so Fynora matched nothing. */
    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"0 | , on the same day", "1 | , 1 day apart", "45 | , 45 days apart", " | ''"})
    void aTransferTheCustomerMarkedSaysSo(Integer days, String apart) {
        var match = matched(Transaction.ReconciliationStatus.TRANSFER,
                "manuallyMarkedByUser", true, "dateDifferenceDays", days);

        assertThat(match.summary()).isEqualTo("You marked this as a transfer between your own accounts" + apart + ".");
    }

    /** A card's EMI conversion is stored as a reversal although its text has no reversal word. */
    @Test
    void anEmiConversionDoesNotClaimTheWordingMatched() {
        var status = Transaction.ReconciliationStatus.REVERSAL;

        assertThat(matched(status, "emiConversion", true, "reversalKeyword", false).summary()).isEqualTo(
                "Matched as a reversal of an earlier purchase, because your card changed that purchase to EMI.");
        assertThat(matched(status, "reversalKeyword", true, "sameMerchant", true).summary()).isEqualTo(
                "Matched as a reversal of an earlier purchase, based on the wording of this transaction's "
                        + "description and a matching merchant.");
    }

    @Test
    void aRefundOrReversalTheCustomerConfirmedSaysSo() {
        assertThat(matched(Transaction.ReconciliationStatus.REFUND, "evidence", "USER_CONFIRMED", "refundKeyword", true)
                .summary()).isEqualTo("You told us this is a refund of an earlier purchase.");
        assertThat(matched(Transaction.ReconciliationStatus.REVERSAL, "evidence", "USER_CONFIRMED", "reversalKeyword", true)
                .summary()).isEqualTo("You told us this is a reversal of an earlier purchase.");
    }

    /** Matched on the amount and a similar name within a few days, not on the same date and description. */
    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"0 | , on the same day", "1 | , 1 day apart", "3 | , 3 days apart", " | ''"})
    void aGmailReceiptMatchedToABankPaymentDoesNotClaimTheSameDateAndDescription(Integer days, String apart) {
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.GMAIL_IMPORT);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.DUPLICATE);
        t.setIsDuplicateOf(UUID.randomUUID());
        java.util.Map<String, Object> stored = new java.util.HashMap<>();
        stored.put("type", "ACCOUNT_AGGREGATOR_GMAIL_AUTO_EXCLUDE");
        stored.put("daysApart", days);
        t.setReconciliationExplanation(stored);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        assertThat(service.explain(userId, txnId).reconciliation().summary()).isEqualTo(
                "Matched as a duplicate: this Gmail receipt and a bank payment have the same amount and a similar name"
                        + apart + ".");
    }

    @Test
    void investmentLeavesOutAnAmountThatWasNotStored() {
        var status = Transaction.ReconciliationStatus.INVESTMENT_TRANSFER;

        assertThat(matched(status, "amount", "2500.00", "category", "Investments").evidence())
                .containsExactly("Amount: ₹2,500", "Category: Investments");
        assertThat(matched(status, "category", "Investments").evidence()).containsExactly("Category: Investments");
    }

    @Test
    void someoneElsesTransactionIsRejected() {
        Transaction t = transaction(Transaction.DecisionSource.MANUAL, null, Transaction.Source.MANUAL);
        when(transactionRepository.findById(txnId)).thenReturn(Optional.of(t));

        assertThatThrownBy(() -> service.explain(UUID.randomUUID(), txnId))
                .isInstanceOf(ApiException.class);
    }

    @Test
    void aNonexistentTransactionIsNotFound() {
        when(transactionRepository.findById(txnId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.explain(userId, txnId))
                .isInstanceOf(ApiException.class);
    }

    private Transaction transaction(Transaction.DecisionSource decisionSource, UUID ruleId, Transaction.Source source) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", txnId);
        t.setUserId(userId);
        t.setCategoryId(UUID.randomUUID());
        t.setSource(source);
        t.setDecisionSource(decisionSource);
        t.setDecisionRuleId(ruleId);
        return t;
    }
}
