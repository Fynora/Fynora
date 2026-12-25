package com.finora.sealedpass;

import com.finora.entity.User;
import com.finora.service.FeatureFlagService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.Locale;
import java.util.Set;

/**
 * Who has the sealed pass: everyone while the switch is on. While it is off, only the accounts named in
 * {@code app.sealed-pass.test-account-ids}, so that a store's reviewer can use what customers cannot see yet.
 *
 * <p>A named account must also be marked as one of our own (users.internal_account). A customer's id put in
 * the setting by mistake then does nothing, and passes made for a review stay out of the admin totals.
 */
@Component
class SealedPassAccess {

    private final FeatureFlagService flags;
    /** Lower case, compared as text: a mistyped id matches nobody and cannot stop the server starting. */
    private final Set<String> testAccountIds;

    SealedPassAccess(FeatureFlagService flags, @Value("${app.sealed-pass.test-account-ids:}") String testAccountIds) {
        this.flags = flags;
        this.testAccountIds = StringUtils.commaDelimitedListToSet(
                StringUtils.trimAllWhitespace(testAccountIds).toLowerCase(Locale.ROOT));
    }

    boolean onFor(User user) {
        return flags.isEnabled(SealedPass.FLAG)
                || user.isInternalAccount() && testAccountIds.contains(user.getId().toString());
    }
}
