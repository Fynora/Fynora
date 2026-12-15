package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.FeatureEntitlement;
import com.finora.entity.Plan;
import com.finora.entity.Subscription;
import com.finora.entity.User;
import com.finora.repository.PlanRepository;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A paused (or past-due) paid subscription is not active, so it gives no paid features. It used to
 * give nothing at all: with no ACTIVE/TRIAL row the effective plan was null, which failed closed on
 * every feature, including the ones the Free plan has (Ask Fyn, V205). Pausing Plus left a customer
 * with less than a Free customer. Every customer now keeps the Free plan's features at least.
 * Checked against the real seeded plan rows.
 */
class PausedSubscriptionKeepsFreeFeaturesIT extends AbstractIntegrationTest {

    @Autowired private UserRepository userRepository;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private EntitlementService entitlementService;
    @Autowired private PlanRepository planRepository;
    @Autowired private JdbcTemplate jdbc;

    private UUID newUser(String label) {
        User user = new User();
        user.setEmail("paused-free-floor-" + label + "-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Paused Free Floor IT User");
        user.setPhoneVerified(true);
        return userRepository.save(user).getId();
    }

    private UUID customerOnPlus(String status) {
        UUID userId = newUser("plus");
        subscriptionService.provisionFreeSubscription(userId);
        Plan plus = planRepository.findByCode("PLUS").orElseThrow();
        jdbc.update("UPDATE subscriptions SET plan_id = ?, status = ? WHERE user_id = ?", plus.getId(), status, userId);
        return userId;
    }

    @Test
    void aPausedPlusSubscriber_keepsFreeFeatures_butNotPlusOnes() {
        UUID userId = customerOnPlus(Subscription.STATUS_PAUSED);

        assertThat(entitlementService.planCodeFor(userId)).isEqualTo("FREE");
        assertThat(entitlementService.hasEntitlement(userId, FeatureEntitlement.FYN_CHAT)).isTrue();
        assertThat(entitlementService.hasEntitlement(userId, FeatureEntitlement.UNLIMITED_ACCOUNTS)).isFalse();
        assertThat(entitlementService.hasEntitlement(userId, FeatureEntitlement.ADVANCED_REPORTS)).isFalse();
        var dto = entitlementService.entitlementsFor(userId);
        assertThat(dto.planCode()).isEqualTo("FREE");
        assertThat(dto.features()).containsEntry(FeatureEntitlement.FYN_CHAT, true);
    }

    @Test
    void aPastDuePlusSubscriber_keepsAtLeastFreeFeatures() {
        UUID userId = customerOnPlus(Subscription.STATUS_PAST_DUE);

        assertThat(entitlementService.hasEntitlement(userId, FeatureEntitlement.FYN_CHAT)).isTrue();
    }

    @Test
    void anActivePlusSubscriber_isUnchanged() {
        UUID userId = customerOnPlus(Subscription.STATUS_ACTIVE);

        assertThat(entitlementService.planCodeFor(userId)).isEqualTo("PLUS");
        assertThat(entitlementService.hasEntitlement(userId, FeatureEntitlement.UNLIMITED_ACCOUNTS)).isTrue();
    }

    @Test
    void anAccountWithNoSubscriptionAtAll_stillGetsNothing() {
        UUID userId = newUser("none");

        assertThat(entitlementService.planCodeFor(userId)).isNull();
        assertThat(entitlementService.hasEntitlement(userId, FeatureEntitlement.FYN_CHAT)).isFalse();
    }
}
