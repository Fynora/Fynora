package com.finora.observability.jobs;

import java.time.Instant;

/** One job as the Background jobs page shows it; {@code state} is worked out when asked. */
public record BackgroundJobDto(
        String key,
        String name,
        String purpose,
        String schedule,
        JobState state,
        Instant lastStartedAt,
        Instant lastFinishedAt,
        Instant lastSuccessAt,
        int lastFailedItems,
        int lastHandled,
        int consecutiveFailures,
        Instant brokenSince,
        boolean running,
        /** BACKEND, GITHUB (part 2) or CHECK_IN (a job elsewhere that reports to Fynora). */
        String source,
        /** The GitHub run's page, for GitHub rows; the workflow's page, for a check-in; null otherwise. */
        String runUrl,
        /** Why a row is Off on purpose (for example a GitHub workflow waiting for a token); null otherwise. */
        String offReason
) {}
