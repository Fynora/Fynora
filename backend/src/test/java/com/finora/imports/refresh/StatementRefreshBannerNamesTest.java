package com.finora.imports.refresh;

import com.finora.dto.StatementRefreshDtos.RefreshOverview;
import com.finora.dto.StatementRefreshDtos.RefreshPendingStatement;
import com.finora.entity.Account;
import com.finora.imports.naming.StatementName;
import com.finora.imports.naming.StatementNames;
import com.finora.imports.passwords.StatementPasswordService;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.StatementRefreshPreviewRepository;
import com.finora.repository.StatementRefreshRunRepository;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** The statement-refresh banner ("These statements are password protected") carries the Fynora name. */
class StatementRefreshBannerNamesTest {

    private final StatementRefreshPreviewRepository previews = mock(StatementRefreshPreviewRepository.class);
    private final StatementRefreshRunRepository runs = mock(StatementRefreshRunRepository.class);
    private final StatementRefreshService refresh = mock(StatementRefreshService.class);
    private final StatementNames names = mock(StatementNames.class);
    private final StatementImportRepository statements = mock(StatementImportRepository.class);
    private final StatementRefreshUserService users = new StatementRefreshUserService(previews, runs,
            statements, mock(AccountRepository.class), refresh,
            mock(StatementPasswordService.class), names);
    private final UUID userId = UUID.randomUUID();

    private StatementRefreshPreviewRepository.PendingStatement pending(UUID id) {
        StatementRefreshPreviewRepository.PendingStatement p = mock(StatementRefreshPreviewRepository.PendingStatement.class);
        when(p.getStatementImportId()).thenReturn(id);
        when(p.getStatus()).thenReturn("NEEDS_PASSWORD");
        when(p.getFileName()).thenReturn("Credit%20Card%20Statement.pdf");
        when(p.getComputedAt()).thenReturn(Instant.now());
        return p;
    }

    @Test
    void eachBannerRowCarriesItsName_andOneWithoutAnAccountFallsBackToNull() {
        when(refresh.enabled()).thenReturn(true);
        UUID named = UUID.randomUUID();
        UUID unnamed = UUID.randomUUID();
        // Built first: making a mock inside thenReturn(...) leaves Mockito's stubbing unfinished.
        List<StatementRefreshPreviewRepository.PendingStatement> rows = List.of(pending(named), pending(unnamed));
        when(previews.pendingForUser(userId)).thenReturn(rows);
        when(runs.findFirstByStatementImportIdOrderByCreatedAtDesc(any())).thenReturn(Optional.empty());
        StatementName name = StatementName.of("Axis", Account.Type.CREDIT_CARD, null, "XXXX1234",
                LocalDate.parse("2026-10-24"), LocalDate.parse("2026-11-22"), Instant.parse("2026-12-21T06:00:00Z"), "PDF");
        when(names.forUser(userId)).thenReturn(Map.of(named, name));

        RefreshOverview overview = users.overview(userId);

        assertThat(overview.needsPassword()).hasSize(2);
        RefreshPendingStatement first = overview.needsPassword().get(0);
        assertThat(first.displayTitle()).isEqualTo("Axis Credit Card \u2022\u20221234");
        assertThat(first.displaySubtitle()).isEqualTo("Nov 2026 statement");
        assertThat(first.fileName()).isEqualTo("Credit%20Card%20Statement.pdf");
        RefreshPendingStatement second = overview.needsPassword().get(1);
        assertThat(second.displayTitle()).isNull();
        assertThat(second.fileName()).isEqualTo("Credit%20Card%20Statement.pdf");
        verify(names).forUser(userId);
    }

    @Test
    void anEmptyBanner_readsNoNames() {
        when(refresh.enabled()).thenReturn(true);
        when(previews.pendingForUser(userId)).thenReturn(List.of());
        assertThat(users.overview(userId).needsPassword()).isEmpty();
        verifyNoInteractions(names);
    }

    @Test
    void aRefreshThatCorrectsThePeriod_namesTheResultByTheNewPeriod() {
        when(refresh.enabled()).thenReturn(true);
        UUID id = UUID.randomUUID();
        StatementRefreshPreviewRepository.PendingStatement p = pending(id);
        when(p.getStatus()).thenReturn("CHANGES");
        when(p.getPeriodStart()).thenReturn(LocalDate.parse("2026-10-01"));
        when(p.getPeriodEnd()).thenReturn(LocalDate.parse("2026-10-31"));
        when(previews.pendingForUser(userId)).thenReturn(List.of(p)).thenReturn(List.of());
        when(runs.findFirstByStatementImportIdOrderByCreatedAtDesc(any())).thenReturn(Optional.empty());
        StatementName before = StatementName.of("Axis", Account.Type.SAVINGS, null, "XXXX1234",
                LocalDate.parse("2026-10-01"), LocalDate.parse("2026-10-31"), Instant.parse("2026-12-21T06:00:00Z"), "PDF");
        when(names.forUser(userId)).thenReturn(Map.of(id, before));

        UUID runId = UUID.randomUUID();
        when(refresh.refresh(userId, id, null)).thenReturn(new com.finora.dto.StatementRefreshOutcome(id,
                com.finora.entity.StatementRefreshRun.Status.APPLIED, 0, 0, 0, 2, null, null, runId));
        com.finora.entity.StatementRefreshRun run = mock(com.finora.entity.StatementRefreshRun.class);
        when(run.getStatus()).thenReturn(com.finora.entity.StatementRefreshRun.Status.APPLIED);
        when(runs.findById(runId)).thenReturn(Optional.of(run));
        // The refresh moved the period to November.
        com.finora.entity.StatementImport after = new com.finora.entity.StatementImport();
        after.setStatementPeriodStart(LocalDate.parse("2026-11-01"));
        after.setStatementPeriodEnd(LocalDate.parse("2026-11-30"));
        when(statements.findById(id)).thenReturn(Optional.of(after));
        StatementName now = StatementName.of("Axis", Account.Type.SAVINGS, null, "XXXX1234",
                LocalDate.parse("2026-11-01"), LocalDate.parse("2026-11-30"), Instant.parse("2026-12-21T06:00:00Z"), "PDF");
        when(names.of(after)).thenReturn(now);

        var result = users.refreshAll(userId).results().get(0);

        assertThat(result.displaySubtitle()).isEqualTo("Nov 2026 statement");
        assertThat(result.periodStart()).isEqualTo(LocalDate.parse("2026-11-01"));
        assertThat(result.periodEnd()).isEqualTo(LocalDate.parse("2026-11-30"));
    }
}
