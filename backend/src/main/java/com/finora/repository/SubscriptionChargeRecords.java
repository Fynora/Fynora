package com.finora.repository;

import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Whether a customer really paid, read from the records billing already keeps. Read only.
 *
 * <p>Razorpay charges are {@code payments} rows. Google Play and App Store charges never are: those events are kept
 * only in {@code webhook_events}, so a check on {@code payments} alone would miss every store customer.
 */
@Repository
public class SubscriptionChargeRecords {

    /**
     * The latest thing that could have set a customer's paid-until date.
     *
     * @param paid          money was really taken for it: not a trial, a test purchase or an activation with no charge
     * @param store         RevenueCat's store name, or null for Razorpay
     * @param productId     the store product, or null for Razorpay
     * @param transactionId the store transaction, or null for Razorpay
     * @param planCode      the plan charged for, or null when only the store product says
     */
    public record LatestCharge(Instant at, boolean paid, boolean refunded, String store, String productId,
                               String transactionId, String planCode, String billingCycle) {
        public boolean fromStore() { return store != null; }
    }

    /** When RevenueCat made the event; the day we stored it if the event does not say. */
    private static final String EVENT_AT = """
            CASE WHEN jsonb_typeof(e.payload -> 'event_timestamp_ms') = 'number'
                 THEN to_timestamp((e.payload ->> 'event_timestamp_ms')::numeric / 1000) ELSE e.created_at END
            """;

    private final NamedParameterJdbcTemplate jdbc;

