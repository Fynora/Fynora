package com.finora.imports.jobs;

import com.finora.entity.HeldStatement;
import com.finora.exception.ApiException;
import com.finora.observability.jobs.BackgroundJobReport;
import com.finora.observability.jobs.BackgroundJobRunner;
import com.finora.observability.jobs.RecordedWhereItRuns;
import com.finora.repository.HeldStatementRepository;
import com.finora.service.HeldStatementService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.List;

/**
 * Closes a locked held statement whose password never arrived (owner's decision, 2026-12-15:
 * 7 days' wait). Rejected with {@link HeldStatement.RejectionCause#PASSWORD_NOT_PROVIDED}, so a
 * working password added afterwards still reopens it ({@link HeldStatementService#keepCustomerPassword}).
 *
 * <p>Everything is decided again under the review lock by {@link HeldStatementService#reject}, which
 * refuses this cause for a hold that has its password now: a password that lands while this runs
 * wins, and that hold is left open.
 *
 * <p>Off unless {@code app.locked-hold.password-wait.enabled}, and never while customers are not
 * asked for the password ({@code app.locked-hold.ask-customer.enabled}): it rejects customers'
 * statements, so it is switched on together with the emails that ask for the password first. Nor
 * while saving statement passwords is switched off: then no customer could have added it. Nor
 * until the holds have been given back the time that cost them ({@link LockedHoldPasswordWaitState},
 * {@link LockedHoldPasswordNoticeService}): a fresh 7 days after a gap of 24 hours or more, the lost
 * time after a shorter one (owner's decision, 2026-12-15).
 */
@Service
public class LockedHoldPasswordWaitService {

    private static final Logger log = LoggerFactory.getLogger(LockedHoldPasswordWaitService.class);

    /** Per run; a larger backlog drains over the following runs, oldest first. */
    static final int BATCH = 50;

    static final String REASON = "No password was added within 7 days, so the statement could not be checked.";

    private final HeldStatementRepository holds;
    private final HeldStatementService heldStatementService;
    private final LockedHoldPasswordWaitState state;

    @Value("${app.locked-hold.password-wait.enabled:false}")
    private boolean enabled;

    public LockedHoldPasswordWaitService(HeldStatementRepository holds, HeldStatementService heldStatementService,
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
                : backgroundJobRunner.recorded("LockedHoldPasswordWaitService.scheduled", work);
    }

    @Scheduled(fixedDelayString = "${app.locked-hold.password-wait.interval-ms:3600000}",
            initialDelayString = "${app.locked-hold.password-wait.initial-delay-ms:600000}")
    @RecordedWhereItRuns
    public void scheduled() {
        // Never closes a review for a password nobody was asked for, or one nobody could add.
        if (!enabled || !heldStatementService.asksCustomerForPassword()
                || !heldStatementService.customersCanAddPasswords()) {
            recorded(BackgroundJobReport::switchedOff).run();
            return;
        }
        recorded(() -> {
            int closed = closeExpired(Instant.now());
            if (closed > 0) log.info("Locked hold password wait: {} hold(s) closed.", closed);
        }).run();
    }

    /** @return how many holds were closed this run */
    public int closeExpired(Instant now) {
        if (!heldStatementService.asksCustomerForPassword() || !heldStatementService.customersCanAddPasswords()) {
            return 0;
        }
        // Saving passwords was off and the holds have not had that time back yet
        // (LockedHoldPasswordNoticeService): a hold whose 7 days ran out during the gap is not
        // closed before it gets them.
        if (state.savingOffSince() != null) return 0;
        List<HeldStatement> due = holds.findLockedHoldsPastPasswordWait(
                now.minus(HeldStatementService.PASSWORD_WAIT), PageRequest.of(0, BATCH));
        int closed = 0;
        for (HeldStatement candidate : due) {
            // Its password arrived since the query ran: left open. (One arriving after this check is
            // caught by reject itself, under the review lock.)
            if (!heldStatementService.isLockedWithoutPassword(candidate)) continue;
            try {
                heldStatementService.reject(null, candidate.getHeldId(), REASON,
                        HeldStatement.RejectionCause.PASSWORD_NOT_PROVIDED);
                closed++;
            } catch (ApiException e) {
                // Decided meanwhile, or its password arrived: nothing to close.
                log.info("Locked hold {} not closed: {}", candidate.getHeldId(), e.getMessage());
            } catch (RuntimeException e) {
                BackgroundJobReport.itemFailed(e);
                log.warn("Locked hold {} could not be closed; will retry next run", candidate.getHeldId(), e);
            }
        }
        return closed;
    }
}
