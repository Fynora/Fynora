package com.finora.util;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class DefaultCategoriesTest {

    @Test
    void aDefaultNameIsFoundInItsSeededSpelling_whateverItsCaseOrSpacing() {
        assertThat(DefaultCategories.canonical("Groceries")).contains("Groceries");
        assertThat(DefaultCategories.canonical("  groceries ")).contains("Groceries");
        assertThat(DefaultCategories.canonical("GIFTS & DONATIONS")).contains("Gifts & Donations");
    }

    @Test
    void aNameAUserMadeThemselves_isNotADefault() {
        assertThat(DefaultCategories.canonical("Quick Bites")).isEmpty();
        assertThat(DefaultCategories.canonical("Grocery")).as("a near miss is not a match").isEmpty();
        assertThat(DefaultCategories.canonical("")).isEmpty();
        assertThat(DefaultCategories.canonical(null)).isEmpty();
    }

    @Test
    void everyNameTheEngineCanSuggestOnItsOwn_isADefault() {
        // The fixed answers in CategorizationService's waterfall. A built-in answer outside the
        // default list would create that category in every account it reached.
        assertThat(DefaultCategories.canonical(com.finora.service.CategorizationService.P2P_CATEGORY)).isPresent();
        assertThat(DefaultCategories.canonical("Other")).isPresent();
        assertThat(DefaultCategories.canonical("Investments")).isPresent();
        assertThat(DefaultCategories.iconAndColor()).hasSize(29);
    }

    @Test
    void householdHelp_isADefault() {
        // A relationship tag (Cook, Maid, ...) files into it, so it must exist in every account.
        assertThat(DefaultCategories.canonical("household help")).contains("Household help");
    }

    /** Written out, so that a changed look fails here: V403 gave existing accounts these same 29. */
    @Test
    void eachDefaultHasItsOwnLook() {
        assertThat(DefaultCategories.iconAndColor().entrySet().stream()
                .map(e -> e.getKey() + "/" + String.join("/", e.getValue())))
                .containsExactly(
                        "Salary/briefcase/olive",
                        "Interest & Cashback/coins/indigo",
                        "Rent/home/purple",
                        "Household help/spray-can/sky",
                        "Groceries/shopping-basket/green",
                        "Dining/utensils/orange",
                        "Transport/car-front/blue",
                        "Utilities/zap/teal",
                        "Shopping/shopping-bag/pink",
                        "Health/heart-pulse/red",
                        "Personal Care/scissors/rose",
                        "Entertainment/clapperboard/magenta",
                        "Investments/sprout/forest",
                        "Fees/Interest/percent/slate",
                        "Transfer/arrow-left-right/gray",
                        "Friend Repayment/heart-handshake/teal",
                        "Personal Transfer/users/sky",
                        "Loan EMI/landmark/brown",
                        "Insurance/shield/navy",
                        "Education/graduation-cap/indigo",
                        "Subscriptions/tv/yellow",
                        "Travel/plane/sky",
                        "Gifts & Donations/gift/rose",
                        "Pets/paw-print/brown",
                        "Home & Furnishing/sofa/yellow",
                        "Taxes/receipt/slate",
                        "Cash Withdrawal/banknote/forest",
                        "Business Expenses/building-2/navy",
                        "Other/tag/gray")
                .doesNotHaveDuplicates();
        assertThat(DefaultCategories.iconAndColor().values().stream().map(look -> String.join("/", look)))
                .as("no two look the same").doesNotHaveDuplicates();
    }
}