    public SubscriptionChargeRecords(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * The latest of: a Razorpay charge, a completed Razorpay checkout, and a store purchase or renewal.
     *
     * <p>A completed checkout is on the list, and unpaid, because activation sets the paid-until date and can happen
     * with no money taken. Its charge is recorded after it, so a checkout that was paid for never comes out latest.
     * A store event is paid on the same rule the referral reward uses (RevenueCatWebhookDispatcher.countIfPaid).
     */
    public Optional<LatestCharge> latest(UUID userId, boolean sandboxCountsAsPaid) {
        return jdbc.query("""
                SELECT * FROM (
                    SELECT p.created_at AS at, true AS paid, p.status = 'REFUNDED' AS refunded,
                           CAST(NULL AS text) AS store, CAST(NULL AS text) AS product_id,
                           CAST(NULL AS text) AS transaction_id, pl.code AS plan_code, p.billing_cycle
                    FROM payments p LEFT JOIN plans pl ON pl.id = p.plan_id
                    WHERE p.user_id = :userId AND p.status IN ('SUCCESS', 'REFUNDED') AND p.amount > 0
                    UNION ALL
                    SELECT o.completed_at, false, false, NULL, NULL, NULL, NULL, NULL
                    FROM subscription_orders o
                    WHERE o.user_id = :userId AND o.status = 'COMPLETED' AND o.completed_at IS NOT NULL
                    UNION ALL
                    SELECT\s""" + EVENT_AT + """
                           , COALESCE(e.payload ->> 'period_type', '') <> 'TRIAL'
                             AND (:sandboxCountsAsPaid OR COALESCE(e.payload ->> 'environment', '') <> 'SANDBOX')
                             AND CASE WHEN jsonb_typeof(e.payload -> 'price') = 'number'
                                      THEN (e.payload ->> 'price')::numeric > 0 ELSE true END,
                           false, COALESCE(e.payload ->> 'store', ''), e.payload ->> 'product_id',
                           e.payload ->> 'transaction_id', NULL, NULL
                    FROM webhook_events e
                    WHERE e.provider = 'REVENUECAT' AND e.payload ->> 'app_user_id' = :appUserId
                      AND e.event_type IN ('INITIAL_PURCHASE', 'RENEWAL') AND e.status = 'PROCESSED'
                ) records
                ORDER BY at DESC, paid DESC LIMIT 1
                """,
                new MapSqlParameterSource("userId", userId).addValue("appUserId", userId.toString())
                        .addValue("sandboxCountsAsPaid", sandboxCountsAsPaid),
                (rs, i) -> new LatestCharge(rs.getObject("at", OffsetDateTime.class).toInstant(), rs.getBoolean("paid"),
                        rs.getBoolean("refunded"), rs.getString("store"), rs.getString("product_id"),
                        rs.getString("transaction_id"), rs.getString("plan_code"), rs.getString("billing_cycle")))
                .stream().findFirst();
    }

    /** The reason on the latest store expiry since {@code since}, or empty when none arrived. */
    public Optional<String> storeExpiryReason(UUID userId, Instant since) {
        return jdbc.queryForList("SELECT COALESCE(e.payload ->> 'expiration_reason', 'UNKNOWN') FROM webhook_events e "
                        + "WHERE e.provider = 'REVENUECAT' AND e.payload ->> 'app_user_id' = :appUserId "
                        + "AND e.event_type = 'EXPIRATION' AND " + EVENT_AT + " >= :since ORDER BY " + EVENT_AT + " DESC LIMIT 1",
                new MapSqlParameterSource("appUserId", userId.toString()).addValue("since", since.atOffset(ZoneOffset.UTC)),
                String.class).stream().findFirst();
    }

    /** Whether the store gave this transaction's money back: the two markers RevenueCatWebhookDispatcher goes by. */
    public boolean storeRefunded(UUID userId, String transactionId) {
        if (transactionId == null) return false;
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM webhook_events e
                    WHERE e.provider = 'REVENUECAT' AND e.payload ->> 'app_user_id' = :appUserId
                      AND e.event_type = 'CANCELLATION' AND e.payload ->> 'transaction_id' = :transactionId
                      AND (e.payload ->> 'cancel_reason' = 'CUSTOMER_SUPPORT'
                           OR CASE WHEN jsonb_typeof(e.payload -> 'price') = 'number'
                                   THEN (e.payload ->> 'price')::numeric < 0 ELSE false END))
                """, new MapSqlParameterSource("appUserId", userId.toString()).addValue("transactionId", transactionId),
                Boolean.class));
    }

    /** What our subscription log says ended it: the entry's reason, or the provider's own word when the lapsed
     *  subscription check ended it. Only entries written by billing code, never an admin's typed reason. */
    public List<String> loggedEndings(UUID subscriptionId, Instant since) {
        return jdbc.queryForList("""
                SELECT COALESCE(e.metadata ->> 'providerStatus', e.metadata ->> 'reason') FROM subscription_events e
                WHERE e.subscription_id = :subscriptionId AND e.created_at >= :since
                  AND (e.event_type = 'SUBSCRIPTION_CANCELLED'
                       OR (e.event_type = 'PLAN_CHANGED' AND e.metadata ->> 'reason' = 'CANCELLATION_PERIOD_ENDED'
                           AND e.metadata ->> 'toPlanId' IS NULL))
                  AND COALESCE(e.metadata ->> 'providerStatus', e.metadata ->> 'reason') IS NOT NULL
                ORDER BY e.created_at DESC
                """, new MapSqlParameterSource("subscriptionId", subscriptionId).addValue("since", since.atOffset(ZoneOffset.UTC)),
                String.class);
    }

    /** The plan and billing interval a store product was sold as, or empty for a product we do not know. */
    public Optional<StoreProduct> storeProduct(String productId, boolean android) {
        if (productId == null) return Optional.empty();
        return jdbc.query("""
                SELECT pl.code, ip.billing_cycle FROM iap_products ip JOIN plans pl ON pl.id = ip.plan_id
                WHERE ip.provider_product_id = :productId AND ip.platform = :platform
                ORDER BY ip.active DESC LIMIT 1
                """, new MapSqlParameterSource("productId", productId).addValue("platform", android ? "ANDROID" : "IOS"),
                (rs, i) -> new StoreProduct(rs.getString(1), rs.getString(2))).stream().findFirst();
    }

    public record StoreProduct(String planCode, String billingCycle) {}
}
