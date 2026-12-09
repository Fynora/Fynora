package com.finora.observability;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Metrics;
import org.springframework.stereotype.Component;

import java.util.Locale;
import java.util.Set;

/**
 * Counters behind the security alerts in {@code ops/monitoring/alerts.yml} (security finding
 * FYN-03). Before this class the events below were written to the audit log or the application log
 * only, so nothing could raise an alert on them: a wave of failed sign-ins, a forged webhook, an
 * infected upload and a change to an admin's permissions all looked, to Prometheus, like a quiet
 * day.
 *
 * <h2>Static methods, on the global registry</h2>
 *
 * <p>Every other class in this package is injected. This one is called through static methods
 * because its callers ({@code AuditService}, {@code RateLimitFilter}, {@code UploadScanGate} and
 * the three webhook controllers) are built by hand in a large number of unit tests, and a new
 * constructor argument on each would have rewritten those tests for no gain. The methods write to
 * {@link Metrics#globalRegistry}, which Spring Boot adds the application's registry to at startup
 * ({@code management.metrics.use-global-registry}, on by default). In a test with no Spring
 * context the global registry is empty and every call is a no-op.
 * {@code SecurityMetricsExportIT} proves a call made this way reaches the scrape.
 *
 * <h2>Every series exists from startup, at zero</h2>
 *
 * <p>The constructor registers every series this class can ever produce. Without that, a counter
 * would first appear in a scrape already holding the value 1, and {@code increase()} over a series
 * that has only just appeared reports nothing, so an alert on "any infected upload" would miss the
 * first one after every restart.
 *
 * <h2>Tags are closed lists</h2>
 *
 * <p>Each tag takes a value from a fixed list in this file and from nowhere else: no user id, no
 * address, no path, no file name, nothing a caller of the API can choose. An audit action outside
 * {@link #COUNTED_AUDIT_ACTIONS} is not counted at all.
 */
@Component
public class SecurityMetrics {

    /**
     * The audit actions that are counted. Sign-in trouble and wrong one-time codes, the changes
     * that take an account over (password, email, phone, a hand-over to another owner), bulk reads
     * and removal of a customer's data, an admin reading a customer's data, and every change to
     * who is an admin and what an admin may do. Adding an action here creates one more time
     * series, so add only an action some alert or dashboard will read.
     *
     * <p>{@code SecurityMetricsTest} fails if a name here is one the application never writes: a
     * misspelt or renamed action would otherwise be a series that stays at zero for ever, and an
     * alert reading it would be silent without anyone knowing.
     *
     * <p>{@code BOOTSTRAP_CREATED} is counted but no alert reads it. It is written while the
     * application starts, before the first scrape, so its series first appears already holding 1
     * and {@code increase()} cannot see it; it is here for a dashboard to show.
     */
    static final Set<String> COUNTED_AUDIT_ACTIONS = Set.of(
            "LOGIN_FAILED",
            "ACCOUNT_LOCKED",
            "SUSPENDED_ACCOUNT_SIGN_IN",
            "INVALID_CURRENT_PASSWORD",
            "PHONE_CHANGE_REAUTH_FAILED",
            "INVALID_OTP",
            "OTP_ATTEMPTS_EXHAUSTED",
            "INVALID_EMAIL_CHANGE_TOKEN",
            "PASSWORD_RESET_REQUESTED",
            "PASSWORD_RESET",
            "PASSWORD_CHANGED",
            "EMAIL_CHANGED",
            "PHONE_NUMBER_CHANGED",
            "OTHER_SESSIONS_REVOKED",
            "DATA_EXPORT_REQUESTED",
            "ACCOUNT_DELETION_REQUESTED",
            "ACCOUNT_PURGE_REQUESTED_BY_ADMIN",
            "ACCOUNT_HANDED_TO_PROVEN_EMAIL_OWNER",
            "ADMIN_USER_DATA_VIEWED",
            "ADMIN_USER_DATA_LISTED",
            "BOOTSTRAP_CREATED",
            "USER_CREATED_BY_ADMIN",
            "ROLE_CREATED",
            "ROLE_UPDATED",
            "ROLE_DELETED",
            "ROLE_ASSIGNED",
            "ROLE_REVOKED",
            "ROLE_PERMISSION_GRANTED",
            "ROLE_PERMISSION_REVOKED",
            "PERMISSION_CREATED",
            "PERMISSION_UPDATED",
            "PERMISSION_DELETED",
            "ADMIN_MFA_ENABLED",
            "ADMIN_MFA_DISABLED",
            "ADMIN_MFA_RECOVERY_CODE_USED",
            "ADMIN_MFA_CHALLENGE_EXHAUSTED");

