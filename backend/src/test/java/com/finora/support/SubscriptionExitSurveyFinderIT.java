package com.finora.support;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Subscription;
import com.finora.entity.SubscriptionExitSurvey;
import com.finora.entity.SubscriptionExitSurvey.EndedReason;
import com.finora.entity.SubscriptionExitSurvey.Provider;
import com.finora.entity.User;
import com.finora.repository.PlanRepository;
import com.finora.repository.SubscriptionExitSurveyStore;
import com.finora.repository.SubscriptionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.SubscriptionService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;
import java.util.UUID;

import static com.finora.support.SubscriptionExitSurveyTestData.daysAgo;
import static com.finora.support.SubscriptionExitSurveyTestData.purchase;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Who counts as a customer whose paid plan ended. Real Postgres, because the decision is made in SQL over the records
 * billing keeps. Assertions are per customer, never on the pass's total: the suite shares one database.
 */
class SubscriptionExitSurveyFinderIT extends AbstractIntegrationTest {

    @Autowired private SubscriptionExitSurveyFinder finder;
    @Autowired private SubscriptionExitSurveyStore surveys;
    @Autowired private UserRepository userRepository;
    @Autowired private SubscriptionRepository subscriptionRepository;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private PlanRepository planRepository;
    @Autowired private JdbcTemplate jdbc;

    private SubscriptionExitSurveyTestData data;

    @BeforeEach
    void setUp() {
        data = new SubscriptionExitSurveyTestData(userRepository, subscriptionRepository, subscriptionService,
                planRepository, jdbc);
    }

    @AfterEach
    void cleanUp() {
        data.removeAll();
    }

    private List<SubscriptionExitSurvey> found(User user) {
        finder.sweep();
        return surveys.findByUserId(user.getId());
    }

    private User paidOnRazorpay(int endedDaysAgo) {
        User user = data.customer();
        data.ended(user.getId(), daysAgo(endedDaysAgo));
        data.completedCheckout(user.getId(), endedDaysAgo + 30);
        data.razorpayPayment(user.getId(), "SUCCESS", "149", endedDaysAgo + 30);
        return user;
    }

    // ---- Paid customers ----

    @Test
    void aRazorpayPlanThatEnded_isFound_withItsOwnPaidDatePlanAndInterval() {
        User user = paidOnRazorpay(5);

        assertThat(found(user)).singleElement().satisfies(s -> {
            assertThat(s.paidUntil()).isEqualTo(daysAgo(5));
            assertThat(s.planCode()).isEqualTo("PLUS");
            assertThat(s.billingCycle()).isEqualTo("MONTHLY");
            assertThat(s.provider()).isEqualTo(Provider.RAZORPAY);
            assertThat(s.endedReason()).isEqualTo(EndedReason.UNKNOWN);
            assertThat(s.firstShownAt()).isNull();
            assertThat(s.shownCount()).isZero();
        });
    }

    /** Store purchases never write a payments row, so the store events are the only proof. */
    @ParameterizedTest
    @CsvSource({"PLAY_STORE, GOOGLE_PLAY", "APP_STORE, APP_STORE"})
    void aStorePlanThatEnded_isFound_withNoPaymentsRowAtAll(String store, Provider provider) {
        User user = data.customer();
        data.ended(user.getId(), daysAgo(3));
        data.storeEvent(user.getId(), "INITIAL_PURCHASE", 33, purchase(store, "NORMAL", "PRODUCTION", "1.79"));
        data.storeEvent(user.getId(), "EXPIRATION", 3, "\"expiration_reason\":\"UNSUBSCRIBE\"");

        assertThat(found(user)).singleElement().satisfies(s -> {
            assertThat(s.provider()).isEqualTo(provider);
            assertThat(s.endedReason()).isEqualTo(EndedReason.RENEWAL_TURNED_OFF);
        });
        assertThat(jdbc.queryForObject("SELECT count(*) FROM payments WHERE user_id = ?", Long.class, user.getId())).isZero();
    }

    @Test
    void aTrialThatBecameAPaidRenewal_isFound() {
        User user = data.customer();
        data.ended(user.getId(), daysAgo(2));
        data.storeEvent(user.getId(), "INITIAL_PURCHASE", 39, purchase("PLAY_STORE", "TRIAL", "PRODUCTION", "0"));
        data.storeEvent(user.getId(), "RENEWAL", 32, purchase("PLAY_STORE", "NORMAL", "PRODUCTION", "1.79"));

        assertThat(found(user)).hasSize(1);
    }

    @Test
    void aRefundedCustomer_paidAndIsFound() {
        User user = data.customer();
        data.ended(user.getId(), daysAgo(5));
        data.completedCheckout(user.getId(), 35);
        data.razorpayPayment(user.getId(), "REFUNDED", "149", 35);

        assertThat(found(user)).singleElement()
                .satisfies(s -> assertThat(s.endedReason()).isEqualTo(EndedReason.REFUNDED));
    }

