package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Plan;
import com.finora.entity.Subscription;
import com.finora.entity.User;
import com.finora.integrations.razorpay.RazorpaySubscriptionGateway;
import com.finora.repository.PlanRepository;
import com.finora.repository.SubscriptionRepository;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

class SubscriptionCancellationDispatchSweepServiceIT extends AbstractIntegrationTest {

    @Autowired private SubscriptionCancellationDispatchSweepService sweepService;
    @Autowired private BillingCheckoutService checkoutService;
    @Autowired private UserRepository userRepository;
    @Autowired private SubscriptionRepository subscriptionRepository;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private PlanRepository planRepository;

    @MockitoBean private RazorpaySubscriptionGateway gateway;

    private User createUser() {
        User user = new User();
        user.setEmail("cancel-dispatch-sweep-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant");
        user.setFullName("Cancellation Dispatch Sweep IT User");
        user.setRole("USER");
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    private Subscription cancelledLocallyNotYetDispatched(User user, LocalDate renewalDate) {
        subscriptionService.provisionFreeSubscription(user.getId());
        Plan premium = planRepository.findByCode("PREMIUM").orElseThrow();
        Subscription subscription = subscriptionRepository.findActiveOrTrial(user.getId()).orElseThrow();
        subscription.setPlanId(premium.getId());
        subscription.setStatus(Subscription.STATUS_ACTIVE);
        subscription.setRazorpaySubscriptionId("sub_dispatch_" + UUID.randomUUID());
        subscription.setPaymentProvider("RAZORPAY");
        subscription.setAutoRenew(false);
        subscription.setRenewalDate(renewalDate);
        return subscriptionRepository.save(subscription);
    }

    /** An offer checkout (V297) whose regular billing has not started yet: Razorpay still reports it
     *  "authenticated", and refuses cancel_at_cycle_end=true for it, so it must be cancelled now. */
    @Test
    void anOfferSubscriptionNotYetBillingIsCancelledImmediatelyNotAtCycleEnd() {
        User user = createUser();
        Subscription subscription = cancelledLocallyNotYetDispatched(user, BillingCalendar.today().plusDays(2));
        org.mockito.Mockito.when(gateway.fetchSubscription(subscription.getRazorpaySubscriptionId()))
                .thenReturn(new com.finora.integrations.razorpay.RazorpaySubscriptionDto(
                        subscription.getRazorpaySubscriptionId(), "authenticated"));

        sweepService.sweep();

        verify(gateway).cancelSubscription(eq(subscription.getRazorpaySubscriptionId()), eq(false));
        verify(gateway, never()).cancelSubscription(eq(subscription.getRazorpaySubscriptionId()), eq(true));
        Subscription reloaded = subscriptionRepository.findById(subscription.getId()).orElseThrow();
        assertThat(reloaded.getCancellationDispatchedAt()).isNotNull();
        // Still Plus until the paid-for period ends; the reconciliation sweep downgrades after it.
        assertThat(reloaded.getRenewalDate()).isEqualTo(BillingCalendar.today().plusDays(2));
    }

    @Test
    void anActiveSubscriptionIsStillCancelledAtCycleEnd() {
        User user = createUser();
        Subscription subscription = cancelledLocallyNotYetDispatched(user, BillingCalendar.today().plusDays(2));
        org.mockito.Mockito.when(gateway.fetchSubscription(subscription.getRazorpaySubscriptionId()))
                .thenReturn(new com.finora.integrations.razorpay.RazorpaySubscriptionDto(
                        subscription.getRazorpaySubscriptionId(), "active"));

        sweepService.sweep();

        verify(gateway).cancelSubscription(eq(subscription.getRazorpaySubscriptionId()), eq(true));
    }

    @Test
    void dispatchesTheRealCancellationWhenWithinTheBufferWindow() {
        User user = createUser();
        Subscription subscription = cancelledLocallyNotYetDispatched(user, BillingCalendar.today().plusDays(2));

        int dispatched = sweepService.sweep();

        assertThat(dispatched).isGreaterThanOrEqualTo(1);
        verify(gateway).cancelSubscription(eq(subscription.getRazorpaySubscriptionId()), eq(true));
        Subscription reloaded = subscriptionRepository.findById(subscription.getId()).orElseThrow();
        assertThat(reloaded.getCancellationDispatchedAt()).isNotNull();
    }

    @Test
    void leavesASubscriptionAloneWhenOutsideTheBufferWindow() {
        User user = createUser();
        Subscription subscription = cancelledLocallyNotYetDispatched(user, BillingCalendar.today().plusDays(10));

        sweepService.sweep();

        verify(gateway, never()).cancelSubscription(eq(subscription.getRazorpaySubscriptionId()), org.mockito.ArgumentMatchers.anyBoolean());
        Subscription reloaded = subscriptionRepository.findById(subscription.getId()).orElseThrow();
        assertThat(reloaded.getCancellationDispatchedAt()).isNull();
    }

    @Test
    void isIdempotentOnASecondRunOverTheSameRow() {
        User user = createUser();
        Subscription subscription = cancelledLocallyNotYetDispatched(user, BillingCalendar.today().plusDays(1));

        sweepService.sweep();
        int secondRunDispatched = sweepService.sweep();

        assertThat(secondRunDispatched).isZero();
        verify(gateway).cancelSubscription(eq(subscription.getRazorpaySubscriptionId()), eq(true)); // exactly once total
    }

    @Test
    void oneSubscriptionsGatewayFailureDoesNotBlockDispatchingTheRest() {
        User failing = createUser();
        Subscription failingSubscription = cancelledLocallyNotYetDispatched(failing, BillingCalendar.today().plusDays(1));
        User succeeding = createUser();
        Subscription succeedingSubscription = cancelledLocallyNotYetDispatched(succeeding, BillingCalendar.today().plusDays(1));

        doThrow(new RuntimeException("Razorpay unreachable"))
                .when(gateway).cancelSubscription(eq(failingSubscription.getRazorpaySubscriptionId()), eq(true));

        int dispatched = sweepService.sweep();

        assertThat(dispatched).isEqualTo(1);
        Subscription reloadedSucceeding = subscriptionRepository.findById(succeedingSubscription.getId()).orElseThrow();
        assertThat(reloadedSucceeding.getCancellationDispatchedAt()).isNotNull();
        Subscription reloadedFailing = subscriptionRepository.findById(failingSubscription.getId()).orElseThrow();
        assertThat(reloadedFailing.getCancellationDispatchedAt()).isNull(); // left for the next sweep to retry
    }

    /** The whole late cancellation, through the call the customer's button makes. */
    private Subscription cancelledByTheCustomer(LocalDate renewalDate) {
        User user = createUser();
        Subscription subscription = cancelledLocallyNotYetDispatched(user, renewalDate);
        subscription.setAutoRenew(true);
        subscriptionRepository.save(subscription);
        checkoutService.cancel(user.getId());
        return subscriptionRepository.findById(subscription.getId()).orElseThrow();
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(ints = {0, 1})
    void aCancellationADayOrLessBeforeTheRenewalGoesToRazorpayWithoutWaitingForTheSweep(int daysAhead) {
        Subscription cancelled = cancelledByTheCustomer(BillingCalendar.today().plusDays(daysAhead));

        verify(gateway).cancelSubscription(eq(cancelled.getRazorpaySubscriptionId()), eq(true));
        assertThat(cancelled.isAutoRenew()).isFalse();
        assertThat(cancelled.getCancellationDispatchedAt()).isNotNull();
    }

    @Test
    void anEarlierCancellationStaysUndoableUntilTheSweep() {
        Subscription cancelled = cancelledByTheCustomer(BillingCalendar.today().plusDays(2));

        verify(gateway, never()).cancelSubscription(eq(cancelled.getRazorpaySubscriptionId()), org.mockito.ArgumentMatchers.anyBoolean());
        assertThat(cancelled.isAutoRenew()).isFalse();
        assertThat(cancelled.getCancellationDispatchedAt()).isNull();
    }

    @Test
    void aLateCancellationRazorpayDoesNotAcceptIsStillSavedAndTheSweepSendsIt() {
        doThrow(new RuntimeException("Razorpay unreachable")).doNothing()
                .when(gateway).cancelSubscription(org.mockito.ArgumentMatchers.anyString(), eq(true));

        Subscription cancelled = cancelledByTheCustomer(BillingCalendar.today());
        assertThat(cancelled.isAutoRenew()).isFalse();
        assertThat(cancelled.getCancellationDispatchedAt()).isNull();

        sweepService.sweep();
        assertThat(subscriptionRepository.findById(cancelled.getId()).orElseThrow().getCancellationDispatchedAt()).isNotNull();
    }
}
