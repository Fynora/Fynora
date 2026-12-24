package com.finora.service;

import com.finora.dto.BillingDtos.CheckoutResponseDto;
import com.finora.dto.BillingDtos.MySubscriptionDto;
import com.finora.dto.BillingDtos.PendingOrderDto;
import com.finora.dto.BillingDtos.PendingPlanChangeDto;
import com.finora.entity.BillingOffer;
import com.finora.entity.BillingPrice;
import com.finora.entity.Plan;
import com.finora.entity.PlanChange;
import com.finora.entity.Subscription;
import com.finora.entity.SubscriptionOrder;
import com.finora.exception.ApiException;
import com.finora.integrations.razorpay.RazorpayProperties;
import com.finora.integrations.razorpay.RazorpaySubscriptionDto;
import com.finora.integrations.razorpay.RazorpaySubscriptionGateway;
import com.finora.repository.BillingPriceRepository;
import com.finora.repository.PlanChangeRepository;
import com.finora.repository.PlanRepository;
import com.finora.repository.SubscriptionOrderRepository;
import com.finora.repository.SubscriptionRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Subscription billing V1 (design spec §6.1). Initiates a Razorpay Subscription checkout — never
 * activates anything itself. Activation happens only from a verified webhook
 * (see {@code RazorpayWebhookDispatcher}, Task 7), never from this call's own return value.
 *
 * <h2>Gateway calls run with no transaction open</h2>
 * {@code checkout()}, {@code pause()}, {@code resume()}, and now {@code changePlan()}'s two
 * branches ({@code upgradeToNewSubscription}'s {@code createSubscription} call,
 * {@code scheduleDowngrade}'s {@code updateSubscription} call) each make one synchronous,
 * blocking Razorpay HTTP call. Same BH-016/BH-047 failure mode {@code
 * SubscriptionCancellationDispatchSweepService} and {@code AccountPurgeSweepService.purgeOne}
 * already document: a pooled DB connection must never sit checked out for the duration of an
 * external round-trip. Each of those three methods reads/validates with no transaction open,
 * calls the gateway with no transaction open, then persists the resulting state in its own short
 * {@link TransactionTemplate}-scoped block afterward, re-fetching the row fresh inside that block
 * rather than reusing the object read before the gateway call -- the gateway call has already
 * taken irreversible effect on Razorpay's side by then, so this is not re-validating eligibility
 * (too late for that), only recording the real external state onto the latest row without a
 * stale-object optimistic-lock failure clobbering an unrelated concurrent update.
 */
@Service
public class BillingCheckoutService {

    private static final Logger log = LoggerFactory.getLogger(BillingCheckoutService.class);

    private static final java.time.format.DateTimeFormatter PAUSE_DATE =
            java.time.format.DateTimeFormatter.ofPattern("d MMM yyyy", java.util.Locale.ENGLISH);

    private final PlanRepository planRepository;
    private final BillingPriceRepository billingPriceRepository;
    private final SubscriptionOrderRepository subscriptionOrderRepository;
    private final SubscriptionRepository subscriptionRepository;
    private final PlanChangeRepository planChangeRepository;
    private final RazorpaySubscriptionGateway gateway;
    private final RazorpayProperties properties;
    private final TransactionTemplate transactionTemplate;
    private final BillingOfferService billingOfferService;
    private final com.finora.repository.ReferralGrantRepository referralGrantRepository;
    private final SubscriptionCancellationDispatchSweepService cancellationDispatch;
    private final UnpaidSubscriptionEnder unpaidSubscriptionEnder;

    public BillingCheckoutService(PlanRepository planRepository, BillingPriceRepository billingPriceRepository,
                                   SubscriptionOrderRepository subscriptionOrderRepository,
                                   SubscriptionRepository subscriptionRepository,
                                   PlanChangeRepository planChangeRepository,
                                   RazorpaySubscriptionGateway gateway, RazorpayProperties properties,
                                   TransactionTemplate transactionTemplate,
                                   BillingOfferService billingOfferService,
                                   com.finora.repository.ReferralGrantRepository referralGrantRepository,
                                   SubscriptionCancellationDispatchSweepService cancellationDispatch,
                                   UnpaidSubscriptionEnder unpaidSubscriptionEnder) {
        this.unpaidSubscriptionEnder = unpaidSubscriptionEnder;
        this.cancellationDispatch = cancellationDispatch;
        this.billingOfferService = billingOfferService;
        this.referralGrantRepository = referralGrantRepository;
        this.planRepository = planRepository;
        this.billingPriceRepository = billingPriceRepository;
        this.subscriptionOrderRepository = subscriptionOrderRepository;
        this.subscriptionRepository = subscriptionRepository;
        this.planChangeRepository = planChangeRepository;
        this.gateway = gateway;
        this.properties = properties;
        this.transactionTemplate = transactionTemplate;
    }

    public CheckoutResponseDto checkout(UUID userId, String planCode, String billingCycle) {
        if (!gateway.isConfigured()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Payments aren't available right now.");
        }

        // Guard against a second live Razorpay subscription: this table holds exactly one row per
        // user (see Subscription's class doc / idx_subscriptions_one_active_per_user), so any row
        // already carrying a razorpaySubscriptionId means a Razorpay mandate already exists for this
        // user, in some state (ACTIVE, PAST_DUE mid-retry, or CANCELLED-but-not-yet-swept). Checking
        // out again here would create a SECOND Razorpay subscription that this application would
        // never reference again the moment the next activation webhook overwrites this single row --
        // an orphaned subscription still billing the user on Razorpay's side with nothing in Fynora
        // pointing at it. Upgrading/downgrading an existing paid subscription is Plan 2's
        // change-plan endpoint, which handles the cancel-old/activate-new sequencing safely; this
        // endpoint is for a user's first paid subscription only. findActiveOrTrial() is deliberately
        // NOT used here -- it would miss a PAST_DUE subscription, which still has a live mandate.
        // Provider PRESENCE, not status -- deliberately (design spec §2.1, invariant 7). A
        // cancelled-but-not-yet-swept Razorpay subscription (status=CANCELLED, payment_provider
        // still stamped by handleCancelled) still has real paid access per V1's own decision;
        // narrowing this to "status is ACTIVE" would let a second mandate start during that
        // legitimate window. Generalized from razorpaySubscriptionId to payment_provider so a
        // RevenueCat-owned row is caught here too, not just a Razorpay one.
        subscriptionRepository.findByUserIdOrderByCreatedAtDesc(userId).stream().findFirst()
                .filter(s -> s.getPaymentProvider() != null && !"ADMIN_GRANT".equals(s.getPaymentProvider()))
                .ifPresent(s -> {
                    throw new ApiException(HttpStatus.CONFLICT,
                            "You already have a subscription. Cancel it before starting a new one.");
                });

        Plan plan = planRepository.findByCode(planCode)
                .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "We couldn't find that plan. Choose one of the plans shown."));
        BillingPrice price = billingPriceRepository.findByPlanIdAndBillingCycleAndActiveTrue(plan.getId(), billingCycle)
                .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST,
                        "We couldn't find that plan. Choose one of the plans shown."));
        if (price.getRazorpayPlanId() == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
                    "This plan can't be bought right now. Please contact support.");
        }

        // A live billing offer (V297) changes what the first period costs. Read once, here, so the
        // resume check, the Razorpay request and the order row all describe the same offer.
        Instant now = Instant.now();
        BillingOffer offer = billingOfferService.liveOffer(plan.getId(), billingCycle, now).orElse(null);
        String offerCode = offer != null ? offer.getCode() : null;

        refuseIfPendingOrderIsPaid(userId);
        CheckoutResponseDto resumable = resumableOrderOrGuard(userId, plan.getId(), billingCycle, offerCode);
        if (resumable != null) {
            return resumable;
        }

        // No transaction open across this call -- see class doc. The duplicate-active-subscription
        // guard above is not re-checked after this: forming a real Razorpay mandate for this same
        // user during this call's own round-trip would need a *different*, already-completed
        // checkout to activate via webhook in that window, not something this refactor newly
        // exposes -- that guard was never serialized against this method by DB locking either way.
        Map<String, String> notes = new java.util.HashMap<>(
                Map.of("fynoraUserId", userId.toString(), "planCode", planCode, "billingCycle", billingCycle));
        RazorpaySubscriptionDto razorpaySubscription;
        if (offer == null) {
            razorpaySubscription = gateway.createSubscription(price.getRazorpayPlanId(), billingCycle, notes);
        } else {
            notes.put("offerCode", offer.getCode());
            // The offer price is collected as an upfront amount in the authorisation payment, and
            // the first plan charge moves one period out -- so the customer pays the offer price
            // now and the regular price from the next period. The period is counted from now, not
            // from when the customer authorises, because start_at is fixed at creation; a customer
            // who opens checkout and pays days later gets a shorter first period.
            razorpaySubscription = gateway.createSubscriptionWithFirstPeriod(price.getRazorpayPlanId(), billingCycle,
                    notes, new RazorpaySubscriptionGateway.FirstPeriod(
                            offer.getFirstPeriodPrice().movePointRight(2).longValueExact(),
                            firstPeriodLabel(offer, billingCycle),
                            BillingOfferService.regularBillingStart(now, billingCycle),
                            offer.getEndsAt()));
        }

        return transactionTemplate.execute(status -> {
            // Re-check resumableOrderOrGuard here too: the gateway round-trip above widened the
            // double-submit window this guard exists to close. If a concurrent request already won
            // (inserted its own pending order for this user), the Razorpay subscription just created
            // above is simply never referenced by any local row -- harmless, per
            // cancelPendingOrder's own doc: an unauthorized Razorpay subscription never charges.
            CheckoutResponseDto stillResumable = resumableOrderOrGuard(userId, plan.getId(), billingCycle, offerCode);
            if (stillResumable != null) {
                return stillResumable;
            }

            SubscriptionOrder order = new SubscriptionOrder();
            order.setUserId(userId);
            order.setPlanId(plan.getId());
            order.setBillingCycle(billingCycle);
            order.setRazorpaySubscriptionId(razorpaySubscription.id());
            order.setStatus(SubscriptionOrder.STATUS_PENDING);
            order.setAmount(offer != null ? offer.getFirstPeriodPrice() : price.getPrice());
            order.setOfferCode(offerCode);
            subscriptionOrderRepository.save(order);

            return new CheckoutResponseDto(razorpaySubscription.id(), properties.getKeyId());
        });
    }

    /** The upfront amount's name, which Razorpay shows at checkout and on its own invoice. */
    static String firstPeriodLabel(BillingOffer offer, String billingCycle) {
        return offer.getLabel() + (BillingPrice.CYCLE_YEARLY.equals(billingCycle) ? " - first year" : " - first month");
    }

    /** Does not normally call Razorpay -- design spec at docs/superpowers/specs/
     *  2026-09-08-billing-auto-renew-resume-design.md. Razorpay has no API to undo a dispatched
     *  cancel_at_cycle_end=true call, so calling it here would make resume() impossible. The real
     *  Razorpay call is deferred to {@link SubscriptionCancellationDispatchSweepService}, which
     *  fires it once the subscription is close enough to its renewal date that resume no longer
     *  needs to remain possible.
     *
     *  <p>The exception is a cancellation made so late that the hourly sweep could run after the
     *  renewal: that one is sent straight away, once it is saved.
     *
     *  <p>A subscription whose renewal payment failed ends at once instead, see
     *  {@link #cancelUnpaid}: there is no paid period left to keep. */
    public void cancel(UUID userId) {
        Subscription unpaid = subscriptionRepository.findActiveOrTrial(userId).isPresent() ? null
                : subscriptionRepository.findFirstByUserIdAndStatusOrderByCreatedAtDesc(userId, Subscription.STATUS_PAST_DUE)
                        .orElse(null);
        if (unpaid != null) {
            cancelUnpaid(unpaid);
            return;
        }
        Subscription cancelled = transactionTemplate.execute(status -> {
            Subscription subscription = subscriptionRepository.findActiveOrTrial(userId)
                    .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "You don't have an active subscription."));
            if (subscription.getRazorpaySubscriptionId() == null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "You don't have a paid subscription to cancel.");
            }
            subscription.setAutoRenew(false);
            subscriptionRepository.save(subscription);
            return subscription;
        });
        cancellationDispatch.dispatchNowIfRenewalIsClose(cancelled.getId(), cancelled.getRenewalDate());
    }

    /** Razorpay's states for a subscription that can take no further payment. */
    private static final java.util.Set<String> ENDED_STATES = java.util.Set.of("cancelled", "completed", "expired");

    /**
     * Product decision (2026-12-24): a customer whose renewal payment failed may cancel. Razorpay
     * stops trying and the customer moves to Free straight away.
     *
     * <p>Razorpay goes first, and nothing changes here unless it agrees: telling someone they are
     * cancelled while it keeps charging them is the one outcome this must never have. If the local
     * change then fails, Razorpay's own subscription.cancelled webhook still ends the plan.
     */
    private void cancelUnpaid(Subscription unpaid) {
        UUID subscriptionId = unpaid.getId();
        String razorpayId = unpaid.getRazorpaySubscriptionId();
        if (razorpayId == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "This subscription can't be cancelled here.");
        }
        String state;
        try {
            RazorpaySubscriptionDto current = gateway.fetchSubscription(razorpayId);
            state = current == null ? null : current.status();
            // "active" means a retry has just been paid and its webhook is on the way. Cancelling now
            // would take away the period the customer has that moment paid for.
            if (!"active".equals(state) && (state == null || !ENDED_STATES.contains(state))) {
                gateway.cancelSubscription(razorpayId, false);
            }
        } catch (RuntimeException e) {
            log.error("Could not cancel past-due subscription {} with Razorpay, so it was left as it is.", subscriptionId, e);
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
                    "We couldn't confirm the cancellation with Razorpay. Please try again in a minute.");
        }
        if ("active".equals(state)) {
            throw new ApiException(HttpStatus.CONFLICT,
                    "Your payment has just gone through, so nothing was cancelled. Please wait a few minutes, then cancel if you still want to.");
        }
        try {
            moveToFree(subscriptionId, razorpayId);
        } catch (org.springframework.dao.OptimisticLockingFailureException e) {
            // Razorpay's webhook for this same cancellation saved the row first. Read it again.
            moveToFree(subscriptionId, razorpayId);
        }
    }

    private void moveToFree(UUID subscriptionId, String razorpayId) {
        transactionTemplate.executeWithoutResult(status -> subscriptionRepository.findById(subscriptionId)
                // A webhook may have ended it already, during the calls above.
                .filter(fresh -> razorpayId.equals(fresh.getRazorpaySubscriptionId()))
                .ifPresent(fresh -> unpaidSubscriptionEnder.moveToFree(fresh, "USER_INITIATED")));
    }

    /** Product decision (2026-09-08): pause halts billing AND premium access immediately -- the
     *  status leaves {@code findActiveOrTrial}'s ACTIVE/TRIAL set the moment this saves, so
     *  {@code EntitlementService.hasEntitlement} denies every paid feature on the very next request
     *  with no extra gating code needed. planId/billingCycle/razorpaySubscriptionId are left
     *  untouched so {@link #resume} needs no new checkout. Requires {@code autoRenew} still true --
     *  pausing a subscription already scheduled to cancel at cycle end is a combination Razorpay's
     *  API behavior for is undocumented, so this blocks it rather than guessing. */
    public void pause(UUID userId) {
        Subscription subscription = subscriptionRepository.findActiveOrTrial(userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "You don't have an active subscription."));
        if (subscription.getRazorpaySubscriptionId() == null || !"RAZORPAY".equals(subscription.getPaymentProvider())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "This subscription can't be paused here.");
        }
        if (!subscription.isAutoRenew()) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "Your subscription is set to end. Turn auto-renewal back on first if you want to pause it.");
        }
        UUID subscriptionId = subscription.getId();

        // An offer checkout (V297) stays in Razorpay's "authenticated" state until its first regular
        // charge. Razorpay's pause API docs: pausing an authenticated subscription moves it to
        // "cancelled", not paused -- the customer would lose the mandate while this app showed them
        // paused, and resume would then fail. Only an active subscription can be paused.
        var current = gateway.fetchSubscription(subscription.getRazorpaySubscriptionId());
        if (current != null && !"active".equals(current.status())) {
            String from = subscription.getRenewalDate() != null
                    ? " from " + subscription.getRenewalDate().format(PAUSE_DATE) : "";
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "You can pause once your regular billing starts" + from + ". You can cancel instead.");
        }

        gateway.pauseSubscription(subscription.getRazorpaySubscriptionId());

        transactionTemplate.executeWithoutResult(status -> {
            Subscription fresh = subscriptionRepository.findById(subscriptionId).orElseThrow(() -> {
                // Razorpay has already paused this subscription by this point -- if the row is
                // gone (only reachable via a concurrent AccountPurgeSweepService.purgeOne hard
                // delete racing this call), local state can no longer be made to reflect that real
                // external change. Logged loudly rather than silently swallowed: an ordinary 404
                // here would look like nothing happened, when in fact billing state has diverged.
                log.error("Subscription {} vanished between reading it and recording pauseSubscription's "
                        + "result -- Razorpay subscription {} is now paused with no local row to reflect it.",
                        subscriptionId, subscription.getRazorpaySubscriptionId());
                return new ApiException(HttpStatus.NOT_FOUND, "You don't have an active subscription.");
            });
            fresh.setStatus(Subscription.STATUS_PAUSED);
            subscriptionRepository.save(fresh);
        });
    }

    /** Razorpay's resume is synchronous (its own API response already confirms the new "active"
     *  status -- see {@code RazorpaySubscriptionGateway.resumeSubscription}'s doc), so this sets the
     *  local status directly rather than waiting on a webhook, the same trust level {@link #cancel}
     *  already places in its own synchronous call. {@code renewalDate} is deliberately left for
     *  {@code RazorpayWebhookDispatcher.handleResumed} to fill in from the real {@code current_end}
     *  Razorpay assigns -- this call's own gateway response is not read for it, matching how
     *  {@code checkout()} never trusts its own return value for activation either. */
    public void resume(UUID userId) {
        Subscription subscription = subscriptionRepository.findByUserIdAndStatusIn(userId, List.of(Subscription.STATUS_PAUSED))
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Your subscription isn't paused."));
        UUID subscriptionId = subscription.getId();

        gateway.resumeSubscription(subscription.getRazorpaySubscriptionId());

        transactionTemplate.executeWithoutResult(status -> {
            Subscription fresh = subscriptionRepository.findById(subscriptionId).orElseThrow(() -> {
                // Same divergence risk as pause() above -- Razorpay has already resumed this
                // subscription; a missing row here (concurrent account purge) means local state can
                // no longer be made to reflect that. Logged loudly, not silently swallowed.
                log.error("Subscription {} vanished between reading it and recording resumeSubscription's "
                        + "result -- Razorpay subscription {} is now active with no local row to reflect it.",
                        subscriptionId, subscription.getRazorpaySubscriptionId());
                return new ApiException(HttpStatus.NOT_FOUND, "Your subscription isn't paused.");
            });
            fresh.setStatus(Subscription.STATUS_ACTIVE);
            subscriptionRepository.save(fresh);
        });
    }

    /** design spec at docs/superpowers/specs/2026-09-08-billing-auto-renew-resume-design.md. A
     *  free, always-succeeding local flip as long as nothing has been sent to Razorpay yet -- see
     *  {@link #cancel} for why cancel() no longer calls the gateway synchronously. Deliberately
     *  not named {@code resume} -- that name is already {@link #resume}'s, a real, separate
     *  Razorpay pause/resume feature merged concurrently with this one (un-pausing a PAUSED
     *  subscription, an immediate-stop mechanism, not this method's deferred-cancel one). */
    @Transactional
    public void undoCancellation(UUID userId) {
        Subscription subscription = subscriptionRepository.findActiveOrTrial(userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "You don't have an active subscription."));
        if (subscription.getRazorpaySubscriptionId() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "You don't have a paid subscription to resume.");
        }
        if (subscription.isAutoRenew()) {
            return;
        }
        if (subscription.getCancellationDispatchedAt() != null) {
            throw new ApiException(HttpStatus.CONFLICT,
                    "Your subscription is set to end and can no longer be resumed.");
        }
        subscription.setAutoRenew(true);
        subscriptionRepository.save(subscription);
    }

    /** design spec §6.4/§6.5. Fixed, hardcoded ordering -- matches Plan's own class doc: the three
     *  plan codes are a fixed, product-approved catalog, not expected to grow without a broader
     *  product decision, so this needs no database column of its own. */
    private static final java.util.List<String> TIER_ORDER = java.util.List.of("FREE", "PLUS", "PREMIUM");

    public CheckoutResponseDto changePlan(UUID userId, String planCode, String billingCycle) {
        if ("FREE".equals(planCode)) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "To move to the Free plan, cancel your subscription.");
        }
        int newRank = TIER_ORDER.indexOf(planCode);
        if (newRank < 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "We couldn't find that plan. Choose one of the plans shown.");
        }

        Subscription subscription = subscriptionRepository.findActiveOrTrial(userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "You don't have an active subscription."));
        if (subscription.getRazorpaySubscriptionId() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "You don't have a subscription to change. Choose a plan first.");
        }
        Plan currentPlan = planRepository.findById(subscription.getPlanId())
                .orElseThrow(() -> new IllegalStateException("Subscription references a missing plan."));
        int currentRank = TIER_ORDER.indexOf(currentPlan.getCode());

        if (newRank == currentRank) {
            if (billingCycle.equals(subscription.getBillingCycle())) {
                return null;
            }
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "You can't switch between monthly and yearly directly. Cancel and subscribe again on the cycle you want.");
        }

        Plan newPlan = planRepository.findByCode(planCode)
                .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "We couldn't find that plan. Choose one of the plans shown."));
        BillingPrice newPrice = billingPriceRepository.findByPlanIdAndBillingCycleAndActiveTrue(newPlan.getId(), billingCycle)
                .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST,
                        "We couldn't find that plan. Choose one of the plans shown."));
        if (newPrice.getRazorpayPlanId() == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
                    "This plan can't be bought right now. Please contact support.");
        }

        if (newRank > currentRank) {
            return upgradeToNewSubscription(userId, newPlan, newPrice, billingCycle);
        }
        // Bug found in a second bug-hunt pass, post-merge with the deferred-dispatch cancellation
        // design (docs/superpowers/specs/2026-09-08-billing-auto-renew-resume-design.md): without
        // this, a downgrade could be scheduled on the same still-live Razorpay subscription that
        // SubscriptionCancellationDispatchSweepService will later also schedule a cancellation on
        // (cancel_at_cycle_end=true) for the same cycle boundary -- two competing schedules with an
        // undocumented Razorpay interaction. Same defensive shape as pause()'s own guard just above
        // for the identical class of risk ("a combination Razorpay's API behavior for is
        // undocumented, so this blocks it rather than guessing"). Upgrade is deliberately NOT
        // blocked here -- it creates a brand-new subscription and stops the old one immediately once
        // activated, cleanly superseding any pending cancellation instead of racing it.
        if (!subscription.isAutoRenew()) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "Your subscription is set to end. Turn auto-renewal back on first if you want to switch to a cheaper plan.");
        }
        scheduleDowngrade(subscription, currentPlan, newPlan, newPrice.getRazorpayPlanId());
        return null;
    }

    /** design spec §6.5. Creates a NEW, real, external Razorpay subscription and a PENDING
     *  {@code subscription_orders} row carrying its id -- the existing {@code subscriptions} row is
     *  left completely untouched (still on the old plan, still pointing at the old
     *  razorpaySubscriptionId) until the new subscription's own activation webhook confirms real
     *  payment ({@code RazorpayWebhookDispatcher.handleActivated}, extended in Task 2 of this plan
     *  to also stop the old mandate at that point, not before). */
    private CheckoutResponseDto upgradeToNewSubscription(UUID userId, Plan newPlan, BillingPrice newPrice, String billingCycle) {
        refuseIfPendingOrderIsPaid(userId);
        CheckoutResponseDto resumable = resumableOrderOrGuard(userId, newPlan.getId(), billingCycle, null);
        if (resumable != null) {
            return resumable;
        }

        // No transaction open across this call -- see class doc.
        RazorpaySubscriptionDto razorpaySubscription = gateway.createSubscription(
                newPrice.getRazorpayPlanId(), billingCycle,
                Map.of("fynoraUserId", userId.toString(), "planCode", newPlan.getCode(), "billingCycle", billingCycle));

        return transactionTemplate.execute(status -> {
            // Re-check resumableOrderOrGuard here too, same double-submit-window reasoning as
            // checkout()'s own re-check just above this call's sibling.
            CheckoutResponseDto stillResumable = resumableOrderOrGuard(userId, newPlan.getId(), billingCycle, null);
            if (stillResumable != null) {
                return stillResumable;
            }

            SubscriptionOrder order = new SubscriptionOrder();
            order.setUserId(userId);
            order.setPlanId(newPlan.getId());
            order.setBillingCycle(billingCycle);
            order.setRazorpaySubscriptionId(razorpaySubscription.id());
            order.setStatus(SubscriptionOrder.STATUS_PENDING);
            order.setAmount(newPrice.getPrice());
            subscriptionOrderRepository.save(order);

            return new CheckoutResponseDto(razorpaySubscription.id(), properties.getKeyId());
        });
    }

    /** design spec §6.4. Razorpay's own scheduled-plan-change feature defers the actual switch to
     *  the next billing cycle; {@code subscriptions.plan_id}/{@code billing_cycle} are corrected
     *  later by {@code RazorpayWebhookDispatcher.handleCharged}'s existing plan-id reconciliation
     *  (built in Plan 1, unmodified here) the next time this subscription is actually charged -- no
     *  separate "apply" job. This method only calls Razorpay and records the {@link PlanChange} row
     *  so the billing portal can show "Downgrading to X on <date>." */
    private void scheduleDowngrade(Subscription subscription, Plan currentPlan, Plan newPlan, String newRazorpayPlanId) {
        // No transaction open across this call -- see class doc.
        gateway.updateSubscription(subscription.getRazorpaySubscriptionId(), newRazorpayPlanId, true);

        transactionTemplate.executeWithoutResult(status -> {
            PlanChange change = new PlanChange();
            change.setSubscriptionId(subscription.getId());
            change.setFromPlanId(currentPlan.getId());
            change.setToPlanId(newPlan.getId());
            change.setEffectiveAt(subscription.getRenewalDate() != null
                    ? BillingCalendar.startOf(subscription.getRenewalDate())
                    : Instant.now());
            change.setReason(PlanChange.REASON_DOWNGRADE_SCHEDULED);
            planChangeRepository.save(change);
        });
    }

    /** Closes the double-submit window between "create the Razorpay subscription" and "the
     *  activation webhook lands" -- WITHOUT creating a dead end for a user who simply abandoned
     *  checkout (Plan 3 review finding): a double-tap, retry, or a genuinely abandoned first
     *  attempt at the SAME plan+cycle resumes the existing pending order's already-created
     *  Razorpay subscription instead of either creating a second one (the original bug this guard
     *  fixed) or refusing forever (the bug this guard's first version introduced -- nothing else
     *  in this codebase ever clears a PENDING order, so an unconditional refusal here was a
     *  permanent lockout). A pending order for a DIFFERENT plan+cycle still blocks --
     *  {@code cancelPendingOrder} below is how the caller clears that to start over.
     *
     *  <p>Billing offers (V297): a pending order for the same plan and cycle is resumed only when it
     *  was made under the offer that applies now ({@code offerCode}, null for none). Otherwise its
     *  Razorpay subscription charges a different first payment than the pricing page now shows --
     *  the regular price after an offer started, or (until its {@code expire_by}) the offer price
     *  after it ended. That order is marked ABANDONED, the same as {@link #cancelPendingOrder}
     *  does, and {@code null} is returned so the caller creates one at today's price.
     *
     *  @return an existing, resumable {@link CheckoutResponseDto} if one applies, or {@code null}
     *  if the caller should proceed to create a new Razorpay subscription. */
    private CheckoutResponseDto resumableOrderOrGuard(UUID userId, UUID planId, String billingCycle, String offerCode) {
        return subscriptionOrderRepository.findFirstByUserIdAndStatusOrderByCreatedAtDesc(userId, SubscriptionOrder.STATUS_PENDING)
                .map(order -> {
                    boolean samePlan = order.getPlanId().equals(planId) && order.getBillingCycle().equals(billingCycle);
                    // Stale for its own plan and cycle, whichever plan is being checked out now:
                    // otherwise a stale order for another plan would block this checkout with a
                    // CONFLICT while the Billing page (which hides stale orders) shows nothing to
                    // cancel.
                    boolean stale = samePlan
                            ? !java.util.Objects.equals(order.getOfferCode(), offerCode)
                                    || offerCheckoutTooOld(order, Instant.now())
                            : isStale(order, Instant.now());
                    if (stale) {
                        order.setStatus(SubscriptionOrder.STATUS_ABANDONED);
                        // Flushed now: when this runs inside checkout's write transaction, the new
                        // PENDING order is inserted next, and Hibernate flushes inserts before
                        // updates -- V206 allows one PENDING order per user, so the insert would
                        // otherwise hit that index while this row still reads PENDING.
                        subscriptionOrderRepository.saveAndFlush(order);
                        return null;
                    }
                    if (samePlan) {
                        return new CheckoutResponseDto(order.getRazorpaySubscriptionId(), properties.getKeyId());
                    }
                    throw new ApiException(HttpStatus.CONFLICT,
                            "You have an unfinished payment for another plan. Cancel it before starting a new one.");
                })
                .orElse(null);
    }

    /** A pending order whose Razorpay subscription no longer charges what a checkout for its plan
     *  and cycle would charge now: made before an offer started (full price while the page shows
     *  the offer), or under an offer that has since ended (its link expired at the offer's end). */
    private boolean isStale(SubscriptionOrder order, Instant now) {
        String liveCode = billingOfferService.liveOffer(order.getPlanId(), order.getBillingCycle(), now)
                .map(BillingOffer::getCode).orElse(null);
        return !java.util.Objects.equals(order.getOfferCode(), liveCode) || offerCheckoutTooOld(order, now);
    }

    /** How long an unpaid offer checkout can be resumed. Its regular billing start (Razorpay's
     *  start_at) was fixed one period after it was created, so resuming it days later would give
     *  the customer a shorter first period for the offer price; a fresh checkout counts the period
     *  from now. */
    static final java.time.Duration OFFER_CHECKOUT_RESUMABLE_FOR = java.time.Duration.ofHours(1);

    private static boolean offerCheckoutTooOld(SubscriptionOrder order, Instant now) {
        return order.getOfferCode() != null && order.getCreatedAt() != null
                && order.getCreatedAt().plus(OFFER_CHECKOUT_RESUMABLE_FOR).isBefore(now);
    }

    /** Gives {@code SubscriptionOrder.STATUS_ABANDONED} its first real writer. Without this, a
     *  user who abandons checkout (or wants a DIFFERENT plan than the one they have a stale
     *  pending order for) has no way to ever check out again, since
     *  {@code resumableOrderOrGuard} above refuses every subsequent attempt for a different plan
     *  forever otherwise. Nothing is cancelled on Razorpay's side: a "created" Razorpay
     *  subscription that was never authorized never charges anything (Razorpay's own model), so
     *  only Fynora's own "this user has a checkout in flight" bookkeeping needs clearing.
     *
     *  <p>Razorpay is asked first whether the order was paid, and a paid one is refused: PENDING
     *  also covers "paid, activation webhook not here yet", and that webhook is ignored for an
     *  ABANDONED order, so cancelling it would leave the customer charged without their plan. */
    public void cancelPendingOrder(UUID userId) {
        SubscriptionOrder order = subscriptionOrderRepository
                .findFirstByUserIdAndStatusOrderByCreatedAtDesc(userId, SubscriptionOrder.STATUS_PENDING)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "There's no unfinished payment to cancel."));
        refuseIfPaid(order);
        // Read again: the webhook may have completed it during the call above.
        transactionTemplate.executeWithoutResult(status -> subscriptionOrderRepository
                .findFirstByUserIdAndStatusOrderByCreatedAtDesc(userId, SubscriptionOrder.STATUS_PENDING)
                .filter(o -> java.util.Objects.equals(o.getRazorpaySubscriptionId(), order.getRazorpaySubscriptionId()))
                .ifPresent(o -> {
                    o.setStatus(SubscriptionOrder.STATUS_ABANDONED);
                    subscriptionOrderRepository.save(o);
                }));
    }

    /** Before a new checkout, which could otherwise abandon a paid order as stale or take a second
     *  payment. Calls Razorpay, so never inside a transaction. */
    private void refuseIfPendingOrderIsPaid(UUID userId) {
        subscriptionOrderRepository
                .findFirstByUserIdAndStatusOrderByCreatedAtDesc(userId, SubscriptionOrder.STATUS_PENDING)
                .ifPresent(this::refuseIfPaid);
    }

    /** Razorpay's states for a subscription no customer has paid for (or whose link is dead). Any
     *  other state means it was authorised. */
    private static final java.util.Set<String> UNPAID_STATES = java.util.Set.of("created", "expired", "cancelled");

    private void refuseIfPaid(SubscriptionOrder order) {
        RazorpaySubscriptionDto current;
        try {
            current = gateway.fetchSubscription(order.getRazorpaySubscriptionId());
        } catch (RuntimeException e) {
            log.warn("Could not check pending order {} with Razorpay, so it was left as it is.", order.getId(), e);
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
                    "We couldn't check your earlier payment. Please try again in a minute.");
        }
        if (current != null && !UNPAID_STATES.contains(current.status())) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "Your payment went through and we're turning on your plan. You don't need to pay again.");
        }
    }

    /** What the web/mobile Billing Portal reads (design spec §8, Plan 3). Deliberately NOT
     *  {@code findActiveOrTrial} -- that set excludes PAUSED on purpose (see {@link #pause}'s doc,
     *  it's what makes entitlement checks deny access with no extra code), but this screen is
     *  exactly where a paused user needs to land to see their own Resume button. Excluding PAUSED
     *  here would 404 the whole Billing page for a paused subscriber. PAST_DUE likewise: it used to
     *  be missing, so a customer whose renewal payment failed got a 404 instead of the page with
     *  Update Payment Method, the way Razorpay documents recovering a subscription mid-retry. */
    @Transactional(readOnly = true)
    public MySubscriptionDto mySubscription(UUID userId) {
        Subscription subscription = subscriptionRepository
                .findByUserIdAndStatusIn(userId, List.of(Subscription.STATUS_ACTIVE, Subscription.STATUS_TRIAL,
                        Subscription.STATUS_PAUSED, Subscription.STATUS_PAST_DUE))
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "You don't have an active subscription."));
        Plan plan = planRepository.findById(subscription.getPlanId())
                .orElseThrow(() -> new IllegalStateException("Subscription references a missing plan."));

        // A scheduled downgrade (Plan 2, §6.4) writes a plan_changes row immediately, at request
        // time -- long before it actually takes effect at the next subscription.charged webhook.
        // The most recent row is "still pending" exactly when its target plan doesn't match what
        // the subscription is on RIGHT NOW: once handleCharged reconciles plan_id to match, this
        // same query naturally stops returning it as pending, with no separate "applied" flag to
        // maintain.
        PendingPlanChangeDto pendingChange = planChangeRepository
                .findBySubscriptionIdOrderByCreatedAtDesc(subscription.getId()).stream()
                .findFirst()
                .filter(c -> PlanChange.REASON_DOWNGRADE_SCHEDULED.equals(c.getReason()))
                .filter(c -> !c.getToPlanId().equals(subscription.getPlanId()))
                .map(c -> {
                    Plan toPlan = planRepository.findById(c.getToPlanId()).orElse(null);
                    return new PendingPlanChangeDto(
                            toPlan != null ? toPlan.getCode() : null,
                            toPlan != null ? toPlan.getName() : null,
                            c.getEffectiveAt());
                })
                .orElse(null);

        // A stale order (isStale) is not offered for resume: its Razorpay subscription would charge
        // a price the page no longer shows, or has expired. The next checkout abandons it.
        Instant now = Instant.now();
        PendingOrderDto pendingOrder = subscriptionOrderRepository
                .findFirstByUserIdAndStatusOrderByCreatedAtDesc(userId, SubscriptionOrder.STATUS_PENDING)
                .filter(order -> !isStale(order, now))
                .map(order -> {
                    Plan orderPlan = planRepository.findById(order.getPlanId()).orElse(null);
                    return new PendingOrderDto(
                            orderPlan != null ? orderPlan.getCode() : null,
                            orderPlan != null ? orderPlan.getName() : null,
                            order.getBillingCycle(), order.getRazorpaySubscriptionId(), properties.getKeyId());
                })
                .orElse(null);

        // Real bug found in bug-hunt review: this was `getRazorpaySubscriptionId() != null`, which
        // a REVENUECAT-owned row never sets -- silently false for every real paying RevenueCat
        // customer, breaking mobile's Paywall-vs-MySubscriptionScreen routing and web's
        // "managed through the App Store/Play Store" note (both gated on this field). Generalized
        // to payment_provider, mirroring the exact same provider-agnostic pattern already used by
        // checkout()'s and changePlan()'s guards (design spec §2.1 invariant 7: payment_provider is
        // non-null iff a real external mandate exists). For every Razorpay row this is equivalent
        // to the old check -- handleActivated/handleHalted always set/clear razorpaySubscriptionId
        // and paymentProvider together, never one without the other.
        boolean hasBillingSubscription = subscription.getPaymentProvider() != null
                && !"ADMIN_GRANT".equals(subscription.getPaymentProvider());

        // Payment Method card (Billing page) -- only a Razorpay mandate has a card to show or
        // update here; RevenueCat/admin-grant get no card section at all (RazorpayWebhookDispatcher
        // never touches this subscription's card fields for those providers anyway).
        com.finora.dto.BillingDtos.PaymentMethodDto paymentMethod = "RAZORPAY".equals(subscription.getPaymentProvider())
                ? new com.finora.dto.BillingDtos.PaymentMethodDto(
                        subscription.getCardLast4(), subscription.getCardNetwork(), subscription.getCardType(),
                        subscription.getRazorpaySubscriptionId(), properties.getKeyId())
                : null;

        // design spec at docs/superpowers/specs/2026-09-08-billing-auto-renew-resume-design.md --
        // computed with the exact same rule undoCancellation() itself enforces, so the frontend
        // never has to re-derive or drift from the business rule. Always false for a PAUSED
        // subscription without needing a special case: pause() requires autoRenew=true and never
        // touches it, so !subscription.isAutoRenew() alone already excludes that state correctly.
        boolean autoRenewResumable = hasBillingSubscription && !subscription.isAutoRenew()
                && subscription.getCancellationDispatchedAt() == null;

        // A running free grant (a referral reward, or an admin's gift of Plus) that ranks above the
        // subscription's own plan: the same rule EntitlementService uses to decide the user's
        // plan, so this screen names the plan the rest of the app is already giving them.
        Instant grantNow = Instant.now();
        com.finora.entity.ReferralGrant runningGrant = referralGrantRepository
                .findByUserIdAndStatus(userId, com.finora.entity.ReferralGrant.STATUS_ACTIVE)
                .filter(g -> g.getExpiresAt() != null && g.getExpiresAt().isAfter(grantNow))
                .filter(g -> com.finora.entity.ReferralGrant.tierRank(g.getTier())
                        > com.finora.entity.ReferralGrant.tierRank(plan.getCode()))
                .orElse(null);
        com.finora.dto.BillingDtos.FreePlanGrantDto freeGrant = runningGrant == null ? null
                : new com.finora.dto.BillingDtos.FreePlanGrantDto(
                        runningGrant.getTier(), ReferralGrantSweepService.tierDisplayName(runningGrant.getTier()),
                        runningGrant.getExpiresAt(), runningGrant.getSource());

        return new MySubscriptionDto(
                plan.getCode(), plan.getName(), subscription.getBillingCycle(), subscription.getStatus(),
                subscription.getRenewalDate(), subscription.isAutoRenew(),
                hasBillingSubscription, pendingChange, pendingOrder,
                subscription.getPaymentProvider(), paymentMethod, autoRenewResumable,
                subscription.getStorePlatform(), freeGrant, PlusGiftService.letterOf(runningGrant));
    }
}
