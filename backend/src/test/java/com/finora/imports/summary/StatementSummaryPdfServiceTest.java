package com.finora.imports.summary;

import com.finora.entity.FeatureEntitlement;
import com.finora.entity.StatementImport;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.service.BankManagementService;
import com.finora.service.EntitlementService;
import com.finora.service.ReportService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** The order of the summary's checks, and the row limit at its exact edge. */
class StatementSummaryPdfServiceTest {

    private final StatementImportRepository statements = mock(StatementImportRepository.class);
    private final TransactionRepository transactions = mock(TransactionRepository.class);
    private final AccountRepository accounts = mock(AccountRepository.class);
    private final EntitlementService entitlements = mock(EntitlementService.class);
    private final StatementSummaryPdf pdf = mock(StatementSummaryPdf.class);
    private final StatementSummaryPdfService service = new StatementSummaryPdfService(statements, transactions,
            mock(CategoryRepository.class), accounts, mock(BankManagementService.class), entitlements,
            mock(ReportService.class), pdf, Clock.fixed(Instant.parse("2026-12-21T06:00:00Z"), ZoneOffset.UTC));
    private final UUID userId = UUID.randomUUID();
    private final UUID statementId = UUID.randomUUID();

    @BeforeEach
    void ownersStatement() {
        StatementImport si = new StatementImport();
        si.setUserId(userId);
        si.setAccountId(UUID.randomUUID());
        si.setSourceFormat("PDF");
        when(statements.findById(statementId)).thenReturn(Optional.of(si));
        when(accounts.findByIdAndUserIdIncludingDeleted(any(), any())).thenReturn(Optional.empty());
        when(pdf.render(any())).thenReturn(new byte[] {1});
    }

    @Test
    void anotherCustomersStatement_isRefusedBeforeThePlanOrRowsAreRead() {
        ApiException e = catchThrowableOfType(ApiException.class, () -> service.build(UUID.randomUUID(), statementId));
        assertThat(e.getStatus().value()).isEqualTo(403);
        verifyNoInteractions(entitlements, transactions, pdf);
    }

    @Test
    void withoutPlus_isRefusedBeforeTheRowsAreRead() {
        when(entitlements.hasEntitlement(userId, FeatureEntitlement.STATEMENT_SUMMARY_PDF)).thenReturn(false);
        ApiException e = catchThrowableOfType(ApiException.class, () -> service.build(userId, statementId));
        assertThat(e.getCode()).isEqualTo(ErrorCode.ENTITLEMENT_REQUIRED);
        verifyNoInteractions(transactions, pdf);
    }

    @Test
    void oneRowOverTheLimit_isRefusedWithoutReadingTheRows() {
        when(entitlements.hasEntitlement(userId, FeatureEntitlement.STATEMENT_SUMMARY_PDF)).thenReturn(true);
        when(transactions.countByStatementImportId(statementId)).thenReturn((long) StatementSummaryPdfService.MAX_ROWS + 1);
        ApiException e = catchThrowableOfType(ApiException.class, () -> service.build(userId, statementId));
        assertThat(e.getCode()).isEqualTo(ErrorCode.STATEMENT_SUMMARY_TOO_LARGE);
        verify(transactions, never()).findByStatementImportId(any());
        verifyNoInteractions(pdf);
    }

    @Test
    void exactlyTheLimit_isBuilt_andAStatementWithNoAccountGetsAPlainName() {
        when(entitlements.hasEntitlement(userId, FeatureEntitlement.STATEMENT_SUMMARY_PDF)).thenReturn(true);
        when(transactions.countByStatementImportId(statementId)).thenReturn((long) StatementSummaryPdfService.MAX_ROWS);
        when(transactions.findByStatementImportId(statementId)).thenReturn(List.of());
        StatementSummaryPdfService.SummaryFile file = service.build(userId, statementId);
        assertThat(file.fileName()).isEqualTo("Fynora_Statement_Summary.pdf");
        assertThat(file.content()).containsExactly(1);
    }

    @Test
    void planBadge_namesOnlyThePlansItKnows() {
        assertThat(StatementSummaryPdfService.planBadge("PLUS")).isEqualTo("PLUS");
        assertThat(StatementSummaryPdfService.planBadge("PREMIUM")).isEqualTo("PREMIUM");
        assertThat(StatementSummaryPdfService.planBadge("FREE")).isNull();
        assertThat(StatementSummaryPdfService.planBadge("SOMETHING_NEW")).isNull();
        assertThat(StatementSummaryPdfService.planBadge(null)).isNull();
    }
}