    /** Which limit refused a request. */
    public enum RateLimitScope {
        /** One client address went over its own allowance for an endpoint. */
        PER_CLIENT,
        /** The ceiling shared by every caller of the sign-in endpoints was reached. */
        AUTH_GLOBAL
    }

    /** Whose webhook arrived with a signature that did not verify. */
    public enum WebhookProvider { RAZORPAY, REVENUECAT, SETU }

    /** An upload scan that did not end in "clean". */
    public enum ScanOutcome {
        /** The scanner named the file as malware and the upload was refused. */
        INFECTED,
        /** The scanner could not be reached, whether the upload was then refused or let through. */
        UNAVAILABLE
    }

    public SecurityMetrics(MeterRegistry registry) {
        for (String action : COUNTED_AUDIT_ACTIONS) auditEventCounter(registry, action);
        for (RateLimitScope scope : RateLimitScope.values()) rateLimitCounter(registry, scope);
        for (WebhookProvider provider : WebhookProvider.values()) webhookCounter(registry, provider);
        for (ScanOutcome outcome : ScanOutcome.values()) uploadScanCounter(registry, outcome);
    }

    /** An audit entry was written. Counted only when its action is in {@link #COUNTED_AUDIT_ACTIONS}. */
    public static void auditEvent(String action) {
        if (action == null || !COUNTED_AUDIT_ACTIONS.contains(action)) return;
        auditEventCounter(Metrics.globalRegistry, action).increment();
    }

    /** A request was answered 429 by {@code RateLimitFilter}. */
    public static void rateLimitRefused(RateLimitScope scope) {
        rateLimitCounter(Metrics.globalRegistry, scope).increment();
    }

    /** A webhook was refused because its signature did not verify. */
    public static void webhookSignatureRejected(WebhookProvider provider) {
        webhookCounter(Metrics.globalRegistry, provider).increment();
    }

    /** An upload scan ended in something other than "clean". */
    public static void uploadScan(ScanOutcome outcome) {
        uploadScanCounter(Metrics.globalRegistry, outcome).increment();
    }

    private static Counter auditEventCounter(MeterRegistry registry, String action) {
        return Counter.builder("finora.security.audit_event")
                .description("A security-relevant audit entry was written")
                .tag("action", action)
                .register(registry);
    }

    private static Counter rateLimitCounter(MeterRegistry registry, RateLimitScope scope) {
        return Counter.builder("finora.security.rate_limit_refused")
                .description("A request was refused with 429 by the rate limit filter")
                .tag("scope", tagValue(scope))
                .register(registry);
    }

    private static Counter webhookCounter(MeterRegistry registry, WebhookProvider provider) {
        return Counter.builder("finora.security.webhook_signature_rejected")
                .description("A webhook was refused because its signature did not verify")
                .tag("provider", tagValue(provider))
                .register(registry);
    }

    private static Counter uploadScanCounter(MeterRegistry registry, ScanOutcome outcome) {
        return Counter.builder("finora.security.upload_scan")
                .description("An upload scan ended in something other than clean")
                .tag("outcome", tagValue(outcome))
                .register(registry);
    }

    private static String tagValue(Enum<?> value) {
        return value.name().toLowerCase(Locale.ROOT);
    }
}
