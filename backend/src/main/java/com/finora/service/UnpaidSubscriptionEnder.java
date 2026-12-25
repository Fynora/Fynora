package com.finora.service;

import com.finora.entity.Payment;
import com.finora.entity.Plan;
import com.finora.entity.Subscription;
import com.finora.entity.SubscriptionEvent;
import com.finora.repository.PaymentRepository;
import com.finora.repository.PlanRepository;
import com.finora.repository.SubscriptionEventRepository;
import com.finora.repository.SubscriptionRepository;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.Map;

/**
 * Moves a Razorpay subscription whose renewal was never paid to Free. There are two ways to get
 * here: Razorpay gave up retrying ({@link RazorpayWebhookDispatcher#handleHalted}), or the customer
 * cancelled while it was still trying ({@link BillingCheckoutService#cancel}). Both must leave the
 * same row behind, so the change lives here once.
 *
 * <p>Changes only this application's records. Stopping Razorpay is the caller's job.
 */
@Component
public class UnpaidSubscriptionEnder {

    private final SubscriptionRepository subscriptionRepository;
    private final PaymentRepository paymentRepository;
    private final PlanRepository planRepository;
    private final SubscriptionEventRepository subscriptionEventRepository;

    public UnpaidSubscriptionEnder(SubscriptionRepository subscriptionRepository, PaymentRepository paymentRepository,
                                   PlanRepository planRepository, SubscriptionEventRepository subscriptionEventRepository) {
        this.subscriptionRepository = subscriptionRepository;
        this.paymentRepository = paymentRepository;
        this.planRepository = planRepository;
        this.subscriptionEventRepository = subscriptionEventRepository;
    }

    /** Runs in the caller's transaction, on a row read inside it.
     *  @param reason stored on the SUBSCRIPTION_CANCELLED event */
    @Transactional(propagation = Propagation.MANDATORY)
    public void moveToFree(Subscription subscription, String reason) {
        // The retries are over, so an attempt still marked PENDING will never succeed now.
        paymentRepository.findBySubscriptionIdOrderByCreatedAtDesc(subscription.getId()).stream()
                .filter(p -> Payment.STATUS_PENDING.equals(p.getStatus()))
                .forEach(p -> { p.setStatus(Payment.STATUS_FAILED); paymentRepository.save(p); });

        Plan free = planRepository.findByCode("FREE")
                .orElseThrow(() -> new IllegalStateException("FREE plan missing -- V99 seed data not applied"));
        subscription.setPlanId(free.getId());
        subscription.setBillingCycle(null);
        subscription.setRazorpaySubscriptionId(null);
        subscription.setPaymentProvider(null);
        subscription.setAutoRenew(true);
        subscription.setCancellationDispatchedAt(null);
        subscription.setStatus(Subscription.STATUS_ACTIVE);
        subscriptionRepository.save(subscription);

        SubscriptionEvent event = new SubscriptionEvent();
        event.setSubscriptionId(subscription.getId());
        event.setEventType(SubscriptionEvent.SUBSCRIPTION_CANCELLED);
        event.setMetadata(Map.of("reason", reason));
        subscriptionEventRepository.save(event);
    }
}
