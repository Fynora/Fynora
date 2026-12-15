package com.finora.imports.jobs;

import com.finora.repository.HeldStatementRepository;
import com.finora.service.HeldStatementService;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.data.domain.Pageable;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** The password notices go only when the customer can act on them, and a gap in saving passwords is
 *  given back before anything else -- and kept open until every waiting hold has had it. */
class LockedHoldPasswordNoticeServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-15T10:00:00Z");
    private static final Instant GAP = Instant.parse("2026-12-12T10:00:00Z");

    private final HeldStatementRepository holds = mock(HeldStatementRepository.class);
    private final HeldStatementService heldStatementService = mock(HeldStatementService.class);
    private final LockedHoldPasswordWaitState state = mock(LockedHoldPasswordWaitState.class);
    private final LockedHoldPasswordNoticeService service =
            new LockedHoldPasswordNoticeService(holds, heldStatementService, state);

    private void asked(boolean saving) {
        when(heldStatementService.asksCustomerForPassword()).thenReturn(true);
        when(heldStatementService.customersCanAddPasswords()).thenReturn(saving);
    }

    @Test
    void whileCustomersAreNotAsked_nothingHappens() {
        when(heldStatementService.asksCustomerForPassword()).thenReturn(false);

        assertThat(service.run(NOW).any()).isFalse();
        verifyNoInteractions(holds, state);
    }

    @Test
    void whileSavingPasswordsIsOff_theGapIsRecorded_andNoNoticeGoes() {
        asked(false);

        service.run(NOW);

        verify(state).savingSeenOff(NOW);
        verifyNoInteractions(holds);
        verify(heldStatementService, never()).sendPasswordNoticeIfDue(anyString(), anyBoolean(), any());
    }

    @Test
    void whenSavingIsBack_theGapIsGivenBackFirst_thenCleared_thenAsksAndNoticesFollow() {
        asked(true);
        when(state.savingOffSince()).thenReturn(GAP);
        when(holds.findLockedHoldsWaitingForPassword()).thenReturn(List.of("HLD-2026-900001", "HLD-2026-900002"));
        when(heldStatementService.giveBackSavingGap(anyString(), eq(GAP), eq(NOW))).thenReturn(true);
        when(holds.findLockedHoldsNotAskedForPassword(any(Pageable.class))).thenReturn(List.of("HLD-2026-900003"));
        when(heldStatementService.askForPasswordIfNotAsked("HLD-2026-900003", NOW)).thenReturn(true);
        when(holds.findLockedHoldsDuePasswordNotice(eq(NOW.minus(HeldStatementService.PASSWORD_NOTICE_DELAY)),
                eq(false), any(Pageable.class))).thenReturn(List.of("HLD-2026-900004"));
        when(heldStatementService.sendPasswordNoticeIfDue("HLD-2026-900004", false, NOW)).thenReturn(true);
        when(holds.findLockedHoldsDuePasswordNotice(eq(NOW.minus(HeldStatementService.PASSWORD_REMINDER_AFTER)),
                eq(true), any(Pageable.class))).thenReturn(List.of("HLD-2026-900005"));
        when(heldStatementService.sendPasswordNoticeIfDue("HLD-2026-900005", true, NOW)).thenReturn(true);

        LockedHoldPasswordNoticeService.Result result = service.run(NOW);

        assertThat(result).isEqualTo(new LockedHoldPasswordNoticeService.Result(2, 1, 1, 1));
        InOrder order = inOrder(heldStatementService, state);
        order.verify(heldStatementService).giveBackSavingGap("HLD-2026-900001", GAP, NOW);
        order.verify(heldStatementService).giveBackSavingGap("HLD-2026-900002", GAP, NOW);
        order.verify(state).gapGivenBack(GAP);
        order.verify(heldStatementService).askForPasswordIfNotAsked("HLD-2026-900003", NOW);
        order.verify(heldStatementService).sendPasswordNoticeIfDue("HLD-2026-900004", false, NOW);
        order.verify(heldStatementService).sendPasswordNoticeIfDue("HLD-2026-900005", true, NOW);
    }

    @Test
    void aHoldThatCouldNotBeGivenItsTime_keepsTheGapOpen_soTheCloseStaysOff_andTheOthersStillGetIt() {
        asked(true);
        when(state.savingOffSince()).thenReturn(GAP);
        when(holds.findLockedHoldsWaitingForPassword()).thenReturn(List.of("HLD-2026-900001", "HLD-2026-900002"));
        when(heldStatementService.giveBackSavingGap("HLD-2026-900001", GAP, NOW))
                .thenThrow(new IllegalStateException("synthetic"));
        when(heldStatementService.giveBackSavingGap("HLD-2026-900002", GAP, NOW)).thenReturn(true);

        assertThat(service.run(NOW).givenBack()).isEqualTo(1);
        verify(state, never()).gapGivenBack(any());
    }

    @Test
    void oneHoldsFailedNotice_doesNotStopTheNext() {
        asked(true);
        when(holds.findLockedHoldsDuePasswordNotice(any(), eq(false), any(Pageable.class)))
                .thenReturn(List.of("HLD-2026-900001", "HLD-2026-900002"));
        when(heldStatementService.sendPasswordNoticeIfDue("HLD-2026-900001", false, NOW))
                .thenThrow(new IllegalStateException("synthetic"));
        when(heldStatementService.sendPasswordNoticeIfDue("HLD-2026-900002", false, NOW)).thenReturn(true);

        assertThat(service.run(NOW).notices()).isEqualTo(1);
    }
}