    /** RevenueCatWebhookDispatcher.endAccessIfCurrentPeriodRefunded: Free at once, the store link kept. */
    @Test
    void aRefundedStoreCustomer_isFound_whileTheStoreLinkIsStillRecorded() {
        User user = data.customer();
        data.running(user.getId(), "REVENUECAT", Subscription.STATUS_ACTIVE, daysAgo(1));
        jdbc.update("UPDATE subscriptions SET plan_id = (SELECT id FROM plans WHERE code = 'FREE') WHERE user_id = ?", user.getId());
        data.storeEvent(user.getId(), "INITIAL_PURCHASE", 10, purchase("APP_STORE", "NORMAL", "PRODUCTION", "1.79"));
        data.storeEvent(user.getId(), "CANCELLATION", 1,
                "\"cancel_reason\":\"CUSTOMER_SUPPORT\",\"price\":-1.79,\"transaction_id\":\"txn-1\"");

        assertThat(found(user)).singleElement()
                .satisfies(s -> assertThat(s.endedReason()).isEqualTo(EndedReason.REFUNDED));
    }

    /** Sid: do not wait for free Plus to end. A gift lives in referral_grants and never touches the subscription row. */
    @Test
    void aGiftAfterThePaidPlan_doesNotDelayOrMoveTheEnding() {
        User user = paidOnRazorpay(20);
        gift(user, "ACTIVE", "now() - interval '10 days'", "now() + interval '20 days'");

        assertThat(found(user)).singleElement().satisfies(s -> assertThat(s.paidUntil()).isEqualTo(daysAgo(20)));
    }

    // ---- Never paid ----

    @Test
    void aGiftThatRanOut_isNotAPaidEnding() {
        User user = data.customer();
        gift(user, "ENDED", "now() - interval '40 days'", "now() - interval '10 days'");

        assertThat(found(user)).isEmpty();
    }

    private void gift(User user, String status, String from, String until) {
        jdbc.update("INSERT INTO referral_grants (user_id, tier, status, activated_at, expires_at) VALUES (?, "
                + "'PLUS', ?, " + from + ", " + until + ")", user.getId(), status);
    }

    @ParameterizedTest
    @CsvSource({"TRIAL, PRODUCTION, 0", "TRIAL, PRODUCTION, null", "NORMAL, SANDBOX, 1.79", "NORMAL, PRODUCTION, 0"})
    void aTrialATestPurchaseAndAFreeOne_setThePaidUntilDate_butAreNotPaid(String period, String environment, String price) {
        User user = data.customer();
        data.ended(user.getId(), daysAgo(5));
        data.storeEvent(user.getId(), "INITIAL_PURCHASE", 12, purchase("PLAY_STORE", period, environment, price));

        assertThat(found(user)).isEmpty();
    }

    @Test
    void anActivationWithNoChargeEver_isNotPaid() {
        User user = data.customer();
        data.ended(user.getId(), daysAgo(5));
        data.completedCheckout(user.getId(), 35);
        data.razorpayPayment(user.getId(), "FAILED", "0", 34);

        assertThat(found(user)).isEmpty();
    }

    /** Each purchase overwrites the date, so an old charge must not vouch for a newer trial. */
    @Test
    void aTrialTakenAfterAnOldPaidPlan_isNotAPaidEnding() {
        User user = data.customer();
        data.ended(user.getId(), daysAgo(5));
        data.razorpayPayment(user.getId(), "SUCCESS", "149", 80);
        data.storeEvent(user.getId(), "INITIAL_PURCHASE", 12, purchase("APP_STORE", "TRIAL", "PRODUCTION", "0"));

        assertThat(found(user)).isEmpty();
    }

    @Test
    void aPaidUntilDateWithNoChargeRecordAtAll_isSkipped() {
        User user = data.customer();
        data.ended(user.getId(), daysAgo(5));

        assertThat(found(user)).isEmpty();
    }

    // ---- Not ended ----

    @ParameterizedTest
    @ValueSource(strings = {"ACTIVE", "PAST_DUE", "PAUSED", "CANCELLED"})
    void aPlanStillRunningOrBeingRetried_hasNotEnded(String status) {
        User user = data.customer();
        data.running(user.getId(), "RAZORPAY", status, daysAgo(1));
        data.razorpayPayment(user.getId(), "SUCCESS", "149", 31);

        assertThat(found(user)).isEmpty();
    }

    @Test
    void aGooglePlayPause_isNotAnEnding() {
        User user = data.customer();
        data.ended(user.getId(), daysAgo(3));
        data.storeEvent(user.getId(), "INITIAL_PURCHASE", 33, purchase("PLAY_STORE", "NORMAL", "PRODUCTION", "1.79"));
        data.storeEvent(user.getId(), "EXPIRATION", 3, "\"expiration_reason\":\"SUBSCRIPTION_PAUSED\"");

        assertThat(found(user)).isEmpty();
    }

    @Test
    void aPaidPeriodNotOverYet_isNotAnEnding() {
        User user = data.customer();
        data.ended(user.getId(), daysAgo(-1));
        data.razorpayPayment(user.getId(), "SUCCESS", "149", 10);

        assertThat(found(user)).isEmpty();
    }

    // ---- Window, accounts, repeats ----

