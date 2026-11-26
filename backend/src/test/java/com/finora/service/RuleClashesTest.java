package com.finora.service;

import com.finora.entity.CategoryRule;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static com.finora.entity.CategoryRule.Operator.CONTAINS;
import static com.finora.entity.CategoryRule.Operator.EQUALS;
import static com.finora.entity.CategoryRule.Operator.STARTS_WITH;
import static org.assertj.core.api.Assertions.assertThat;

class RuleClashesTest {

    private static CategoryRule rule(CategoryRule.Field field, CategoryRule.Operator op, String value, String category) {
        CategoryRule r = new CategoryRule();
        ReflectionTestUtils.setField(r, "id", UUID.randomUUID());
        r.setScope(CategoryRule.Scope.GLOBAL);
        r.setField(field);
        r.setOperator(op);
        r.setComparisonValue(value);
        r.setActionType(CategoryRule.ActionType.ASSIGN_CATEGORY);
        r.setActionValue(category);
        return r;
    }

    private static CategoryRule desc(CategoryRule.Operator op, String value, String category) {
        return rule(CategoryRule.Field.DESCRIPTION, op, value, category);
    }

    private static boolean clash(CategoryRule a, CategoryRule b) {
        return RuleClashes.clash(a, b) && RuleClashes.clash(b, a);
    }

    @Test
    void aContainsRuleClashesWithEveryRuleWhoseTextHoldsItsWord() {
        assertThat(clash(desc(CONTAINS, "Amazon", "Shopping"), desc(CONTAINS, " amazon prime", "Entertainment"))).isTrue();
        assertThat(clash(desc(CONTAINS, "amazon", "Shopping"), desc(EQUALS, "AMAZON PAY", "Bills"))).isTrue();
        assertThat(clash(desc(CONTAINS, "amazon", "Shopping"), desc(STARTS_WITH, "amazon", "Bills"))).isTrue();
        // Two unrelated words could both appear in one text, but nothing says they will.
        assertThat(clash(desc(CONTAINS, "amazon", "Shopping"), desc(CONTAINS, "swiggy", "Dining"))).isFalse();
    }

    @Test
    void anchoredRulesClashOnlyWhenOneTextStartsWithTheOther() {
        assertThat(clash(desc(STARTS_WITH, "upi/zomato", "Dining"), desc(STARTS_WITH, "upi/zo", "Food"))).isTrue();
        assertThat(clash(desc(STARTS_WITH, "upi/zo", "Food"), desc(EQUALS, "upi/zomato", "Dining"))).isTrue();
        assertThat(clash(desc(EQUALS, "netflix", "Entertainment"), desc(EQUALS, "netflix", "Bills"))).isTrue();
        assertThat(clash(desc(EQUALS, "netflix", "Entertainment"), desc(EQUALS, "netflix india", "Bills"))).isFalse();
        assertThat(clash(desc(STARTS_WITH, "pos", "Shopping"), desc(EQUALS, "upi pos", "Bills"))).isFalse();
    }

    @Test
    void theSameCategoryAnotherFieldOrAmountsThatCannotBothHoldAreNoClash() {
        assertThat(clash(desc(CONTAINS, "amazon", "Shopping"), desc(CONTAINS, "amazon prime", " shopping"))).isFalse();
        assertThat(clash(desc(CONTAINS, "amazon", "Shopping"),
                rule(CategoryRule.Field.MERCHANT, CONTAINS, "amazon prime", "Entertainment"))).isFalse();
        CategoryRule small = desc(CONTAINS, "amazon", "Shopping");
        small.setAmountMax(new BigDecimal("500"));
        CategoryRule large = desc(CONTAINS, "amazon prime", "Entertainment");
        large.setAmountMin(new BigDecimal("1000"));
        assertThat(clash(small, large)).isFalse();
        large.setAmountMin(new BigDecimal("500"));
        assertThat(clash(small, large)).isTrue();
    }

    @Test
    void aWordOnlyInsideAUpiHandleIsNoCertainOverlapForAGlobalContainsRule() {
        assertThat(clash(desc(CONTAINS, "airtel", "Utilities"), desc(EQUALS, "zepto@airtel", "Groceries"))).isFalse();
        assertThat(clash(desc(CONTAINS, "@airtel", "Utilities"), desc(EQUALS, "zepto@airtel", "Groceries"))).isTrue();
    }

    @Test
    void findsEachPairOnceSaysWhoWinsAndSkipsDisabledAndOtherKinds() {
        CategoryRule first = desc(CONTAINS, "amazon", "Shopping");
        CategoryRule second = desc(CONTAINS, "amazon prime", "Entertainment");
        CategoryRule off = desc(CONTAINS, "amazon fresh", "Groceries");
        off.setEnabled(false);
        CategoryRule tag = desc(CONTAINS, "amazon pay", null);
        tag.setActionType(CategoryRule.ActionType.ADD_TAG);
        List<CategoryRule> rules = new ArrayList<>(List.of(first, second, off, tag));

        var found = RuleClashes.find(rules);

        assertThat(found).containsOnlyKeys(first.getId(), second.getId());
        assertThat(found.get(first.getId())).containsExactly(
                new RuleClashes.Clash(second.getId(), "DESCRIPTION contains \"amazon prime\"", "Entertainment", true));
        assertThat(found.get(second.getId())).containsExactly(
                new RuleClashes.Clash(first.getId(), "DESCRIPTION contains \"amazon\"", "Shopping", false));
    }
}
