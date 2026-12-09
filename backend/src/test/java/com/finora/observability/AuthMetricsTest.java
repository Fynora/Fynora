package com.finora.observability;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The part of {@link AuthMetrics} an alert depends on: the two refresh-token theft counters exist,
 * at zero, from the moment the bean is built. {@code AuthMetricsExportIT} proves the counters reach
 * the scrape once they have been incremented; it cannot see whether they were there before that.
 */
class AuthMetricsTest {

    @Test
    void theTwoTheftCountersExistAtZeroBeforeAnyTheftHasHappened() {
        // RefreshTokenReuseDetected reads increase() over these. A series that first appears
        // already holding 1 gives increase() nothing to compare with, so without this the first
        // theft response after every restart would raise no alert.
        SimpleMeterRegistry registry = new SimpleMeterRegistry();

        new AuthMetrics(registry);

        Counter reused = registry.find("finora.auth.refresh_reused").counter();
        Counter bothCopies = registry.find("finora.auth.refresh_both_copies_used").counter();
        assertThat(reused).as("finora.auth.refresh_reused is registered at startup").isNotNull();
        assertThat(bothCopies).as("finora.auth.refresh_both_copies_used is registered at startup").isNotNull();
        assertThat(reused.count()).isZero();
        assertThat(bothCopies.count()).isZero();
    }

    @Test
    void eachTheftResponseRaisesItsOwnCounterByOne() {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        AuthMetrics metrics = new AuthMetrics(registry);

        metrics.refreshReused();
        metrics.refreshReused();
        metrics.refreshBothCopiesUsed();

        assertThat(registry.get("finora.auth.refresh_reused").counter().count()).isEqualTo(2.0);
        assertThat(registry.get("finora.auth.refresh_both_copies_used").counter().count()).isEqualTo(1.0);
    }
}
