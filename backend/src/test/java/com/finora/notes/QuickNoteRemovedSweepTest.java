package com.finora.notes;

import com.finora.repository.QuickNoteStore;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

/** When the sweep deletes. Which rows that reaches is QuickNoteStoreIT's. */
class QuickNoteRemovedSweepTest {

    @Test
    void deletesWhatWasRemovedMoreThan90DaysAgo() {
        QuickNoteStore notes = mock(QuickNoteStore.class);
        Instant now = Instant.parse("2026-12-31T03:55:00Z");

        new QuickNoteRemovedSweep(notes).sweep(now);

        verify(notes).eraseRemovedBefore(now.minus(90, ChronoUnit.DAYS));
    }
}
