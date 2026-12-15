package com.finora.imports.jobs;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.sql.Timestamp;
import java.time.Instant;

/**
 * When the password notice job last saw saving statement passwords switched off and has not yet
 * given waiting holds back the time it cost (V381, one row). Set by
 * {@link LockedHoldPasswordNoticeService}; while it is set, {@link LockedHoldPasswordWaitService}
 * closes nothing, so a hold whose 7 days ran out during the gap is never closed before it gets them
 * back.
 */
@Component
public class LockedHoldPasswordWaitState {

    private final JdbcTemplate jdbc;

    public LockedHoldPasswordWaitState(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** When the gap began, or null when there is none to give back. */
    public Instant savingOffSince() {
        Timestamp since = jdbc.queryForObject(
                "SELECT saving_off_since FROM locked_hold_password_wait_state WHERE id = 1", Timestamp.class);
        return since == null ? null : since.toInstant();
    }

    /** Saving is off now: the gap began at {@code now} unless it had already begun. */
    void savingSeenOff(Instant now) {
        jdbc.update("UPDATE locked_hold_password_wait_state SET saving_off_since = COALESCE(saving_off_since, ?) "
                + "WHERE id = 1", Timestamp.from(now));
    }

    /** The gap that began at {@code since} has been given back. A gap that began later is kept. */
    void gapGivenBack(Instant since) {
        jdbc.update("UPDATE locked_hold_password_wait_state SET saving_off_since = NULL "
                + "WHERE id = 1 AND saving_off_since = ?", Timestamp.from(since));
    }
}
