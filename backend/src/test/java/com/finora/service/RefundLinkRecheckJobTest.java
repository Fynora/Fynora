package com.finora.service;

import com.finora.service.RefundLinkRecheckJob.Mode;
import com.finora.service.RefundLinkRecheckJob.Result;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** When the job runs, and that one customer's failure stops nobody else. */
class RefundLinkRecheckJobTest {

    private static final Result NOTHING_CHANGED = new Result(1, 0, 0, 0, 0, 0, 0, null);

    private final List<String> asked = new ArrayList<>();
    private final UUID first = new UUID(0, 1);
    private final UUID second = new UUID(0, 2);

    private RefundLinkRecheckJob job(String setting) {
        return new RefundLinkRecheckJob(setting, null, null, null, null, null, null, null, null, null, null) {
            @Override List<UUID> customersWithOldLinks() { return List.of(first, second); }
            @Override Optional<Result> recheck(UUID userId, Mode mode) {
                asked.add(mode + " " + userId.getLeastSignificantBits());
                if (userId.equals(first)) throw new IllegalStateException("made-up failure");
                return Optional.of(NOTHING_CHANGED);
            }
        };
    }

    @Test
    void offUntilTheSettingSaysOtherwise() {
        for (String setting : new String[] {"off", "", " ", "yes", "true", null}) job(setting).scheduledRun();
        assertThat(asked).isEmpty();
    }

    @Test
    void runsOncePerStart_andOneCustomersFailureStopsNobodyElse() {
        RefundLinkRecheckJob job = job("trial");
        job.scheduledRun();
        job.scheduledRun();
        assertThat(asked).containsExactly("TRIAL 1", "TRIAL 2");
    }

    @Test
    void theSettingIsReadInAnyCase() {
        job(" Apply ").scheduledRun();
        assertThat(asked).containsExactly("APPLY 1", "APPLY 2");
    }

    @Test
    void percentIsOfWhatWasThere_andSomethingFromNothingIsAWholeChange() {
        assertThat(RefundLinkRecheckJob.percent(new java.math.BigDecimal("30"), new java.math.BigDecimal("200"))).isEqualTo(15);
        assertThat(RefundLinkRecheckJob.percent(new java.math.BigDecimal("0.01"), new java.math.BigDecimal("200"))).isEqualTo(1);
        assertThat(RefundLinkRecheckJob.percent(new java.math.BigDecimal("5"), java.math.BigDecimal.ZERO)).isEqualTo(100);
        assertThat(RefundLinkRecheckJob.percent(java.math.BigDecimal.ZERO, java.math.BigDecimal.ZERO)).isZero();
    }
}
