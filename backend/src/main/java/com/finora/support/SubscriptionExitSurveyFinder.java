package com.finora.support;

import com.finora.entity.SubscriptionExitSurvey.EndedReason;
import com.finora.entity.SubscriptionExitSurvey.Provider;
import com.finora.integrations.revenuecat.RevenueCatProperties;
import com.finora.observability.jobs.BackgroundJobReport;
import com.finora.repository.SubscriptionChargeRecords;
import com.finora.repository.SubscriptionChargeRecords.LatestCharge;
import com.finora.repository.SubscriptionChargeRecords.StoreProduct;
import com.finora.repository.SubscriptionExitSurveyRepository;
import com.finora.repository.SubscriptionExitSurveyRepository.EndedPlan;
import com.finora.service.BillingCalendar;
import com.finora.service.FeatureFlagService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

/**
 * Finds customers whose paid plan has ended and writes the survey row that lets the apps ask them why (spec:
 * docs/superpowers/specs/2026-12-12-subscription-exit-survey-design.md).
 *
 * <p><b>Reads billing, never changes it.</b> Nothing here is called from a payment handler, so it cannot slow down or
 * break one, and a plan that ended before this shipped is found exactly like one that ends tomorrow.
 *
 * <p><b>Two separate questions.</b> {@code subscriptions.renewal_date} says when paid access ended. It does not say the
 * customer paid: a store free trial, a test purchase and an activation with no charge set it too. Each purchase
 * overwrites the date, so the latest charge record is the one that set it, and the customer is asked only when that
 * record is a real charge.
 *
 * <p>A Google Play pause arrives as an expiry as well. The customer has not left, so it is not an ending.
 */
@Service
public class SubscriptionExitSurveyFinder {

    private static final Logger log = LoggerFactory.getLogger(SubscriptionExitSurveyFinder.class);

    private final SubscriptionExitSurveyRepository surveys;
    private final SubscriptionChargeRecords charges;
    private final FeatureFlagService featureFlags;
    private final RevenueCatProperties revenueCat;

    @Value("${app.subscription-exit-survey.finder.enabled:true}")
    private boolean enabled;

    public SubscriptionExitSurveyFinder(SubscriptionExitSurveyRepository surveys, SubscriptionChargeRecords charges,
                                        FeatureFlagService featureFlags, RevenueCatProperties revenueCat) {
        this.surveys = surveys;
        this.charges = charges;
        this.featureFlags = featureFlags;
        this.revenueCat = revenueCat;
    }

    @Scheduled(fixedDelayString = "${app.subscription-exit-survey.finder.interval-ms:3600000}",
            initialDelayString = "${app.subscription-exit-survey.finder.initial-delay-ms:420000}")
    public void scheduledSweep() {
        if (!enabled || !featureFlags.isEnabled(SubscriptionExitSurveyService.FLAG)) {
            BackgroundJobReport.switchedOff();
            return;
        }
        int found = sweep();
        if (found > 0) log.info("Subscription exit survey: {} ended paid plan(s) found.", found);
    }

    /** One pass. @return how many new survey rows were written. */
    public int sweep() {
        LocalDate today = BillingCalendar.today();
        int found = 0;
        for (EndedPlan ended : surveys.findEndedWithoutSurvey(
                today.minusDays(SubscriptionExitSurveyService.FIRST_SHOWING_WITHIN.toDays()), today)) {
            try {
                if (record(ended)) found++;
            } catch (RuntimeException e) {
                // One customer's odd record must not hide everyone after them. Tried again next pass.
                BackgroundJobReport.itemFailed(e);
                log.warn("Subscription exit survey skipped subscription {}: {}", ended.subscriptionId(),
                        e.getClass().getSimpleName());
            }
        }
        return found;
    }

    private boolean record(EndedPlan ended) {
        LatestCharge charge = charges.latest(ended.userId(), revenueCat.isCountSandboxReferrals()).orElse(null);
        if (charge == null || !charge.paid()) return false;
        if (!charge.fromStore()) {
            return surveys.insertIfAbsent(ended.userId(), ended.paidUntil(), charge.planCode(), charge.billingCycle(),
                    Provider.RAZORPAY, charge.refunded() ? EndedReason.REFUNDED : loggedReason(ended, charge));
        }
        Optional<String> expiry = charges.storeExpiryReason(ended.userId(), charge.at());
        if (expiry.filter("SUBSCRIPTION_PAUSED"::equals).isPresent()) return false;
        boolean android = "PLAY_STORE".equals(charge.store());
        Optional<StoreProduct> product = charges.storeProduct(charge.productId(), android);
        EndedReason reason = charges.storeRefunded(ended.userId(), charge.transactionId()) ? EndedReason.REFUNDED
                : expiry.map(SubscriptionExitSurveyFinder::storeReason).orElseGet(() -> loggedReason(ended, charge));
        return surveys.insertIfAbsent(ended.userId(), ended.paidUntil(),
                product.map(StoreProduct::planCode).orElse(null), product.map(StoreProduct::billingCycle).orElse(null),
                android ? Provider.GOOGLE_PLAY : Provider.APP_STORE, reason);
    }

    /** RevenueCat's expiration_reason values (its webhook docs, "Cancellation and Expiration Reasons"). */
    private static EndedReason storeReason(String expirationReason) {
        return switch (expirationReason) {
            case "UNSUBSCRIBE", "PRICE_INCREASE" -> EndedReason.RENEWAL_TURNED_OFF;
            case "BILLING_ERROR" -> EndedReason.PAYMENT_FAILED;
            case "CUSTOMER_SUPPORT" -> EndedReason.REFUNDED;
            default -> EndedReason.UNKNOWN;
        };
    }

    /** The first entry we recognise, newest first. A failed payment wins over the cancellation Razorpay sends after
     *  it, because the cancellation is then only the result. */
    private EndedReason loggedReason(EndedPlan ended, LatestCharge charge) {
        List<String> endings = charges.loggedEndings(ended.subscriptionId(), charge.at());
        if (endings.contains("PAYMENT_FAILURE") || endings.contains("halted")) return EndedReason.PAYMENT_FAILED;
        if (endings.contains("refunded")) return EndedReason.REFUNDED;
        if (endings.contains("USER_INITIATED") || endings.contains("CANCELLATION_PERIOD_ENDED")
                || endings.contains("cancelled")) return EndedReason.RENEWAL_TURNED_OFF;
        return EndedReason.UNKNOWN;
    }
}
