package com.finora.service;

import com.finora.dto.MoneyFlowDto;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.people.PayeeJoinReader;
import com.finora.util.PayeeJoins;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * One month's money flow for the dashboard, Reports and the trend. The caller brings the month's rows, which it has
 * already read for its own figures; this adds how far the statements reach and which names are one person.
 */
@Service
public class MoneyFlowService {

    private final MonthReachService monthReach;
    /** Setter-injected like the other readers, so unit tests built by hand need no change. */
    private PayeeJoinReader joinReader;

    public MoneyFlowService(MonthReachService monthReach) {
        this.monthReach = monthReach;
    }

    @Autowired
    void setJoinReader(PayeeJoinReader joinReader) { this.joinReader = joinReader; }

    /** What does not change from month to month, read once for however many months follow. */
    public record Context(MonthReachService.Facts facts, PayeeJoins joins) {}

    @Transactional(readOnly = true)
    public Context contextFor(UUID userId) {
        return new Context(monthReach.factsFor(userId), PayeeJoinReader.forUser(joinReader, userId));
    }

    /**
     * @param reportable the month's rows, already through {@code ReportRows.reportable}
     * @param refunds    the netting those rows are counted with
     */
    @Transactional(readOnly = true)
    public MoneyFlowDto forMonth(Context context, YearMonth month, List<Transaction> reportable, RefundNetting refunds,
                                 FlowTotals.Context flow, Map<UUID, Category> categoriesById) {
        Map<UUID, LocalDate> firstRow = new HashMap<>();
        Map<UUID, LocalDate> lastRow = new HashMap<>();
        for (Transaction t : reportable) {
            if (t.getAccountId() == null) continue;
            firstRow.merge(t.getAccountId(), t.getTxnDate(), (a, b) -> a.isBefore(b) ? a : b);
            lastRow.merge(t.getAccountId(), t.getTxnDate(), (a, b) -> a.isAfter(b) ? a : b);
        }
        return MoneyFlowBuilder.build(month, reportable, refunds, flow, context.joins(), categoriesById,
                monthReach.forMonth(context.facts(), month, firstRow, lastRow));
    }
}
