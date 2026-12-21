package com.finora.imports.refresh;

import com.finora.config.BuildVersionResolver;
import com.finora.entity.Account;
import com.finora.entity.StatementImport;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.ImportService;
import com.finora.imports.passwords.StatementPasswordService;
import com.finora.imports.storage.StatementContentService;
import com.finora.reader.StatementReaderUnavailableException;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportExcludedRowRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.StatementRefreshPreviewRepository;
import com.finora.repository.StatementRefreshRunRepository;
import com.finora.repository.TransactionRepository;
import com.finora.service.AuditService;
import com.finora.service.CategorizationService;
import com.finora.service.ReconciliationService;
import com.finora.service.RecurringService;
import com.finora.transactions.TransactionService;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionStatus;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * FYN-04: a refresh that could not reach the statement reader is "busy, try again", not a failed
 * run. A FAILED run is not only the wrong answer: it also takes the statement off the update banner
 * ({@code StatementRefreshUserService.notAlreadyTried}), so the person could no longer apply the fix
 * at all.
 */
class StatementRefreshReaderOutageTest {

    private final StatementImportRepository statements = mock(StatementImportRepository.class);
    private final AccountRepository accounts = mock(AccountRepository.class);
    private final StatementRefreshRunRepository runs = mock(StatementRefreshRunRepository.class);
    private final StatementContentService content = mock(StatementContentService.class);
    private final ImportService importService = mock(ImportService.class);
    private final PlatformTransactionManager txManager = mock(PlatformTransactionManager.class);
    private final UUID userId = UUID.randomUUID();
    private final UUID statementId = UUID.randomUUID();
    private final StatementPasswordService passwords = mock(StatementPasswordService.class);

    private StatementRefreshService refreshService() throws Exception {
        return refreshService(new com.finora.imports.pdf.LocalStatementPdfChecks(), true);
    }

    private StatementRefreshService refreshService(com.finora.imports.pdf.StatementPdfChecks pdf,
                                                   boolean parseFindsReaderDown) throws Exception {
        when(txManager.getTransaction(any())).thenReturn(mock(TransactionStatus.class));
        StatementImport statement = new StatementImport();
        ReflectionTestUtils.setField(statement, "id", statementId);
        statement.setUserId(userId);
        statement.setAccountId(UUID.randomUUID());
        statement.setSourceFormat("PDF");
        statement.setFileName("statement.pdf");
        when(statements.findById(statementId)).thenReturn(Optional.of(statement));
        when(accounts.findById(any())).thenReturn(Optional.of(new Account()));
        when(content.read(any())).thenReturn(new byte[] {1});
        if (parseFindsReaderDown) {
            when(importService.parseAndStageAnyFormat(any(), any(), any(), any(), any(), any(), anyBoolean()))
                    .thenThrow(new StatementReaderUnavailableException("down"));
        }
        BuildVersionResolver build = mock(BuildVersionResolver.class);
        when(build.currentCommit()).thenReturn("build1");
        StatementRefreshService service = new StatementRefreshService(statements, accounts,
                mock(TransactionRepository.class), runs, mock(StatementImportExcludedRowRepository.class),
                new StatementRefreshInputs(mock(TransactionRepository.class),
                        mock(StatementImportExcludedRowRepository.class), accounts),
                content, importService, mock(TransactionService.class), mock(CategorizationService.class),
                mock(ReconciliationService.class), mock(RecurringService.class), mock(AuditService.class), build,
                txManager, passwords, pdf);
        ReflectionTestUtils.setField(service, "enabled", true);
        return service;
    }

    @Test
    void aRefreshThatCannotReachTheReaderIsBusy_andRecordsNoRun() throws Exception {
        StatementRefreshService service = refreshService();

        ApiException busy = catchThrowableOfType(ApiException.class,
                () -> service.refresh(userId, statementId, null));

        assertThat(busy.getCode()).isEqualTo(ErrorCode.IMPORT_SYSTEM_BUSY);
        verify(runs, never()).save(any());
    }

    /**
     * FYN-04 phase 2: the re-read worked, then the reader went down before the password check that
     * decides whether to keep the password. Busy, nothing applied, no run recorded, nothing saved.
     */
    @Test
    void aPasswordCheckThatCannotReachTheReaderIsBusy_andSavesNothing() throws Exception {
        com.finora.imports.pdf.StatementPdfChecks down = mock(com.finora.imports.pdf.StatementPdfChecks.class);
        when(down.needsPassword(any())).thenThrow(new StatementReaderUnavailableException("down"));
        when(passwords.enabled()).thenReturn(true);
        StatementRefreshService service = refreshService(down, false);

        ApiException busy = catchThrowableOfType(ApiException.class,
                () -> service.refresh(userId, statementId, "synthetic-pw", true));

        assertThat(busy.getCode()).isEqualTo(ErrorCode.IMPORT_SYSTEM_BUSY);
        verify(runs, never()).save(any());
        verify(passwords, never()).saveForStatement(any(), any(), any());
    }

    @Test
    void updateAllStopsAtBusy_neverCallingItNoLongerAvailable() {
        StatementRefreshPreviewRepository previews = mock(StatementRefreshPreviewRepository.class);
        StatementRefreshService refresh = mock(StatementRefreshService.class);
        when(refresh.enabled()).thenReturn(true);
        StatementRefreshPreviewRepository.PendingStatement pending = mock(StatementRefreshPreviewRepository.PendingStatement.class);
        when(pending.getStatementImportId()).thenReturn(statementId);
        when(pending.getStatus()).thenReturn("CHANGES");
        when(pending.getComputedAt()).thenReturn(Instant.now());
        when(previews.pendingForUser(userId)).thenReturn(List.of(pending));
        when(runs.findFirstByStatementImportIdOrderByCreatedAtDesc(statementId)).thenReturn(Optional.empty());
        when(refresh.refresh(userId, statementId, null)).thenThrow(new ApiException(ErrorCode.IMPORT_SYSTEM_BUSY));
        StatementRefreshUserService users = new StatementRefreshUserService(previews, runs, statements, accounts,
                refresh, mock(StatementPasswordService.class), mock(com.finora.imports.naming.StatementNames.class));

        ApiException busy = catchThrowableOfType(ApiException.class, () -> users.refreshAll(userId));

        assertThat(busy.getCode()).isEqualTo(ErrorCode.IMPORT_SYSTEM_BUSY);
    }
}
