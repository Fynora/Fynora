package com.finora.support;

import com.finora.entity.Plan;
import com.finora.entity.Subscription;
import com.finora.entity.User;
import com.finora.repository.PlanRepository;
import com.finora.repository.SubscriptionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.BillingCalendar;
import com.finora.service.SubscriptionService;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Customers in the states billing leaves them in, for the exit survey tests. Rows are written the way the webhook
 * handlers write them; every one belongs to a user made here, and {@link #removeAll} takes them out again because the
 * integration tests share one database.
 */
class SubscriptionExitSurveyTestData {

    private final UserRepository users;
    private final SubscriptionRepository subscriptions;
    private final SubscriptionService subscriptionService;
    private final PlanRepository plans;
    private final JdbcTemplate jdbc;
    private final List<UUID> madeUsers = new ArrayList<>();

    SubscriptionExitSurveyTestData(UserRepository users, SubscriptionRepository subscriptions,
                                   SubscriptionService subscriptionService, PlanRepository plans, JdbcTemplate jdbc) {
        this.users = users;
        this.subscriptions = subscriptions;
        this.subscriptionService = subscriptionService;
        this.plans = plans;
        this.jdbc = jdbc;
    }

    static LocalDate daysAgo(int days) {
        return BillingCalendar.today().minusDays(days);
    }

    private static OffsetDateTime at(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }

    static Instant ago(int days) {
        return Instant.now().minus(Duration.ofDays(days));
    }

    User customer() {
        User user = new User();
        user.setEmail("exit-survey-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant");
        user.setFullName("Exit Survey IT Customer");
        user.setRole("USER");
        user.setPhoneVerified(true);
        user = users.save(user);
        madeUsers.add(user.getId());
        subscriptionService.provisionFreeSubscription(user.getId());
        return user;
    }

    Subscription subscription(UUID userId) {
        return subscriptions.findByUserIdOrderByCreatedAtDesc(userId).get(0);
    }

    Plan plan(String code) {
        return plans.findByCode(code).orElseThrow();
    }

    /** The row as it stands after a paid plan ended: back on Free, no provider, the paid-until date left behind. */
    void ended(UUID userId, LocalDate paidUntil) {
        Subscription s = subscription(userId);
        s.setPlanId(plan("FREE").getId());
        s.setStatus(Subscription.STATUS_ACTIVE);
        s.setPaymentProvider(null);
        s.setBillingCycle(null);
        s.setRenewalDate(paidUntil);
        subscriptions.save(s);
    }

    /** The row while a paid plan is running. */
    void running(UUID userId, String provider, String status, LocalDate paidUntil) {
        Subscription s = subscription(userId);
        s.setPlanId(plan("PLUS").getId());
        s.setStatus(status);
        s.setPaymentProvider(provider);
        s.setBillingCycle("MONTHLY");
        s.setRenewalDate(paidUntil);
        subscriptions.save(s);
    }

    void razorpayPayment(UUID userId, String status, String amount, int daysAgo) {
        jdbc.update("INSERT INTO payments (user_id, subscription_id, plan_id, billing_cycle, amount, currency, status, "
                        + "created_at) VALUES (?, ?, ?, 'MONTHLY', ?::numeric, 'INR', ?, ?)",
                userId, subscription(userId).getId(), plan("PLUS").getId(), amount, status, at(ago(daysAgo)));
    }

    void completedCheckout(UUID userId, int daysAgo) {
        jdbc.update("INSERT INTO subscription_orders (user_id, plan_id, billing_cycle, status, amount, completed_at) "
                + "VALUES (?, ?, 'MONTHLY', 'COMPLETED', 149, ?)", userId, plan("PLUS").getId(), at(ago(daysAgo)));
    }

    void storeEvent(UUID userId, String type, int daysAgo, String extraJson) {
        jdbc.update("INSERT INTO webhook_events (event_id, provider, event_type, payload, status, processed_at) "
                        + "VALUES (?, 'REVENUECAT', ?, ?::jsonb, 'PROCESSED', now())",
                UUID.randomUUID().toString(), type,
                "{\"app_user_id\":\"" + userId + "\",\"event_timestamp_ms\":" + ago(daysAgo).toEpochMilli() + "," + extraJson + "}");
    }

    static String purchase(String store, String periodType, String environment, String price) {
        return "\"store\":\"" + store + "\",\"period_type\":\"" + periodType + "\",\"environment\":\"" + environment
                + "\",\"price\":" + price + ",\"transaction_id\":\"txn-1\",\"product_id\":\"plus:monthly\"";
    }

    void logged(UUID userId, String eventType, String metadataJson, int daysAgo) {
        jdbc.update("INSERT INTO subscription_events (subscription_id, event_type, metadata, created_at) "
                + "VALUES (?, ?, ?::jsonb, ?)", subscription(userId).getId(), eventType, metadataJson, at(ago(daysAgo)));
    }

    void removeAll() {
        for (UUID id : madeUsers) {
            jdbc.update("DELETE FROM webhook_events WHERE payload ->> 'app_user_id' = ?", id.toString());
            jdbc.update("DELETE FROM subscription_exit_surveys WHERE user_id = ?", id);
            jdbc.update("DELETE FROM payments WHERE user_id = ?", id);
            jdbc.update("DELETE FROM subscription_orders WHERE user_id = ?", id);
            jdbc.update("DELETE FROM subscription_events WHERE subscription_id IN (SELECT id FROM subscriptions WHERE user_id = ?)", id);
            jdbc.update("DELETE FROM subscriptions WHERE user_id = ?", id);
        }
        madeUsers.clear();
    }
}