    @Test
    void ninetyDaysAgoIsTheLastDayFound() {
        User last = paidOnRazorpay(90);
        User tooOld = paidOnRazorpay(91);

        assertThat(found(last)).hasSize(1);
        assertThat(found(tooOld)).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"internal_account = true", "account_scope = 'ADMIN'", "status = 'DELETED'"})
    void ourOwnAccountsStaffAndDeletedAccounts_areNotAsked(String change) {
        User user = paidOnRazorpay(5);
        jdbc.update("UPDATE users SET " + change + " WHERE id = ?", user.getId());

        assertThat(found(user)).isEmpty();
    }

    /** They cannot sign in to be asked, so they would only pull the response rate down. Found if they come back. */
    @ParameterizedTest
    @ValueSource(strings = {"SUSPENDED", "DEACTIVATED", "PENDING_DELETION"})
    void someoneWhoCannotSignIn_isFoundOnlyOnceTheyAreBack(String status) {
        User user = paidOnRazorpay(5);
        jdbc.update("UPDATE users SET status = ? WHERE id = ?", status, user.getId());
        assertThat(found(user)).isEmpty();

        jdbc.update("UPDATE users SET status = 'ACTIVE' WHERE id = ?", user.getId());
        assertThat(found(user)).hasSize(1);
    }

    @Test
    void aSecondPassAddsNothing_andALaterPaidEndingGetsItsOwnRow() {
        User user = paidOnRazorpay(60);
        assertThat(found(user)).hasSize(1);
        assertThat(found(user)).hasSize(1);

        data.razorpayPayment(user.getId(), "SUCCESS", "149", 40);
        data.ended(user.getId(), daysAgo(10));

        assertThat(found(user)).extracting(SubscriptionExitSurvey::paidUntil).containsExactly(daysAgo(10), daysAgo(60));
    }

    // ---- What our own records say ----

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "SUBSCRIPTION_CANCELLED | {\"reason\":\"PAYMENT_FAILURE\"} | PAYMENT_FAILED",
            "SUBSCRIPTION_CANCELLED | {\"reason\":\"USER_INITIATED\"} | RENEWAL_TURNED_OFF",
            "PLAN_CHANGED | {\"reason\":\"CANCELLATION_PERIOD_ENDED\"} | RENEWAL_TURNED_OFF",
            "SUBSCRIPTION_CANCELLED | {\"reason\":\"PROVIDER_CONFIRMED_ENDED\",\"provider\":\"RAZORPAY\",\"providerStatus\":\"halted\"} | PAYMENT_FAILED",
            "SUBSCRIPTION_CANCELLED | {\"reason\":\"PROVIDER_CONFIRMED_ENDED\",\"provider\":\"RAZORPAY\",\"providerStatus\":\"completed\"} | UNKNOWN"})
    void theSubscriptionLogGivesTheEndingReason(String type, String metadata, EndedReason expected) {
        User user = paidOnRazorpay(5);
        data.logged(user.getId(), type, metadata, 5);

        assertThat(found(user)).singleElement().satisfies(s -> assertThat(s.endedReason()).isEqualTo(expected));
    }

    /** From an earlier paid period, so it says nothing about this ending. */
    @Test
    void anEndingLoggedBeforeTheLastCharge_isIgnored() {
        User user = paidOnRazorpay(5);
        data.logged(user.getId(), "SUBSCRIPTION_CANCELLED", "{\"reason\":\"PAYMENT_FAILURE\"}", 50);

        assertThat(found(user)).singleElement().satisfies(s -> assertThat(s.endedReason()).isEqualTo(EndedReason.UNKNOWN));
    }

    @ParameterizedTest
    @CsvSource({"BILLING_ERROR, PAYMENT_FAILED", "CUSTOMER_SUPPORT, REFUNDED", "PRICE_INCREASE, RENEWAL_TURNED_OFF",
            "SOMETHING_NEW, UNKNOWN"})
    void theStoresExpiryReasonGivesTheEndingReason(String storeReason, EndedReason expected) {
        User user = data.customer();
        data.ended(user.getId(), daysAgo(3));
        data.storeEvent(user.getId(), "RENEWAL", 33, purchase("APP_STORE", "NORMAL", "PRODUCTION", "1.79"));
        data.storeEvent(user.getId(), "EXPIRATION", 3, "\"expiration_reason\":\"" + storeReason + "\"");

        assertThat(found(user)).singleElement().satisfies(s -> assertThat(s.endedReason()).isEqualTo(expected));
    }

    /** One unreadable store event must not stop the pass for everyone after it. */
    @Test
    void anOddStoreRecord_doesNotStopTheOthers() {
        User odd = data.customer();
        data.ended(odd.getId(), daysAgo(4));
        jdbc.update("INSERT INTO webhook_events (event_id, provider, event_type, payload, status) VALUES (?, 'REVENUECAT', "
                        + "'INITIAL_PURCHASE', ?::jsonb, 'PROCESSED')", UUID.randomUUID().toString(),
                "{\"app_user_id\":\"" + odd.getId() + "\",\"event_timestamp_ms\":\"soon\",\"price\":\"free\"}");
        User fine = paidOnRazorpay(3);

        assertThat(found(fine)).hasSize(1);
    }
}
