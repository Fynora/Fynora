package com.finora.controller;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.SubscriptionExitSurvey;
import com.finora.entity.SubscriptionExitSurvey.EndedReason;
import com.finora.entity.SubscriptionExitSurvey.Provider;
import com.finora.entity.SubscriptionOrder;
import com.finora.entity.User;
import com.finora.repository.PlanRepository;
import com.finora.repository.SubscriptionExitSurveyStore;
import com.finora.repository.SubscriptionOrderRepository;
import com.finora.repository.UserRepository;
import com.finora.service.BillingCalendar;
import com.finora.service.RazorpayWebhookDispatcher;
import com.finora.service.SubscriptionReconciliationSweepService;
import com.finora.service.SubscriptionService;
import com.finora.support.SubscriptionExitSurveyFinder;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A paid plan bought and ended by the billing events themselves, then found by the exit survey. The finder's own tests
 * write the rows by hand; this is what proves those rows look like the ones billing really leaves.
 */
class SubscriptionExitSurveyRealEventsIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate rest;
    @Autowired private UserRepository users;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private SubscriptionOrderRepository orders;
    @Autowired private PlanRepository plans;
    @Autowired private RazorpayWebhookDispatcher razorpay;
    @Autowired private SubscriptionReconciliationSweepService reconciliation;
    @Autowired private SubscriptionExitSurveyFinder finder;
    @Autowired private SubscriptionExitSurveyStore surveys;
    @Autowired private JdbcTemplate jdbc;

    @Value("${app.integrations.revenuecat.webhook-signing-secret}")
    private String webhookSecret;

    private final List<UUID> made = new ArrayList<>();

    @AfterEach
    void cleanUp() {
        for (UUID id : made) {
            jdbc.update("DELETE FROM webhook_events WHERE payload ->> 'app_user_id' = ?", id.toString());
            jdbc.update("DELETE FROM subscription_exit_surveys WHERE user_id = ?", id);
        }
    }

    private User customer() {
        User user = new User();
        user.setEmail("exit-events-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant");
        user.setFullName("Exit Events IT Customer");
        user.setRole("USER");
        user.setPhoneVerified(true);
        user = users.save(user);
        made.add(user.getId());
        subscriptionService.provisionFreeSubscription(user.getId());
        return user;
    }

    private static Instant daysAgo(int days) {
        return Instant.now().minus(Duration.ofDays(days));
    }

    private List<SubscriptionExitSurvey> found(User user) {
        finder.sweep();
        return surveys.findByUserId(user.getId());
    }

    // ---- Google Play, through the signed webhook ----

    private void store(User user, String type, Instant at, Instant expires, String extra) {
        String body = """
                {"event":{"id":"%s","type":"%s","app_user_id":"%s","store":"PLAY_STORE","environment":"PRODUCTION",
                "period_type":"NORMAL","product_id":"plus:monthly","original_transaction_id":"otx-%s",
                "transaction_id":"tx-%s","event_timestamp_ms":%d,"expiration_at_ms":%d%s}}
                """.formatted(UUID.randomUUID(), type, user.getId(), user.getId(), user.getId(), at.toEpochMilli(),
                expires.toEpochMilli(), extra);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("X-RevenueCat-Webhook-Signature", TestHmac.header(body, Instant.now().getEpochSecond(), webhookSecret));
        assertThat(rest.postForEntity("/api/v1/webhooks/revenuecat", new HttpEntity<>(body, headers), String.class)
                .getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    void aStorePlanThatExpired() {
        User user = customer();
        store(user, "INITIAL_PURCHASE", daysAgo(33), daysAgo(3), ",\"price\":1.79");
        assertThat(found(user)).as("still running until the store says it expired").isEmpty();

        store(user, "EXPIRATION", daysAgo(3), daysAgo(3), ",\"expiration_reason\":\"UNSUBSCRIBE\"");

        assertThat(found(user)).singleElement().satisfies(s -> {
            assertThat(s.paidUntil()).isEqualTo(BillingCalendar.dateOf(daysAgo(3)));
            assertThat(s.provider()).isEqualTo(Provider.GOOGLE_PLAY);
            assertThat(s.planCode()).isEqualTo("PLUS");
            assertThat(s.billingCycle()).isEqualTo("MONTHLY");
            assertThat(s.endedReason()).isEqualTo(EndedReason.RENEWAL_TURNED_OFF);
        });
    }

    /** The store sends its own expiry after a refund. One ending, so one question. */
    @Test
    void aStoreRefund_thenItsExpiry_isOneEnding() {
        User user = customer();
        Instant now = Instant.now();
        store(user, "INITIAL_PURCHASE", daysAgo(5), now.plus(Duration.ofDays(25)), ",\"price\":1.79");
        store(user, "CANCELLATION", now, now, ",\"price\":-1.79,\"cancel_reason\":\"CUSTOMER_SUPPORT\"");
        assertThat(found(user)).hasSize(1);

        store(user, "EXPIRATION", now, now, ",\"expiration_reason\":\"CUSTOMER_SUPPORT\"");

        assertThat(found(user)).singleElement().satisfies(s -> assertThat(s.endedReason()).isEqualTo(EndedReason.REFUNDED));
    }

    // ---- Razorpay ----

    private String checkout(User user) {
        String id = "sub_exit_" + UUID.randomUUID();
        SubscriptionOrder order = new SubscriptionOrder();
        order.setUserId(user.getId());
        order.setPlanId(plans.findByCode("PLUS").orElseThrow().getId());
        order.setBillingCycle("MONTHLY");
        order.setRazorpaySubscriptionId(id);
        order.setStatus(SubscriptionOrder.STATUS_PENDING);
        order.setAmount(new BigDecimal("149.00"));
        orders.save(order);
        return id;
    }

    private void razorpay(String type, String id, Instant periodEnd) {
        razorpay.dispatch(type, Map.of("subscription", Map.of("entity",
                Map.of("id", id, "current_end", periodEnd.getEpochSecond()))));
    }

    private void charged(String id, Instant periodEnd) {
        razorpay.dispatch("subscription.charged", Map.of(
                "payment", Map.of("entity", Map.of("id", "pay_exit_" + UUID.randomUUID(), "amount", 14900)),
                "subscription", Map.of("entity", Map.of("id", id, "current_end", periodEnd.getEpochSecond()))));
    }

    @Test
    void aCancelledRazorpayPlan_onceItsPeriodIsOver() {
        User user = customer();
        String id = checkout(user);
        razorpay("subscription.activated", id, daysAgo(4));
        charged(id, daysAgo(4));
        razorpay("subscription.cancelled", id, daysAgo(4));
        assertThat(found(user)).as("access has not been taken away yet").isEmpty();

        reconciliation.sweep();

        assertThat(found(user)).singleElement().satisfies(s -> {
            assertThat(s.paidUntil()).isEqualTo(BillingCalendar.dateOf(daysAgo(4)));
            assertThat(s.provider()).isEqualTo(Provider.RAZORPAY);
            assertThat(s.planCode()).isEqualTo("PLUS");
            assertThat(s.endedReason()).isEqualTo(EndedReason.RENEWAL_TURNED_OFF);
        });
    }

    @Test
    void aRazorpayPlanWhoseRenewalKeptFailing() {
        User user = customer();
        String id = checkout(user);
        razorpay("subscription.activated", id, daysAgo(6));
        charged(id, daysAgo(6));
        razorpay("subscription.pending", id, daysAgo(6));
        assertThat(found(user)).as("Razorpay is still trying").isEmpty();

        razorpay("subscription.halted", id, daysAgo(6));

        assertThat(found(user)).singleElement()
                .satisfies(s -> assertThat(s.endedReason()).isEqualTo(EndedReason.PAYMENT_FAILED));
    }

    /** The mandate was approved but the first charge never came through. */
    @Test
    void aRazorpayPlanThatWasNeverCharged_isNotAPaidEnding() {
        User user = customer();
        String id = checkout(user);
        razorpay("subscription.activated", id, daysAgo(6));
        razorpay("subscription.halted", id, daysAgo(6));

        assertThat(found(user)).isEmpty();
    }
}
