package com.finora.people;

import com.finora.dto.ReportDto;
import com.finora.entity.Transaction;

import java.math.BigDecimal;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

/**
 * "With people" in Reports (people spec Part 14), built from the ledger's lines for one month's rows.
 * Bills give "not your spending", credits "came back from people", each on its own date; see
 * {@link ReportDto.WithPeople} for how the two groups tie to the month's figures.
 */
final class WithPeopleSection {

    private WithPeopleSection() {}

    private static final List<PeopleLedger.Line> NOT_SPENDING = List.of(PeopleLedger.Line.LENT, PeopleLedger.Line.REPAID,
            PeopleLedger.Line.SHARE_OF_BILL, PeopleLedger.Line.SPLIT_SETTLED, PeopleLedger.Line.SPLIT_OWED,
            PeopleLedger.Line.OFFICE_PART);
    private static final List<PeopleLedger.Line> CAME_BACK = List.of(PeopleLedger.Line.PAID_BACK, PeopleLedger.Line.PART_PAID,
            PeopleLedger.Line.SHARE_RECEIVED, PeopleLedger.Line.OFFICE_PAID, PeopleLedger.Line.BORROWED,
            PeopleLedger.Line.NOT_ANSWERED);

    private static final Comparator<ReportDto.PeopleItem> OLDEST_FIRST = Comparator.comparing(ReportDto.PeopleItem::date)
            .thenComparing(ReportDto.PeopleItem::label).thenComparing(i -> String.valueOf(i.txnId()));

    /**
     * @param monthRows   the month's rows, as Reports reads them (live accounts, nothing dated in the future)
     * @param names       the names the user gave people (PersonNames)
     * @param rowsOfKeys  every row of the given payee keys, to name a person cash was settled with
     * @return null when the month has nothing with people
     */
    static ReportDto.WithPeople of(PeopleLedger ledger, Collection<Transaction> monthRows, YearMonth month,
                                   Map<String, String> names, Function<Collection<String>, List<Transaction>> rowsOfKeys) {
        Map<PeopleLedger.Line, List<ReportDto.PeopleItem>> byLine = new EnumMap<>(PeopleLedger.Line.class);
        List<ReportDto.PeopleItem> letGo = new ArrayList<>();
        for (Transaction t : monthRows) {
            if (t.getId() == null || t.getTxnDate() == null || !YearMonth.from(t.getTxnDate()).equals(month)) continue;
            Map<PeopleLedger.Line, BigDecimal> lines = t.getTxnType() == Transaction.Type.EXPENSE
                    ? ledger.offSpending().get(t.getId()) : ledger.offIncome().get(t.getId());
            if (lines != null) {
                lines.forEach((line, amount) -> byLine.computeIfAbsent(line, k -> new ArrayList<>())
                        .add(new ReportDto.PeopleItem(t.getId(), t.getTxnDate(), PersonNames.label(t, names), amount, null)));
            }
            BigDecimal spent = t.getTxnType() == Transaction.Type.EXPENSE ? ledger.letGoSpent().get(t.getId()) : null;
            if (spent != null) letGo.add(new ReportDto.PeopleItem(t.getId(), t.getTxnDate(), PersonNames.label(t, names), spent, null));
        }
        List<ReportDto.PeopleItem> cash = new ArrayList<>();
        for (PeopleLedger.Cash c : ledger.cashSettled()) {
            if (!YearMonth.from(c.date()).equals(month)) continue;
            cash.add(new ReportDto.PeopleItem(null, c.date(), personLabel(ledger, c.personKey(), names, rowsOfKeys),
                    c.amount(), c.fromUser()));
        }
        List<ReportDto.PeopleLine> notSpending = lines(NOT_SPENDING, byLine);
        List<ReportDto.PeopleLine> cameBack = lines(CAME_BACK, byLine);
        ReportDto.PeopleLine letGoLine = line("LET_GO", letGo);
        ReportDto.PeopleLine cashLine = line("CASH", cash);
        if (notSpending.isEmpty() && cameBack.isEmpty() && letGoLine == null && cashLine == null) return null;
        return new ReportDto.WithPeople(notSpending, cameBack, letGoLine, cashLine);
    }

    private static List<ReportDto.PeopleLine> lines(List<PeopleLedger.Line> order,
                                                    Map<PeopleLedger.Line, List<ReportDto.PeopleItem>> byLine) {
        List<ReportDto.PeopleLine> out = new ArrayList<>();
        for (PeopleLedger.Line l : order) {
            ReportDto.PeopleLine line = line(l.name(), byLine.getOrDefault(l, List.of()));
            if (line != null) out.add(line);
        }
        return out;
    }

    private static ReportDto.PeopleLine line(String kind, List<ReportDto.PeopleItem> items) {
        if (items.isEmpty()) return null;
        List<ReportDto.PeopleItem> sorted = items.stream().sorted(OLDEST_FIRST).toList();
        BigDecimal total = sorted.stream().map(ReportDto.PeopleItem::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        return new ReportDto.PeopleLine(kind, total, sorted);
    }

    /** The name the user gave the person, else the bank's from their newest payment, else "Unknown". */
    private static String personLabel(PeopleLedger ledger, String key, Map<String, String> names,
                                      Function<Collection<String>, List<Transaction>> rowsOfKeys) {
        Collection<String> keys = ledger.joins().keysOf(key);
        for (String k : keys) if (names.containsKey(k)) return names.get(k);
        if (names.containsKey(key)) return names.get(key);
        List<Transaction> rows = rowsOfKeys.apply(keys.isEmpty() ? List.of(key) : keys);
        return rows.stream().filter(t -> t.getTxnDate() != null).max(PersonNames.NEWEST)
                .map(t -> PersonNames.label(t, names)).orElse("Unknown");
    }
}
