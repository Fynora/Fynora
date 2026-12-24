package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Payment;
import com.finora.entity.Plan;
import com.finora.entity.Subscription;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.integrations.razorpay.RazorpaySubscriptionDto;
import com.finora.integrations.razorpay.RazorpaySubscriptionGateway;
import com.finora.repository.PaymentRepository;
import com.finora.repository.PlanRepository;
import com.finora.repository.SubscriptionRepository;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** The customer's Cancel button while Razorpay is still retrying a failed renewal. */
class CancelAfterFailedRenewalIT extends AbstractIntegrationTest {

    @Autowired private BillingCheckoutService checkoutService;
    @Autowired private UserRepository userRepository;
    @Autowired private SubscriptionRepository subscriptionRepository;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private PlanRepository planRepository;
    @Autowired private PaymentRepository paymentRepository;

    @MockitoBean private RazorpaySubscriptionGateway gateway;

    private Subscription pastDue(String provider, String razorpayState) {
        User user = new User();
        user.setEmail("cancel-past-due-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant");
        user.setFullName("Past Due Cancel IT User");
        user.setRole("USER");
        user.setPhoneVerified(true);
        user = userRepository.save(user);
        subscriptionService.provisionFreeSubscription(user.getId());
        Subscription subscription = subscriptionRepository.findActiveOrTrial(user.getId()).orElseThrow();
        subscription.setPlanId(planRepository.findByCode("PLUS").orElseThrow().getId());
        subscription.setStatus(Subscription.STATUS_PAST_DUE);
        subscription.setBillingCycle("MONTHLY");
        subscription.setPaymentProvider(provider);
        subscription.setRenewalDate(BillingCalendar.today().minusDays(1));
        // Left from a cancellation that never took effect: must not follow the row to its next plan.
        subscription.setCancellationDispatchedAt(Instant.now());
        if ("RAZORPAY".equals(provider)) {
            String id = "sub_past_due_" + UUID.randomUUID();
            subscription.setRazorpaySubscriptionId(id);
            when(gateway.fetchSubscription(id)).thenReturn(new RazorpaySubscriptionDto(id, razorpayState));
        }
        subscription = subscriptionRepository.save(subscription);

        Payment retrying = new Payment();
        retrying.setUserId(user.getId());
        retrying.setSubscriptionId(subscription.getId());
        retrying.setProvider(provider);
        retrying.setStatus(Payment.STATUS_PENDING);
        retrying.setAmount(BigDecimal.ZERO);
        retrying.setCurrency("INR");
        paymentRepository.save(retrying);
        return subscription;
    }

    private void assertOnFree(Subscription before) {
        Subscription after = subscriptionRepository.findById(before.getId()).orElseThrow();
        Plan plan = planRepository.findById(after.getPlanId()).orElseThrow();
        assertThat(plan.getCode()).isEqualTo("FREE");
        assertThat(after.getStatus()).isEqualTo(Subscription.STATUS_ACTIVE);
        assertThat(after.isAutoRenew()).isTrue();
        assertThat(after.getRazorpaySubscriptionId()).isNull();
        assertThat(after.getPaymentProvider()).isNull();
        assertThat(after.getBillingCycle()).isNull();
        assertThat(after.getCancellationDispatchedAt()).isNull();
        assertThat(paymentRepository.findBySubscriptionIdOrderByCreatedAtDesc(before.getId()))
                .extracting(Payment::getStatus).containsExactly(Payment.STATUS_FAILED);
        // What the page reads next.
        assertThat(checkoutService.mySubscription(before.getUserId()).planCode()).isEqualTo("FREE");
    }

    private void assertUntouched(Subscription before) {
        Subscription after = subscriptionRepository.findById(before.getId()).orElseThrow();
        assertThat(after.getStatus()).isEqualTo(Subscription.STATUS_PAST_DUE);
        assertThat(after.getPlanId()).isEqualTo(before.getPlanId());
        assertThat(after.getRazorpaySubscriptionId()).isEqualTo(before.getRazorpaySubscriptionId());
        assertThat(paymentRepository.findBySubscriptionIdOrderByCreatedAtDesc(before.getId()))
                .extracting(Payment::getStatus).containsExactly(Payment.STATUS_PENDING);
    }

    @ParameterizedTest
    @ValueSource(strings = {"pending", "halted"})
    void stopsRazorpayAtOnceAndMovesToFree(String state) {
        Subscription subscription = pastDue("RAZORPAY", state);
        checkoutService.cancel(subscription.getUserId());
        verify(gateway).cancelSubscription(subscription.getRazorpaySubscriptionId(), false);
        assertOnFree(subscription);
    }

    @ParameterizedTest
    @ValueSource(strings = {"cancelled", "completed", "expired"})
    void movesToFreeWithoutAskingAgainWhenRazorpayHasAlreadyEndedIt(String state) {
        Subscription subscription = pastDue("RAZORPAY", state);
        checkoutService.cancel(subscription.getUserId());
        verify(gateway, never()).cancelSubscription(any(), anyBoolean());
        assertOnFree(subscription);
    }

    @Test
    void changesNothingWhenRazorpayRefuses() {
        Subscription subscription = pastDue("RAZORPAY", "pending");
        doThrow(new IllegalStateException("refused")).when(gateway).cancelSubscription(any(), anyBoolean());
        ApiException e = catchThrowableOfType(ApiException.class, () -> checkoutService.cancel(subscription.getUserId()));
        assertThat(e.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertUntouched(subscription);
    }

    @Test
    void keepsAPeriodThatHasJustBeenPaidFor() {
        Subscription subscription = pastDue("RAZORPAY", "active");
        ApiException e = catchThrowableOfType(ApiException.class, () -> checkoutService.cancel(subscription.getUserId()));
        assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT);
        verify(gateway, never()).cancelSubscription(any(), anyBoolean());
        assertUntouched(subscription);
    }

    @Test
    void leavesAStoreSubscriptionToTheStore() {
        Subscription subscription = pastDue("REVENUECAT", null);
        ApiException e = catchThrowableOfType(ApiException.class, () -> checkoutService.cancel(subscription.getUserId()));
        assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertUntouched(subscription);
    }
}
