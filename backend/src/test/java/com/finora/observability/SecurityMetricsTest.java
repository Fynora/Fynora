package com.finora.observability;

import io.micrometer.core.instrument.Meter;
import io.micrometer.core.instrument.Metrics;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.parallel.Isolated;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

/**
 * {@link SecurityMetrics} on its own: which series exist at startup, what is and is not counted,
 * and what the tags hold. Whether a count reaches the Prometheus scrape of a running application
 * is {@code SecurityMetricsExportIT}'s question, and whether each call site calls it is answered
 * beside that call site's own tests.
 *
 * <p>{@link Isolated}: the counters live in Micrometer's process-wide registry, and unit test
 * classes run concurrently. Without it, another class's audit entry or refused upload would be
 * counted into the registry this class has attached.
 */
@Isolated
class SecurityMetricsTest {

    private SimpleMeterRegistry registry;

    @BeforeEach
    void attachARegistryTheWayTheApplicationDoes() {
        registry = new SimpleMeterRegistry();
        // Spring Boot adds the application's registry to the global one at startup; this is that step.
        Metrics.addRegistry(registry);
        new SecurityMetrics(registry);
    }

    @AfterEach
    void detach() {
        Metrics.removeRegistry(registry);
        registry.close();
    }

    @Test
    void everySeriesExistsAtZeroBeforeAnythingHasHappened() {
        // An alert on "any infected upload" reads increase() over this series. A series that first
        // appears already holding 1 gives increase() nothing to compare with, so the first event
        // after every restart would be missed.
        for (String action : SecurityMetrics.COUNTED_AUDIT_ACTIONS) {
            assertThat(SecurityCounterReader.auditEvents(registry, action)).as(action).isZero();
        }
        for (String scope : List.of("per_client", "auth_global")) {
            assertThat(SecurityCounterReader.rateLimitRefusals(registry, scope)).as(scope).isZero();
        }
        for (String provider : List.of("razorpay", "revenuecat", "setu")) {
            assertThat(SecurityCounterReader.webhookRejections(registry, provider)).as(provider).isZero();
        }
        for (String outcome : List.of("infected", "unavailable")) {
            assertThat(SecurityCounterReader.uploadScans(registry, outcome)).as(outcome).isZero();
        }
    }

