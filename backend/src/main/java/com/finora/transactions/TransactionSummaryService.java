package com.finora.transactions;

import com.finora.entity.Transaction;
import com.finora.exception.ApiException;
import com.finora.people.ReportRows;
import com.finora.service.ReportService;
import com.finora.util.EnumParsing;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;

/** The totals over a filtered transaction list: the list's own rows, counted by the rules Reports uses. */
@Service
public class TransactionSummaryService {

    private final TransactionService transactionService;
    private final ReportService reportService;

    public TransactionSummaryService(TransactionService transactionService, ReportService reportService) {
        this.transactionService = transactionService;
        this.reportService = reportService;
    }

    @Transactional(readOnly = true)
    public TransactionSummaryDto summary(UUID userId, TransactionDto.FilterRequest f, String by) {
        Function<LocalDate, String> periodOf = periodOf(by);
        Transaction.Type listed = EnumParsing.parseIfPresent(Transaction.Type.class, f.type(), "type");
        // Read without the type: a refund that lowers what was spent is a credit, so leaving credits out
        // would raise Spending the moment someone looks at money out alone.
        TransactionDto.FilterRequest bothWays = new TransactionDto.FilterRequest(f.accountId(), f.categoryId(), null,
                f.status(), f.dateFrom(), f.dateTo(), f.amountMin(), f.amountMax(), f.keyword(), 0, 0, null, null,
                f.international(), null, f.payeeOf(), f.personOf(), f.needsReview());
        List<Transaction> rows = transactionService.matching(userId, bothWays, Pageable.unpaged()).getContent();
        return reportService.summaryOf(userId, rows, listed, window(f), f.categoryId(), periodOf);
    }

    private static Function<LocalDate, String> periodOf(String by) {
        return switch (by) {
            case "month" -> date -> YearMonth.from(date).toString();
            case "day" -> LocalDate::toString;
            default -> throw new ApiException(HttpStatus.BAD_REQUEST, "Parameter 'by' must be month or day.");
        };
    }

    /** The person's part of a bill a friend paid has a date and a category and nothing else a filter could
     *  match (no account, payee or status), so any other filter leaves it out. */
    private static ReportRows.Window window(TransactionDto.FilterRequest f) {
        boolean otherFilter = f.accountId() != null || isSet(f.status()) || f.amountMin() != null
                || f.amountMax() != null || isSet(f.keyword())
                || f.international() != null || f.payeeOf() != null || f.personOf() != null
                || Boolean.TRUE.equals(f.needsReview());
        return otherFilter ? ReportRows.Window.NONE : ReportRows.Window.of(f.dateFrom(), f.dateTo());
    }

    private static boolean isSet(String s) { return s != null && !s.isBlank(); }
}
