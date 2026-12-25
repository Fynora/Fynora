package com.finora.observability;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Plan;
import com.finora.entity.Subscription;
import com.finora.entity.SubscriptionOrder;
import com.finora.entity.User;
import com.finora.integrations.razorpay.RazorpaySubscriptionGateway;
import com.finora.repository.PlanRepository;
import com.finora.repository.SubscriptionOrderRepository;
import com.finora.repository.SubscriptionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.EmailProvider;
import com.finora.service.RazorpayWebhookDispatcher;
import com.finora.service.RevenueCatWebhookDispatcher;
import com.finora.service.SubscriptionService;
import io.sentry.Sentry;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.doThrow;

/**
 * A payment event that is handled without an error but leaves a customer charged for nothing, or
 * still being charged, tells the owner. Nothing retries these, and each used to be one log line
 * saying a person must act.
 */
class PaymentProblemReachesSentryIT extends AbstractIntegrationTest {

    private static final FakeSentry SENTRY = new FakeSentry();

    @DynamicPropertySource
    static void sentry(DynamicPropertyRegistry registry) {
        registry.add("sentry.dsn", SENTRY::dsn);
        registry.add("sentry.environment", () -> "production");
    }

    @MockitoBean private RazorpaySubscriptionGateway gateway;
    @MockitoBean private EmailProvider emailProvider;
    @Autowired private RazorpayWebhookDispatcher razorpay;
    @Autowired private RevenueCatWebhookDispatcher revenueCat;
    @Autowired private UserRepository users;
    @Autowired private PlanRepository plans;
    @Autowired private SubscriptionRepository subscriptions;
    @Autowired private SubscriptionOrderRepository orders;
    @Autowired private SubscriptionService subscriptionService;

    @BeforeEach
    void clear() {
        Sentry.flush(5_000);
        SENTRY.clear();
    }

    @AfterAll
    static void switchSentryOffAgain() {
        Sentry.close();
        SENTRY.close();
    }

    private static List<String> reported() {
        Sentry.flush(5_000);
        return SENTRY.events();
    }

    private User customer() {
        User user = new User();
        user.setEmail("payment-problem-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant");
        user.setFullName("Asha Verma");
        user.setRole("USER");
        user.setPhoneVerified(true);
        user = users.save(user);
        subscriptionService.provisionFreeSubscription(user.getId());
        return user;
    }

    private String order(User user, String status) {
        Plan plan = plans.findByCode("PLUS").orElseThrow();
        SubscriptionOrder order = new SubscriptionOrder();
        order.setUserId(user.getId());
        order.setPlanId(plan.getId());
        order.setBillingCycle("MONTHLY");
        order.setRazorpaySubscriptionId("sub_test_" + UUID.randomUUID());
        order.setStatus(status);
        order.setAmount(new BigDecimal("249.00"));
        return orders.save(order).getRazorpaySubscriptionId();
    }

    private void activated(String razorpaySubscriptionId) {
        razorpay.dispatch("subscription.activated", Map.of("subscription", Map.of("entity",
                Map.of("id", razorpaySubscriptionId, "current_end", 1893456000L)))); // synthetic-ok: fixture epoch second
    }

    private void onRazorpayAlready(User user) {
        Subscription current = subscriptions.findActiveOrTrial(user.getId()).orElseThrow();
        current.setPaymentProvider("RAZORPAY");
        current.setRazorpaySubscriptionId("sub_old_" + UUID.randomUUID());
        subscriptions.save(current);
    }

    private static void assertOneReportWithoutCustomerData(User user, String about) {
        List<String> events = reported();
        assertThat(events).hasSize(1);
        assertThat(events.get(0)).contains(about).doesNotContain("Asha").doesNotContain(user.getEmail())
                .doesNotContain(user.getId().toString()).doesNotContain("sub_test_").doesNotContain("sub_old_");
    }

    @Test
    void anUpgradeThatCouldNotStopTheOldSubscription() {
        User user = customer();
        onRazorpayAlready(user);
        doThrow(new IllegalStateException("Razorpay cancelSubscription failed for Asha."))
                .when(gateway).cancelSubscription(any(), anyBoolean());

        activated(order(user, SubscriptionOrder.STATUS_PENDING));

        assertOneReportWithoutCustomerData(user, "may be charged twice");
    }

    @Test
    void aPaymentForAnOrderAlreadyCancelled() {
        User user = customer();

        activated(order(user, SubscriptionOrder.STATUS_ABANDONED));

        assertOneReportWithoutCustomerData(user, "paid after cancelling the order");
    }

    @Test
    void aPaymentFromASuspendedAccount() {
        User user = customer();
        String subscription = order(user, SubscriptionOrder.STATUS_PENDING);
        user.setStatus(User.STATUS_SUSPENDED);
        users.save(user);

        activated(subscription);

        assertOneReportWithoutCustomerData(user, "suspended or deactivated account");
    }

    @Test
    void aStorePurchaseByACustomerRazorpayAlreadyCharges() {
        User user = customer();
        onRazorpayAlready(user);

        revenueCat.dispatch("INITIAL_PURCHASE", Map.of("app_user_id", user.getId().toString(),
                "product_id", "plus:monthly", "store", "PLAY_STORE", "original_transaction_id", "GPA.test-1"));

        assertOneReportWithoutCustomerData(user, "store purchase");
    }

    @Test
    void aStorePurchaseOfAProductFynoraDoesNotKnow() {
        User user = customer();

        revenueCat.dispatch("INITIAL_PURCHASE", Map.of("app_user_id", user.getId().toString(),
                "product_id", "no-such-product", "store", "PLAY_STORE", "original_transaction_id", "GPA.test-2"));

        assertOneReportWithoutCustomerData(user, "store purchase");
    }

    /** Two customers hit by the same problem are two pieces of work, so neither hides the other. */
    @Test
    void theSameProblemForASecondCustomerIsReportedToo() {
        activated(order(customer(), SubscriptionOrder.STATUS_ABANDONED));
        activated(order(customer(), SubscriptionOrder.STATUS_ABANDONED));

        assertThat(reported()).hasSize(2);
    }

    @Test
    void anOrdinaryPurchaseReportsNothing() {
        User user = customer();

        activated(order(user, SubscriptionOrder.STATUS_PENDING));

        assertThat(reported()).isEmpty();
    }
}
