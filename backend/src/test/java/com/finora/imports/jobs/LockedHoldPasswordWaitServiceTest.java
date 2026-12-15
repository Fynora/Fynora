package com.finora.imports.jobs;

import com.finora.entity.HeldStatement;
import com.finora.repository.HeldStatementRepository;
import com.finora.service.HeldStatementService;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Pageable;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** The 7-day wait never closes a review for a password the customer had no way to add. */
class LockedHoldPasswordWaitServiceTest {

    private final HeldStatementRepository holds = mock(HeldStatementRepository.class);
    private final HeldStatementService heldStatementService = mock(HeldStatementService.class);
    private final LockedHoldPasswordWaitState state = mock(LockedHoldPasswordWaitState.class);
    private final LockedHoldPasswordWaitService service = new LockedHoldPasswordWaitService(holds, heldStatementService, state);

    @Test
    void whileSavingPasswordsIsSwitchedOff_nothingIsClosed() {
        when(heldStatementService.asksCustomerForPassword()).thenReturn(true);
        when(heldStatementService.customersCanAddPasswords()).thenReturn(false);

        assertThat(service.closeExpired(Instant.now())).isZero();
        verifyNoInteractions(holds);
        verify(heldStatementService, never()).reject(any(), anyString(), anyString(), any());
    }

    @Test
    void whileCustomersAreNotAsked_nothingIsClosed() {
        when(heldStatementService.asksCustomerForPassword()).thenReturn(false);
        when(heldStatementService.customersCanAddPasswords()).thenReturn(true);

        assertThat(service.closeExpired(Instant.now())).isZero();
        verifyNoInteractions(holds);
    }

    @Test
    void onceAskedAndSavingIsOn_aHoldPastItsWaitIsClosedForWantOfThePassword() {
        when(heldStatementService.asksCustomerForPassword()).thenReturn(true);
        when(heldStatementService.customersCanAddPasswords()).thenReturn(true);
        HeldStatement due = mock(HeldStatement.class);
        when(due.getHeldId()).thenReturn("HLD-2026-900001");
        when(holds.findLockedHoldsPastPasswordWait(any(Instant.class), any(Pageable.class))).thenReturn(List.of(due));
        when(heldStatementService.isLockedWithoutPassword(due)).thenReturn(true);

        assertThat(service.closeExpired(Instant.now())).isEqualTo(1);
        verify(heldStatementService).reject(eq(null), eq("HLD-2026-900001"), anyString(),
                eq(HeldStatement.RejectionCause.PASSWORD_NOT_PROVIDED));
    }

    @Test
    void whileHoldsHaveNotHadTheTimeAGapInSavingCostThem_nothingIsClosed() {
        when(heldStatementService.asksCustomerForPassword()).thenReturn(true);
        when(heldStatementService.customersCanAddPasswords()).thenReturn(true);
        when(state.savingOffSince()).thenReturn(Instant.parse("2026-12-10T00:00:00Z"));

        assertThat(service.closeExpired(Instant.now())).isZero();
        verifyNoInteractions(holds);
    }
}
