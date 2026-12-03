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

    /** The payee has learned Personal Transfer three times: more than any one tag could outvote. */
    private void learnedPersonalTransferThreeTimes() {
        UUID personal = categorization.resolveOrCreateCategory(userId, "Personal Transfer").getId();
        for (int i = 0; i < 3; i++) categorization.learn(userId, NARRATION, personal);
        assertThat(live(Transaction.Type.EXPENSE).category()).isEqualTo("Personal Transfer");
    }

    private void tag(PersonRelationship r) {
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(key, null, r, null));
    }

    private Suggestion live(Transaction.Type direction) {
        return categorization.suggest(userId, NARRATION, new BigDecimal("500.00"), null, direction);
    }

    private Suggestion staged(boolean withIndex) {
        return categorization.suggestReadOnly(rules.ruleSet(userId), userId, NARRATION,
                new BigDecimal("500.00"), null, null, Transaction.Type.EXPENSE,
                withIndex ? categorization.resolutionIndexFor(userId) : null);
    }

    @Test
    void aCookTagBeatsWhatThePayeeLearned() {
        learnedPersonalTransferThreeTimes();
        tag(PersonRelationship.COOK);

        Suggestion s = live(Transaction.Type.EXPENSE);
        assertThat(s.category()).isEqualTo("Household help");
        assertThat(s.decisionSource()).isEqualTo(Transaction.DecisionSource.LEARNED_PATTERN);
        assertThat(s.confidence()).isEqualTo(100);
    }

    @Test
    void importStagingFollowsTheTagWithAndWithoutTheIndex() {
        learnedPersonalTransferThreeTimes();
        tag(PersonRelationship.LANDLORD);

        assertThat(staged(true).category()).isEqualTo("Rent");
        assertThat(staged(false).category()).isEqualTo("Rent");
    }

    @Test
    void moneyInIsNotDecidedByTheTag() {
        learnedPersonalTransferThreeTimes();
        tag(PersonRelationship.COOK);

        assertThat(live(Transaction.Type.INCOME).category()).isEqualTo("Personal Transfer");
        assertThat(live(null).category()).isEqualTo("Personal Transfer");
    }

    @Test
    void aTagThatIsNotAServiceDecidesNothing() {
        learnedPersonalTransferThreeTimes();
        tag(PersonRelationship.FRIEND);

        assertThat(live(Transaction.Type.EXPENSE).category()).isEqualTo("Personal Transfer");
        assertThat(staged(true).category()).isEqualTo("Personal Transfer");
    }

    @Test
    void removingTheTagGivesThePayeeBackItsLearnedCategory() {
        learnedPersonalTransferThreeTimes();
        tag(PersonRelationship.COOK);
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(key, null, null, true));

        assertThat(live(Transaction.Type.EXPENSE).category()).isEqualTo("Personal Transfer");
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
