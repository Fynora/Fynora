package com.finora.notes;

import com.finora.repository.QuickNoteStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

/**
 * Deletes for good what is left of a quick note 90 days after the person removed it.
 *
 * <p>Removing a note blanks its words at once but keeps the row (amount, date, bank or cash), so that a save that
 * arrives again cannot bring the note back. That reason lasts as long as a phone might still hold the unsent save,
 * not for ever, and a person who removed a note does not expect any of it to be kept.
 *
 * <p>90 days, not fewer, because the count that decides whether to build the next step (design section 5) is run
 * about four weeks after the store build and counts removed notes too; it must still find them if it runs late.
 *
 * <p>Runs whatever the QUICK_NOTES switch says: the switch stops new notes, it must not stop deleting.
 *
 * <p>One statement, so several servers running it at the same minute do no harm.
 */
@Component
public class QuickNoteRemovedSweep {

    static final int KEEP_REMOVED_DAYS = 90;

    private static final Logger log = LoggerFactory.getLogger(QuickNoteRemovedSweep.class);

    private final QuickNoteStore notes;

    public QuickNoteRemovedSweep(QuickNoteStore notes) {
        this.notes = notes;
    }

    @Scheduled(cron = "0 55 3 * * *")
    public void scheduledSweep() {
        sweep(Instant.now());
    }

    void sweep(Instant now) {
        int erased = notes.eraseRemovedBefore(now.minus(KEEP_REMOVED_DAYS, ChronoUnit.DAYS));
        if (erased > 0) log.info("Quick notes: {} removed note(s) deleted for good.", erased);
    }
}
