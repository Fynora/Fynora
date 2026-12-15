package com.finora.imports.jobs;

import com.finora.observability.jobs.BackgroundJobReport;
import com.finora.observability.jobs.BackgroundJobRunner;
import com.finora.observability.jobs.RecordedWhereItRuns;
import com.finora.repository.HeldStatementRepository;
import com.finora.service.HeldStatementService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.List;
import java.util.function.Predicate;

/**
 * Asks customers for the password of their locked held statements (V381; owner's decisions,
 * 2026-12-15): the "password needed" notice 30 minutes after the ask, one reminder 2 days after it,
 * and a fresh notice when saving passwords comes back after a long gap. The 7-day close and its own
 * notice are {@link LockedHoldPasswordWaitService}'s.
 *
 * <p>Runs only while customers are asked ({@code app.locked-hold.ask-customer.enabled}). Each run:
 * <ol>
 *   <li>Saving passwords off: records when that was first seen and sends nothing -- nobody could
 *       act on a notice.</li>
 *   <li>Saving back on after a gap: gives every waiting hold back what the gap cost
 *       ({@link HeldStatementService#giveBackSavingGap}) before anything else, then clears the gap,
 *       which lets the 7-day close run again.</li>
 *   <li>Asks holds opened before customers were asked: their 7 days start now.</li>
 *   <li>Sends the notices and reminders that are due.</li>
 * </ol>
 * Every per-hold step is decided again under the review lock, and each notice is keyed on the job
 * and its ask round, so a second instance or a rerun sends nothing twice.
 */
@Service
public class LockedHoldPasswordNoticeService {

    private static final Logger log = LoggerFactory.getLogger(LockedHoldPasswordNoticeService.class);

    /** Per kind per run; a larger backlog drains over the following runs, oldest first. */
    static final int BATCH = 50;

    private final HeldStatementRepository holds;
    private final HeldStatementService heldStatementService;
    private final LockedHoldPasswordWaitState state;

    /** On by default: customers being asked ({@code app.locked-hold.ask-customer.enabled}) is the
     *  switch that matters. Off in the test profile only, against cross-test pollution. */
    @org.springframework.beans.factory.annotation.Value("${app.locked-hold.password-notice.enabled:true}")
    private boolean enabled = true;

    public LockedHoldPasswordNoticeService(HeldStatementRepository holds, HeldStatementService heldStatementService,
                                           LockedHoldPasswordWaitState state) {
        this.holds = holds;
        this.heldStatementService = heldStatementService;
        this.state = state;
    }

    /** Records the run (Background jobs page); absent in unit tests. */
    private BackgroundJobRunner backgroundJobRunner;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setBackgroundJobRunner(BackgroundJobRunner backgroundJobRunner) {
        this.backgroundJobRunner = backgroundJobRunner;
    }

    private Runnable recorded(Runnable work) {
        return backgroundJobRunner == null ? work
                : backgroundJobRunner.recorded("LockedHoldPasswordNoticeService.scheduled", work);
    }

    @Scheduled(fixedDelayString = "${app.locked-hold.password-notice.interval-ms:300000}",
            initialDelayString = "${app.locked-hold.password-notice.initial-delay-ms:60000}")
    @RecordedWhereItRuns
    public void scheduled() {
        if (!enabled || !heldStatementService.asksCustomerForPassword()) {
            recorded(BackgroundJobReport::switchedOff).run();
            return;
        }
        recorded(() -> {
            Result result = run(Instant.now());
            if (result.any()) log.info("Locked hold password notices: {}", result);
        }).run();
    }

    /** What one run did. */
    public record Result(int givenBack, int asked, int notices, int reminders) {
        boolean any() { return givenBack + asked + notices + reminders > 0; }
    }

    public Result run(Instant now) {
        if (!heldStatementService.asksCustomerForPassword()) return new Result(0, 0, 0, 0);
        if (!heldStatementService.customersCanAddPasswords()) {
            state.savingSeenOff(now);
            return new Result(0, 0, 0, 0);
        }
        int givenBack = 0;
        Instant gapSince = state.savingOffSince();
        if (gapSince != null) {
            // Every waiting hold before the gap is cleared: while one could not be given its time,
            // the gap stays set, the close stays off, and the next run tries again. (A hold given
            // time twice that way only gets more, never less -- see giveBackSavingGap.)
            Count gap = each(holds.findLockedHoldsWaitingForPassword(),
                    heldId -> heldStatementService.giveBackSavingGap(heldId, gapSince, now), "given back time");
            givenBack = gap.done();
            if (gap.failed() == 0) state.gapGivenBack(gapSince);
        }
        int asked = each(holds.findLockedHoldsNotAskedForPassword(PageRequest.of(0, BATCH)),
                heldId -> heldStatementService.askForPasswordIfNotAsked(heldId, now), "asked").done();
        int notices = each(holds.findLockedHoldsDuePasswordNotice(
                        now.minus(HeldStatementService.PASSWORD_NOTICE_DELAY), false, PageRequest.of(0, BATCH)),
                heldId -> heldStatementService.sendPasswordNoticeIfDue(heldId, false, now), "sent its notice").done();
        int reminders = each(holds.findLockedHoldsDuePasswordNotice(
                        now.minus(HeldStatementService.PASSWORD_REMINDER_AFTER), true, PageRequest.of(0, BATCH)),
                heldId -> heldStatementService.sendPasswordNoticeIfDue(heldId, true, now), "sent its reminder").done();
        return new Result(givenBack, asked, notices, reminders);
    }

    private record Count(int done, int failed) {}

    /** One hold's failure is logged and retried next run; it never stops the others. */
    private static Count each(List<String> heldIds, Predicate<String> step, String what) {
        int done = 0;
        int failed = 0;
        for (String heldId : heldIds) {
            try {
                if (step.test(heldId)) done++;
            } catch (RuntimeException e) {
                failed++;
                BackgroundJobReport.itemFailed(e);
                log.warn("Locked hold {} not {}; will retry next run", heldId, what, e);
            }
        }
        return new Count(done, failed);
    }
}
