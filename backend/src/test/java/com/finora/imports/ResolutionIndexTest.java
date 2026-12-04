package com.finora.imports;

import com.finora.entity.Transaction;
import com.finora.service.UserMerchantCategoryResolutionService.SavedCategory;
import com.finora.util.PayeeJoins;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class ResolutionIndexTest {

    private static final String MAIN = "upi:main@okbank";
    private static final String OTHER = "upi:other@okbank";

    @Test
    void addingServiceTags_keepsTheJoins_soAJoinedSpellingStillFindsTheMainsSavedCategory() {
        PayeeJoins joins = PayeeJoins.NONE.with(OTHER, MAIN);
        ResolutionIndex index = new ResolutionIndex(
                Map.of(Transaction.Type.EXPENSE, Map.of(MAIN, new SavedCategory("Groceries", true))), joins);

        ResolutionIndex withTags = index.withServiceTags(Map.of("upi:cook@okbank", "Household help"));

        assertThat(withTags.savedFor(OTHER, Transaction.Type.EXPENSE))
                .contains(new SavedCategory("Groceries", true));
        assertThat(withTags.serviceTagCategory("upi:cook@okbank")).contains("Household help");
    }
}
