package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.CategoryRule;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.CategoryRuleRepository;
import com.finora.repository.UserRepository;
import com.finora.service.CategorizationService;
import com.finora.service.CategorizationService.Suggestion;
import com.finora.util.CounterpartyTyping;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A service tag decides the category of the person's money-out payments, ahead of what the payee
 * learned (spec §5.6, Sid 2026-12-03: "tag always wins"). Synthetic payee and reference only.
 */
class PersonServiceTagCategorizationIT extends AbstractIntegrationTest {

    private static final String NARRATION = "UPI-SAMPLE COOK-samplecook@ybl-REF100000000001";

    @Autowired private CategorizationService categorization;
    @Autowired private PeopleService people;
    @Autowired private UserRepository userRepository;
    @Autowired private CategoryRuleRepository ruleRepository;
    @Autowired private com.finora.service.RuleEngineService rules;
    @Autowired private com.finora.service.UserMerchantCategoryResolutionService resolutions;
    @Autowired private com.finora.repository.UserCounterpartyAnswerRepository answers;

    private UUID userId;
    private String key;

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("service-tag-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Service Tag User");
        userId = userRepository.save(u).getId();
        key = CounterpartyTyping.of(NARRATION).key();
        assertThat(key).isEqualTo("vpa:samplecook");
    }

    /** The user filed the payee's money out as Dining three times: more than any one tag could
     *  outvote. Each choice is learned and pinned for its direction, as TransactionService does. */
    private void learnedDiningThreeTimes() {
        UUID dining = categorization.resolveOrCreateCategory(userId, "Dining").getId();
        for (int i = 0; i < 3; i++) {
            categorization.learn(userId, NARRATION, dining);
            resolutions.pin(userId, key, Transaction.Type.EXPENSE, dining);
        }
        assertThat(live(Transaction.Type.EXPENSE).category()).isEqualTo("Dining");
    }

    private void tag(PersonRelationship r) {
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(key, null, r, null));
    }

    private Suggestion live(Transaction.Type direction) {
        return categorization.suggest(userId, NARRATION, new BigDecimal("500.00"), null, direction);
    }

    private Suggestion staged(boolean withIndex) {
        return staged(withIndex, Transaction.Type.EXPENSE);
    }

    private Suggestion staged(boolean withIndex, Transaction.Type direction) {
        return categorization.suggestReadOnly(rules.ruleSet(userId), userId, NARRATION,
                new BigDecimal("500.00"), null, null, direction,
                withIndex ? categorization.resolutionIndexFor(userId) : null);
    }

    @Test
    void aCookTagBeatsWhatThePayeeLearned() {
        learnedDiningThreeTimes();
        tag(PersonRelationship.COOK);

        Suggestion s = live(Transaction.Type.EXPENSE);
        assertThat(s.category()).isEqualTo("Household help");
        assertThat(s.decisionSource()).isEqualTo(Transaction.DecisionSource.LEARNED_PATTERN);
        assertThat(s.confidence()).isEqualTo(100);
    }

    @Test
    void importStagingFollowsTheTagWithAndWithoutTheIndex() {
        learnedDiningThreeTimes();
        tag(PersonRelationship.LANDLORD);

        assertThat(staged(true).category()).isEqualTo("Rent");
        assertThat(staged(false).category()).isEqualTo("Rent");
    }

    /** Money in is not the tag's, and not what was taught for money out either: what the user
     *  taught is kept per payee with no direction, so for a person only the choice saved for money
     *  in counts. A caller that gives no direction still gets the learned category. */
    @Test
    void moneyInIsNotDecidedByTheTagNorByWhatWasTaughtForMoneyOut() {
        learnedDiningThreeTimes();
        tag(PersonRelationship.COOK);

        assertThat(live(Transaction.Type.INCOME).category()).isEqualTo(CategorizationService.P2P_CATEGORY);
        assertThat(staged(true, Transaction.Type.INCOME).category()).isEqualTo(CategorizationService.P2P_CATEGORY);
        assertThat(staged(false, Transaction.Type.INCOME).category()).isEqualTo(CategorizationService.P2P_CATEGORY);
        assertThat(live(null).category()).isEqualTo("Dining");
    }

    /** Learned with no saved choice beside it: money out keeps the learned category, money in does not. */
    @Test
    void learnedWithNoSavedChoiceStillFilesMoneyOutOnly() {
        UUID dining = categorization.resolveOrCreateCategory(userId, "Dining").getId();
        categorization.learn(userId, NARRATION, dining);

        assertThat(live(Transaction.Type.EXPENSE).category()).isEqualTo("Dining");
        assertThat(staged(true).category()).isEqualTo("Dining");
        assertThat(live(Transaction.Type.INCOME).category()).isEqualTo(CategorizationService.P2P_CATEGORY);
        assertThat(staged(true, Transaction.Type.INCOME).category()).isEqualTo(CategorizationService.P2P_CATEGORY);
    }

    /** Tagged as the cook, then the customer said the payee is a business: the tag no longer files
     *  their money out, live, at staging, or at import confirm (all read the same tag map). */
    @Test
    void aPayeeTheCustomerCalledABusinessIsNotFiledByTheTag() {
        learnedDiningThreeTimes();
        tag(PersonRelationship.COOK);
        assertThat(live(Transaction.Type.EXPENSE).category()).isEqualTo("Household help");
        com.finora.entity.UserCounterpartyAnswer answer = new com.finora.entity.UserCounterpartyAnswer();
        answer.setUserId(userId);
        answer.setCounterpartyKey(key);
        answer.setCounterpartyType(com.finora.util.CounterpartyType.BUSINESS);
        answers.save(answer);

        assertThat(live(Transaction.Type.EXPENSE).category()).isEqualTo("Dining");
        assertThat(staged(true).category()).isEqualTo("Dining");
        assertThat(staged(false).category()).isEqualTo("Dining");
    }

    /** A narration that reads as a business on the tagged key (a merchant collection id) is not the
     *  person's pay either, unless the customer said the payee is a person. */
    @Test
    void aPaymentWhoseNarrationReadsAsABusinessIsNotFiledByTheTag() {
        String shop = "UPI-SUNIL VERMA-payu@sample-REF22";
        String shopKey = CounterpartyTyping.of(shop).key();
        assertThat(CounterpartyTyping.of(shop).type()).isEqualTo(com.finora.util.CounterpartyType.BUSINESS);
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(shopKey, null, PersonRelationship.COOK, null));

        assertThat(categorization.suggest(userId, shop, new BigDecimal("500.00"), null, Transaction.Type.EXPENSE).category())
                .isNotEqualTo("Household help");
        assertThat(categorization.suggestReadOnly(rules.ruleSet(userId), userId, shop, new BigDecimal("500.00"), null,
                null, Transaction.Type.EXPENSE, categorization.resolutionIndexFor(userId)).category())
                .isNotEqualTo("Household help");

        com.finora.entity.UserCounterpartyAnswer person = new com.finora.entity.UserCounterpartyAnswer();
        person.setUserId(userId);
        person.setCounterpartyKey(shopKey);
        person.setCounterpartyType(com.finora.util.CounterpartyType.PERSON);
        answers.save(person);
        assertThat(categorization.suggest(userId, shop, new BigDecimal("500.00"), null, Transaction.Type.EXPENSE).category())
                .isEqualTo("Household help");
    }

    /** The customer said the payee is a business (as on a small shop paid to a personal UPI id): its
     *  rows are typed BUSINESS, so its money in keeps the learned category, as a shop's refund does. */
    @Test
    void moneyInFromAPayeeTheCustomerCalledABusinessKeepsTheLearnedCategory() {
        UUID groceries = categorization.resolveOrCreateCategory(userId, "Groceries").getId();
        categorization.learn(userId, NARRATION, groceries);
        com.finora.entity.UserCounterpartyAnswer answer = new com.finora.entity.UserCounterpartyAnswer();
        answer.setUserId(userId);
        answer.setCounterpartyKey(key);
        answer.setCounterpartyType(com.finora.util.CounterpartyType.BUSINESS);
        answers.save(answer);

        assertThat(live(Transaction.Type.INCOME).category()).isEqualTo("Groceries");
        assertThat(staged(true, Transaction.Type.INCOME).category()).isEqualTo("Groceries");
        assertThat(staged(false, Transaction.Type.INCOME).category()).isEqualTo("Groceries");
    }

    /** A choice the user made for the person's money in is what their money in gets. */
    @Test
    void moneyInGetsTheChoiceMadeForMoneyIn() {
        learnedDiningThreeTimes();
        UUID refunds = categorization.resolveOrCreateCategory(userId, "Refunds").getId();
        resolutions.pin(userId, key, Transaction.Type.INCOME, refunds);

        assertThat(live(Transaction.Type.INCOME).category()).isEqualTo("Refunds");
        assertThat(staged(true, Transaction.Type.INCOME).category()).isEqualTo("Refunds");
        assertThat(live(Transaction.Type.EXPENSE).category()).isEqualTo("Dining");
    }

    @Test
    void aTagThatIsNotAServiceDecidesNothing() {
        learnedDiningThreeTimes();
        tag(PersonRelationship.FRIEND);

        assertThat(live(Transaction.Type.EXPENSE).category()).isEqualTo("Dining");
        assertThat(staged(true).category()).isEqualTo("Dining");
    }

    @Test
    void removingTheTagGivesThePayeeBackItsLearnedCategory() {
        learnedDiningThreeTimes();
        tag(PersonRelationship.COOK);
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(key, null, null, true));

        assertThat(live(Transaction.Type.EXPENSE).category()).isEqualTo("Dining");
    }

    @Test
    void aRuleTheCustomerWroteStillWins() {
        tag(PersonRelationship.COOK);
        CategoryRule r = new CategoryRule();
        r.setUserId(userId);
        r.setScope(CategoryRule.Scope.USER);
        r.setField(CategoryRule.Field.DESCRIPTION);
        r.setOperator(CategoryRule.Operator.CONTAINS);
        r.setComparisonValue("SAMPLE COOK");
        r.setActionType(CategoryRule.ActionType.ASSIGN_CATEGORY);
        r.setActionValue("Groceries");
        r.setPriority(100);
        r.setEnabled(true);
        ruleRepository.save(r);

        assertThat(live(Transaction.Type.EXPENSE).category()).isEqualTo("Groceries");
        assertThat(staged(true).category()).isEqualTo("Groceries");
    }

    /** Sid 2026-12-03, "tag always wins": over Fynora's built-in rules too; only the customer's own
     *  rules come first. Global rules are shared by every test, so this one is removed afterwards. */
    @Test
    void aTagBeatsABuiltInRule() {
        tag(PersonRelationship.COOK);
        CategoryRule r = new CategoryRule();
        r.setScope(CategoryRule.Scope.GLOBAL);
        r.setField(CategoryRule.Field.DESCRIPTION);
        r.setOperator(CategoryRule.Operator.CONTAINS);
        r.setComparisonValue("SAMPLE COOK");
        r.setActionType(CategoryRule.ActionType.ASSIGN_CATEGORY);
        r.setActionValue("Groceries");
        r.setPriority(100);
        r.setEnabled(true);
        CategoryRule saved = ruleRepository.save(r);
        try {
            assertThat(live(Transaction.Type.EXPENSE).category()).isEqualTo("Household help");
            assertThat(staged(true).category()).isEqualTo("Household help");
            // Money in is not the tag's: the built-in rule still decides it.
            assertThat(live(Transaction.Type.INCOME).category()).isEqualTo("Groceries");
        } finally {
            ruleRepository.delete(saved);
        }
    }

    @Test
    void anotherPayeeIsUntouched() {
        tag(PersonRelationship.COOK);
        String other = "UPI-SAMPLE PAL-samplepal@ybl-REF100000000002";
        assertThat(categorization.suggest(userId, other, new BigDecimal("500.00"), null, Transaction.Type.EXPENSE)
                .category()).isNotEqualTo("Household help");
    }

    @Autowired private com.finora.repository.PayeeJoinRepository joinRepository;

    /** Payee joins (#2710): a tag saved before two spellings were joined decides the other spelling's
     *  payments too, live and at import, as People shows one person with one tag. */
    @Test
    void aTagSetBeforeAJoinFilesTheOtherSpelling() {
        tag(PersonRelationship.COOK);
        String other = "UPI-SAMPLE COOK-samplecook2@ybl-REF100000000003";
        String otherKey = CounterpartyTyping.of(other).key();
        assertThat(otherKey).isEqualTo("vpa:samplecook2");
        joinRepository.save(new com.finora.entity.PayeeJoin(userId, otherKey, key, null));

        assertThat(categorization.suggest(userId, other, new BigDecimal("500.00"), null, Transaction.Type.EXPENSE)
                .category()).isEqualTo("Household help");
        assertThat(categorization.suggestReadOnly(rules.ruleSet(userId), userId, other, new BigDecimal("500.00"),
                null, null, Transaction.Type.EXPENSE, categorization.resolutionIndexFor(userId)).category())
                .isEqualTo("Household help");
    }
}
