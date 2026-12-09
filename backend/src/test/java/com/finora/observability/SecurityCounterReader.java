package com.finora.observability;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Reads one of {@link SecurityMetrics}' counters out of a registry, for the tests that prove each
 * call site counts. A test takes the value before and after its action and compares the two,
 * because the registry of a shared Spring context has been counting since the context started.
 */
public final class SecurityCounterReader {

    private SecurityCounterReader() {}

    /** The counter's current value. Fails when the series is not registered at all, which would
     *  mean {@link SecurityMetrics} no longer creates it at startup. */
    public static double count(MeterRegistry registry, String name, String tag, String value) {
        Counter counter = registry.find(name).tag(tag, value).counter();
        assertThat(counter)
                .as("%s{%s=\"%s\"} must exist from startup, at zero if nothing has happened", name, tag, value)
                .isNotNull();
        return counter.count();
    }

    public static double auditEvents(MeterRegistry registry, String action) {
        return count(registry, "finora.security.audit_event", "action", action);
    }

    public static double webhookRejections(MeterRegistry registry, String provider) {
        return count(registry, "finora.security.webhook_signature_rejected", "provider", provider);
    }

    public static double rateLimitRefusals(MeterRegistry registry, String scope) {
        return count(registry, "finora.security.rate_limit_refused", "scope", scope);
    }

    public static double uploadScans(MeterRegistry registry, String outcome) {
        return count(registry, "finora.security.upload_scan", "outcome", outcome);
    }
}
