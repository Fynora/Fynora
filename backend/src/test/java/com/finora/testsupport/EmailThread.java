package com.finora.testsupport;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.Executor;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

/** Waits for the emails handed to {@code authEmailExecutor} to finish, so a test can count what they
 *  recorded. They are handed over before the call under test returns, so once the pool has nothing
 *  queued or running there is no later one still to come. */
public final class EmailThread {

    private EmailThread() {}

    public static void waitUntilDone(Executor authEmailExecutor) {
        var pool = ((ThreadPoolTaskExecutor) authEmailExecutor).getThreadPoolExecutor();
        long submitted = pool.getTaskCount();
        long deadline = System.nanoTime() + 15_000_000_000L;
        while (pool.getCompletedTaskCount() < submitted && System.nanoTime() < deadline) {
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            }
        }
        assertThat(pool.getCompletedTaskCount()).as("emails finished").isGreaterThanOrEqualTo(submitted);
    }
}
