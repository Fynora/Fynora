package com.finora.observability.jobs;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;

/**
 * Notices when the private trace repository's daily deletion job goes quiet. That job
 * ({@code retention.yml}) asks {@code TraceRetentionController} which stored statement copies belong
 * to customers who have since deleted their accounts, and deletes them. Each question it gets an
 * answer to is recorded here, and two days without one is Overdue, which emails the admins.
 *
 * <p>Why not rely on GitHub: the job's own alert is a step of the job, so a run GitHub never starts
 * raises nothing. From 19 to 31 October 2026 a billing block did exactly that, and no one was told.
 * The Background jobs page's own row for {@code retention.yml} needs a GitHub token that expires. This
 * depends on neither.
 *
 * <p>Two days: GitHub starts a daily run hours late, and the longest gap between two runs from
 * 1 November to 19 December 2026 was 29 hours, so one late night is not an alert and a missed day is.
 */
@Component
public class TraceRetentionCheckIn {

    private static final Logger log = LoggerFactory.getLogger(TraceRetentionCheckIn.class);

    static final String KEY = "TraceRetentionCheckIn";
    static final Duration SILENT_AFTER = Duration.ofDays(2);
    static final BackgroundJobCatalog.JobInfo INFO = new BackgroundJobCatalog.JobInfo("Statement copy deletion check-in",
            "GitHub's daily job asks Fynora which stored statement copies belong to deleted accounts, then deletes them.");
    static final String RUNS_URL =
            "https://github.com/Fynora/finora-statement-traces/actions/workflows/retention.yml";
    /** A shorter key leaves the endpoint off ({@code TraceRetentionController}), so nothing can report in. */
    public static final int MIN_KEY_LENGTH = 32;

    private final BackgroundJobStore store;
    private final boolean endpointOn;

    public TraceRetentionCheckIn(BackgroundJobStore store, @Value("${app.trace-retention.key:}") String key) {
        this.store = store;
        this.endpointOn = key.length() >= MIN_KEY_LENGTH;
    }

    /** Starts the two days' clock the first time this runs with the endpoint on, so a job that never
     *  reports at all is noticed too. Later starts leave the clock alone: a deploy must not reset it. */
    @EventListener(ApplicationReadyEvent.class)
    void onReady() {
        if (!endpointOn) return;
        try {
            store.startWatching(KEY, Instant.now());
        } catch (RuntimeException e) {
            log.warn("Could not start watching the trace retention job", e);
        }
    }

    /** The job asked its question and got an answer. Never throws: the answer matters more than this note of it. */
    public void answered(int references) {
        try {
            store.finished(KEY, "github", Instant.now(), JobOutcome.OK, 0, references, null);
        } catch (RuntimeException e) {
            log.warn("Could not record the trace retention job's check-in", e);
        }
    }

    JobSchedule schedule() {
        return new JobSchedule(KEY, SILENT_AFTER, null, null, "daily on GitHub; overdue after 2 days without a check-in",
                JobSchedule.Source.CHECK_IN, endpointOn ? null : "No key is set, so the deletion endpoint is off");
    }
}
