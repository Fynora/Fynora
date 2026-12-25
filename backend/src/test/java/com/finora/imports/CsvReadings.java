package com.finora.imports;

import com.finora.dto.ImportDto.StagedRow;
import com.finora.dto.ImportDto.StagingResponse;
import com.finora.dto.ImportDto.VerificationReport;
import com.finora.imports.product.ProductDiscovery;
import com.finora.imports.trust.HoldDecision;
import com.finora.imports.trust.TrustPredicate;
import com.finora.repository.TransactionRepository;
import com.finora.service.CategorizationService;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

/** Reads a CSV's text as an upload is read, up to whether the file is held, for a user with nothing in
 *  their account yet. */
final class CsvReadings {

    private CsvReadings() {}

    static StagingResponse csv(String text) throws IOException {
        return generate(text).response();
    }

    static PreviewGenerator.CsvGenerationResult generate(String text) throws IOException {
        return generator().generateWithContext(UUID.randomUUID(), "statement.csv",
                new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8)));
    }

    /** For a test that reads many files: the mocks keep no record of their calls. */
    static PreviewGenerator generator() {
        CategorizationService cs = mock(CategorizationService.class, withSettings().stubOnly());
        var none = new CategorizationService.Suggestion("Uncategorized", "default", null, null, null);
        when(cs.suggestReadOnly(any(), any(), any(), any())).thenReturn(none);
        when(cs.suggestReadOnly(any(), any(), any(), any(), any())).thenReturn(none);
        when(cs.suggestReadOnly(any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(none);
        TransactionRepository tr = mock(TransactionRepository.class, withSettings().stubOnly());
        when(tr.findPotentialDuplicatesByUserAndAccountIdIn(any(), any(), any(), any(), any())).thenReturn(List.of());
        return new PreviewGenerator(new CsvParser(),
                new TransactionNormalizer(cs, new DuplicateDetector(tr, TestAccountRepositories.anyLive()), TestRuleEngines.empty()),
                new StatementValidator(ProductDiscovery.standard()),
                new ImportVerifier(new BalanceChainValidator(), new StatementTotalsValidator(), new SummaryTotalsValidator(),
                        new ColumnAmbiguityValidator(), new RowAccountingValidator(), new CreditCardStatementTotalsValidator(),
                        new CreditCardFlowReconciliationValidator(), new DescriptionCorruptionValidator()),
                TestRuleEngines.empty());
    }

    static HoldDecision hold(VerificationReport report) {
        return TrustPredicate.evaluate(List.of(report), List.of(), LocalDate.of(2026, 12, 25));
    }

    static List<BigDecimal> amounts(StagingResponse result) {
        return result.rows().stream().map(StagedRow::amount).toList();
    }

    static BigDecimal[] money(String... values) {
        return Arrays.stream(values).map(BigDecimal::new).toArray(BigDecimal[]::new);
    }
}
