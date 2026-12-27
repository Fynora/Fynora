package com.finora.imports;

import com.finora.dto.ImportDto.RowDiscrepancy;
import com.finora.dto.ImportDto.StagingResponse;
import com.finora.dto.ImportDto.VerificationFinding;
import com.finora.dto.ImportDto.VerificationReport;
import com.finora.entity.StatementImport;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class LatestMonthImportTest {

    private static final FreeLatestMonth.Month JUNE =
            new FreeLatestMonth.Month(LocalDate.of(2026, 6, 1), LocalDate.of(2026, 6, 30));

    @Test
    void onlyAMarkedStatementHasAMonth() {
        StatementImport s = new StatementImport();
        s.setStatementPeriodStart(JUNE.from());
        s.setStatementPeriodEnd(JUNE.to());
        assertThat(LatestMonthImport.monthOf(s)).isNull();
        s.setLatestMonthOnly(true);
        assertThat(LatestMonthImport.monthOf(s)).isEqualTo(JUNE);
    }

    /** The whole file's row numbers would mark the wrong transactions in one month's list. */
    @Test
    void theWholeFilesChecksAreKept_withoutTheirRowNumbers() {
        VerificationReport report = new VerificationReport(List.of(
                new VerificationFinding("BALANCE_CHAIN", "WARNING", Map.of("checked", 9, "discrepancies",
                        List.of(new RowDiscrepancy(4, 4, BigDecimal.ONE, BigDecimal.TEN, BigDecimal.TEN)))),
                new VerificationFinding("DESCRIPTION_CORRUPTION", "WARNING", Map.of("outliers",
                        List.of(Map.of("rowIndex", 1, "displayIndex", 1, "length", 200)))),
                new VerificationFinding("CONTENT_INTEGRITY", "WARNING", Map.of("pages", List.of(2, 3)))),
                true, "TEXT", null);

        VerificationReport month = LatestMonthImport.onlyMonth(
                new StagingResponse(List.of(), 0, 0, null, List.of(), report), JUNE).verification();

        assertThat(month.headerReconstructionUncertain()).isTrue();
        assertThat(month.findings()).extracting(VerificationFinding::rule)
                .containsExactly("BALANCE_CHAIN", "DESCRIPTION_CORRUPTION", "CONTENT_INTEGRITY");
        assertThat(month.findings().toString()).doesNotContain("displayIndex");
        assertThat(month.findings().get(0).details()).containsEntry("checked", 9);
        assertThat(month.findings().get(2).details()).containsEntry("pages", List.of(2, 3));
    }
}
