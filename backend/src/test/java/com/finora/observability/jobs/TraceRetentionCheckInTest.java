package com.finora.observability.jobs;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

class TraceRetentionCheckInTest {

    private final BackgroundJobStore store = mock(BackgroundJobStore.class);

    @Test
    void aKeyTooShortToSwitchTheEndpointOn_isOffAndWatchesNothing() {
        TraceRetentionCheckIn checkIn = new TraceRetentionCheckIn(store, "k".repeat(31));

        checkIn.onReady();

        assertThat(checkIn.schedule().offReason()).isNotBlank();
        verifyNoInteractions(store);
    }

    @Test
    void aFullKeyStartsTheClock() {
        TraceRetentionCheckIn checkIn = new TraceRetentionCheckIn(store, "k".repeat(32));

        checkIn.onReady();

        assertThat(checkIn.schedule().offReason()).isNull();
        verify(store).startWatching(eq(TraceRetentionCheckIn.KEY), any());
    }

    /** The deletion must still get its answer, and the app must still start, when the note of it fails. */
    @Test
    void aFailedWriteNeverReachesTheCaller() {
        doThrow(new IllegalStateException("database down")).when(store).startWatching(any(), any());
        doThrow(new IllegalStateException("database down")).when(store)
                .finished(any(), any(), any(), any(), anyInt(), anyInt(), any());
        TraceRetentionCheckIn checkIn = new TraceRetentionCheckIn(store, "k".repeat(32));

        assertThatCode(checkIn::onReady).doesNotThrowAnyException();
        assertThatCode(() -> checkIn.answered(2)).doesNotThrowAnyException();
    }
}