    @Test
    void everyCountedActionIsOneTheApplicationReallyWrites() {
        // A name in the list that nothing writes (misspelt, or renamed at its call site later) is
        // a series that stays at zero for ever, and any alert reading it is silent with no sign
        // that it is broken. Every counted action must appear as a string literal somewhere in
        // the application other than the list itself.
        Path sources = Path.of("src/main/java");
        assertThat(sources).as("run from the backend module directory").isDirectory();
        StringBuilder everything = new StringBuilder();
        try (Stream<Path> files = Files.walk(sources)) {
            files.filter(p -> p.toString().endsWith(".java"))
                    .filter(p -> !p.endsWith(Path.of("observability", "SecurityMetrics.java")))
                    .forEach(p -> {
                        try {
                            everything.append(Files.readString(p));
                        } catch (IOException e) {
                            throw new UncheckedIOException(e);
                        }
                    });
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        String code = everything.toString();
        assertThat(code).as("the application sources were read").contains("auditService.record(");

        for (String action : SecurityMetrics.COUNTED_AUDIT_ACTIONS) {
            assertThat(code).as("no code writes the counted audit action %s", action)
                    .contains('"' + action + '"');
        }
    }

    @Test
    void theNumberOfSeriesIsFixed_soNoCallerCanGrowIt() {
        int expected = SecurityMetrics.COUNTED_AUDIT_ACTIONS.size()
                + SecurityMetrics.RateLimitScope.values().length
                + SecurityMetrics.WebhookProvider.values().length
                + SecurityMetrics.ScanOutcome.values().length;
        assertThat(registry.getMeters()).hasSize(expected);

        // Everything a caller can pass, passed. None of it may add a series.
        SecurityMetrics.auditEvent("LOGIN_FAILED");
        SecurityMetrics.auditEvent("BUDGET_DELETED");
        SecurityMetrics.auditEvent("login_failed");
        SecurityMetrics.auditEvent("LOGIN_FAILED\",action=\"ROLE_ASSIGNED");
        SecurityMetrics.auditEvent("");
        SecurityMetrics.auditEvent(null);
        for (SecurityMetrics.RateLimitScope scope : SecurityMetrics.RateLimitScope.values()) {
            SecurityMetrics.rateLimitRefused(scope);
        }
        for (SecurityMetrics.WebhookProvider provider : SecurityMetrics.WebhookProvider.values()) {
            SecurityMetrics.webhookSignatureRejected(provider);
        }
        for (SecurityMetrics.ScanOutcome outcome : SecurityMetrics.ScanOutcome.values()) {
            SecurityMetrics.uploadScan(outcome);
        }

        assertThat(registry.getMeters()).hasSize(expected);
    }

    @Test
    void aListedAuditActionIsCountedOncePerEntry() {
        SecurityMetrics.auditEvent("LOGIN_FAILED");
        SecurityMetrics.auditEvent("LOGIN_FAILED");
        SecurityMetrics.auditEvent("ROLE_ASSIGNED");

        assertThat(SecurityCounterReader.auditEvents(registry, "LOGIN_FAILED")).isEqualTo(2.0);
        assertThat(SecurityCounterReader.auditEvents(registry, "ROLE_ASSIGNED")).isEqualTo(1.0);
        assertThat(SecurityCounterReader.auditEvents(registry, "ACCOUNT_LOCKED")).isZero();
    }

    @Test
    void anAuditActionOutsideTheListIsNotCountedAnywhere() {
        double before = total();

        SecurityMetrics.auditEvent("BUDGET_DELETED");
        SecurityMetrics.auditEvent("USER_LOGIN");
        SecurityMetrics.auditEvent("login_failed");
        SecurityMetrics.auditEvent(null);

        assertThat(total()).isEqualTo(before);
    }

    @Test
    void eachOtherEventCountsUnderItsOwnTagOnly() {
        SecurityMetrics.rateLimitRefused(SecurityMetrics.RateLimitScope.AUTH_GLOBAL);
        SecurityMetrics.webhookSignatureRejected(SecurityMetrics.WebhookProvider.SETU);
        SecurityMetrics.uploadScan(SecurityMetrics.ScanOutcome.INFECTED);

        assertThat(SecurityCounterReader.rateLimitRefusals(registry, "auth_global")).isEqualTo(1.0);
        assertThat(SecurityCounterReader.rateLimitRefusals(registry, "per_client")).isZero();
        assertThat(SecurityCounterReader.webhookRejections(registry, "setu")).isEqualTo(1.0);
        assertThat(SecurityCounterReader.webhookRejections(registry, "razorpay")).isZero();
        assertThat(SecurityCounterReader.webhookRejections(registry, "revenuecat")).isZero();
        assertThat(SecurityCounterReader.uploadScans(registry, "infected")).isEqualTo(1.0);
        assertThat(SecurityCounterReader.uploadScans(registry, "unavailable")).isZero();
    }

    @Test
    void withNoRegistryAttachedACallDoesNothingAndDoesNotThrow() {
        // The state every plain unit test of a caller is in: no Spring context, nothing attached.
        Metrics.removeRegistry(registry);

        assertThatCode(() -> {
            SecurityMetrics.auditEvent("LOGIN_FAILED");
            SecurityMetrics.rateLimitRefused(SecurityMetrics.RateLimitScope.PER_CLIENT);
            SecurityMetrics.webhookSignatureRejected(SecurityMetrics.WebhookProvider.RAZORPAY);
            SecurityMetrics.uploadScan(SecurityMetrics.ScanOutcome.UNAVAILABLE);
        }).doesNotThrowAnyException();
        assertThat(SecurityCounterReader.auditEvents(registry, "LOGIN_FAILED")).isZero();
    }

    private double total() {
        double sum = 0;
        for (Meter meter : registry.getMeters()) {
            sum += meter.measure().iterator().next().getValue();
        }
        return sum;
    }
}
