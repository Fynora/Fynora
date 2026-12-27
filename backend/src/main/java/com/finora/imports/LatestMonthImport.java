package com.finora.imports;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.finora.dto.ImportDto.ConfirmedRow;
import com.finora.dto.ImportDto.StagedRow;
import com.finora.dto.ImportDto.StagingResponse;
import com.finora.dto.ImportDto.VerificationFinding;
import com.finora.dto.ImportDto.VerificationReport;
import com.finora.entity.StatementImport;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;

import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * A statement imported as only its latest month (V397), read again from its stored file, which still
 * holds every month. {@link FreeLatestMonth} chooses the month at the first import; from then on the
 * month is the statement's own recorded period, so a later parser that reads the file differently
 * cannot move a re-import or a refresh to another month.
 */
public final class LatestMonthImport {

    private static final DateTimeFormatter MONTH_NAME = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.ENGLISH);
    private static final ObjectMapper JSON = new ObjectMapper().registerModule(new JavaTimeModule());

    private LatestMonthImport() {}

    /** The month this statement holds, or null for a statement that was not imported that way. */
    public static FreeLatestMonth.Month monthOf(StatementImport statement) {
        if (!statement.isLatestMonthOnly() || statement.getStatementPeriodStart() == null
                || statement.getStatementPeriodEnd() == null) {
            return null;
        }
        return new FreeLatestMonth.Month(statement.getStatementPeriodStart(), statement.getStatementPeriodEnd());
    }

    /**
     * A re-read of the whole file cut down to {@code month}: its rows, its period, and its own opening
     * and closing balance from the running balance ({@link FreeLatestMonth#figures}), never the whole
     * statement's.
     */
    public static StagingResponse onlyMonth(StagingResponse whole, FreeLatestMonth.Month month) {
        List<StagedRow> rows = whole.rows().stream().filter(r -> month.contains(r.date())).toList();
        FreeLatestMonth.Figures figures = FreeLatestMonth.figures(whole.rows(), month);
        return new StagingResponse(rows, rows.size(), (int) rows.stream().filter(StagedRow::likelyDuplicate).count(),
                whole.detectedAccount() == null ? null : whole.detectedAccount().withMonthFigures(
                        figures.openingBalance(), figures.closingBalance(), month.from(), month.to()),
                whole.unparseableRows(), withoutRowPositions(whole.verification()));
    }

    /** Refuses a re-import that ticks a transaction from another month, or none at all, as the first
     *  import of only the latest month does ({@code ImportService.requireLatestMonthOnly}). */
    public static void requireOnlyMonthTicked(List<ConfirmedRow> rows, FreeLatestMonth.Month month) {
        String name = month.from().format(MONTH_NAME);
        if (rows.stream().anyMatch(r -> r.include() && !month.contains(r.date()))) {
            throw new ApiException(ErrorCode.STATEMENT_PERIOD_TOO_LONG.defaultStatus(),
                    ErrorCode.STATEMENT_PERIOD_TOO_LONG,
                    "Only " + name + " was imported from this statement, so only its transactions can be imported"
                            + " again on the Free plan. Upgrade to Plus to import the whole statement.",
                    Map.of("latestMonthFrom", month.from().toString(), "latestMonthTo", month.to().toString()));
        }
        if (rows.stream().noneMatch(ConfirmedRow::include)) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR.defaultStatus(), ErrorCode.VALIDATION_ERROR,
                    "Tick at least one transaction from " + name + " to import it.");
        }
    }

    /**
     * The checks were made on the whole file, and still say whether it could be read. Their row
     * positions count the whole file's rows, so against one month's list they would point at the wrong
     * transactions: {@code displayIndex} is dropped, which both apps read as "do not mark or number a
     * row" (see {@code RowDiscrepancy}).
     */
    private static VerificationReport withoutRowPositions(VerificationReport report) {
        if (report == null || report.findings() == null) return report;
        return new VerificationReport(report.findings().stream().map(LatestMonthImport::withoutRowPositions).toList(),
                report.headerReconstructionUncertain(), report.textSource(), report.reliabilityStatus());
    }

    private static VerificationFinding withoutRowPositions(VerificationFinding finding) {
        if (finding.details() == null) return finding;
        Map<String, Object> details = new LinkedHashMap<>();
        finding.details().forEach((key, value) -> details.put(key,
                value instanceof List<?> entries && !entries.isEmpty() && entries.stream().allMatch(LatestMonthImport::hasPosition)
                        ? entries.stream().map(LatestMonthImport::withoutPosition).toList() : value));
        return new VerificationFinding(finding.rule(), finding.outcome(), details);
    }

    private static boolean hasPosition(Object entry) {
        return entry instanceof com.finora.dto.ImportDto.RowDiscrepancy
                || entry instanceof Map<?, ?> map && map.containsKey("displayIndex");
    }

    private static Map<String, Object> withoutPosition(Object entry) {
        Map<String, Object> copy = JSON.convertValue(entry, new TypeReference<LinkedHashMap<String, Object>>() {});
        copy.remove("displayIndex");
        return copy;
    }
}
