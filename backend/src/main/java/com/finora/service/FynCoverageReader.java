package com.finora.service;

import com.finora.dto.StatementBehindDto;
import com.finora.entity.Account;
import com.finora.people.ReportRows;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.AccountCoverageService.DateRange;
import com.finora.service.AccountCoverageService.PrintedSpan;
import com.finora.service.FynCoverage.CoverageStatus;
import com.finora.util.UserZone;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.StringJoiner;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * What the statements behind a Fyn answer cover, in words. Every test is one the app already makes:
 * {@link StatementReachService} for a whole month and for an account that stops short,
 * {@link AccountCoverageService} for a hole between two statements. A month with nothing in it at all is
 * named too, which those cannot see for a file that prints no period. When none of them settles it,
 * nothing is claimed.
 *
 * <p>No note says the figures hold every account: Fynora knows only the accounts it was given.
 */
@Service
public class FynCoverageReader {

    private final AccountRepository accountRepository;
    private final TransactionRepository transactionRepository;
    private final UserRepository userRepository;
    private final AccountCoverageService accountCoverage;
    private final StatementReachService statementReach;
    private final ReportRows reportRows;

    public FynCoverageReader(AccountRepository accountRepository, TransactionRepository transactionRepository,
                             UserRepository userRepository, AccountCoverageService accountCoverage,
                             StatementReachService statementReach, ReportRows reportRows) {
        this.accountRepository = accountRepository;
        this.transactionRepository = transactionRepository;
        this.userRepository = userRepository;
        this.accountCoverage = accountCoverage;
        this.statementReach = statementReach;
        this.reportRows = reportRows;
    }

    /** @param spending whether the answer is a sum that a missing statement would make larger */
    @Transactional(readOnly = true)
    public FynCoverage forMonths(UUID userId, YearMonth from, YearMonth to, boolean spending) {
        LocalDate start = from.atDay(1);
        LocalDate end = to.atEndOfMonth();
        LocalDate today = today(userId);
        List<Account> accounts = accountRepository.findByUserId(userId);
        List<UUID> accountIds = accounts.stream().map(Account::getId).toList();

        Map<UUID, List<PrintedSpan>> printed = accountCoverage.printedCoverage(userId, accountIds).periods();
        Set<UUID> withRows = accountsWithRows(userId, accountIds, start, end);
        if (withRows.isEmpty() && printed.values().stream().noneMatch(spans -> anyOverlaps(spans, start, end))) {
            return new FynCoverage(CoverageStatus.NO_STATEMENT, "We don't have a statement covering " + FynDates.months(from, to) + " yet.",
                    null, !start.isAfter(today));
        }

        // Everything missing is said, the largest hole first; "may be higher" once is enough.
        List<Missing> found = new ArrayList<>();
        List<YearMonth> nothing = monthsWithNothing(userId, accountIds, printed, from, to, today);
        if (!nothing.isEmpty()) {
            found.add(new Missing(CoverageStatus.MONTHS_MISSING, "We have nothing from " + runs(nothing) + " yet", true, null));
        }
        List<YearMonth> held = monthsBetween(from, to).filter(m -> !nothing.contains(m)).toList();

        accounts.stream()
                .flatMap(a -> accountCoverage.printedCoverage(userId, List.of(a.getId())).gaps().stream()
                        // A hole that is only the months already named would be the same news twice.
                        .filter(g -> held.stream().anyMatch(m -> overlaps(g.start(), g.end(), m.atDay(1), m.atEndOfMonth())))
                        .map(g -> new AccountGap(a, g)))
                .min(Comparator.<AccountGap, LocalDate>comparing(g -> g.days().start())
                        .thenComparing(g -> nameOf(g.account().getName())))
                .ifPresent(g -> found.add(new Missing(CoverageStatus.GAP, FynDates.days(g.days().start(), g.days().end(), today)
                        + " is missing for your " + nameOf(g.account().getName()), false, null)));

        StatementReachService.WholeMonths wholeMonths =
                statementReach.wholeMonths(userId, accountIds, reportRows.latestDate(userId));
        LocalDate latest = wholeMonths.edges().latest();
        if (latest != null) {
            held.stream()
                    .map(m -> statementReach.behindFor(userId, m, YearMonth.from(latest)).orElse(null))
                    .filter(Objects::nonNull)
                    .min(Comparator.comparing(StatementBehindDto::coveredThrough))
                    .ifPresent(b -> found.add(new Missing(CoverageStatus.STOPS_EARLY, "Your " + nameOf(b.accountName())
                            + " statement ends on " + FynDates.day(b.coveredThrough(), today), true, b.coveredThrough())));
        }

        LocalDate starts = firstDayInsideAMonth(userId, accountIds, printed, wholeMonths.edges().earliest());
        if (starts != null && !starts.isBefore(start) && !starts.isAfter(end)) {
            found.add(new Missing(CoverageStatus.STARTS_LATE, "Your statements start on " + FynDates.day(starts, today), true, null));
        }

        if (!found.isEmpty()) {
            StringJoiner note = new StringJoiner(" ");
            boolean said = false;
            for (Missing m : found) {
                boolean sayHigher = spending && m.lowersTheFigures() && !said;
                note.add(m.words() + (sayHigher ? ", so the real figures may be higher." : "."));
                said |= sayHigher;
            }
            return new FynCoverage(found.get(0).status(), note.toString(), found.get(0).through(), true);
        }

        // Complete is a claim, so a printed statement has to make it, for every account with anything in the
        // period. A month still running is never complete, whatever a statement prints.
        boolean inPrint = accountIds.stream()
                .filter(id -> withRows.contains(id) || anyOverlaps(printed.getOrDefault(id, List.of()), start, end))
                .allMatch(id -> holdEveryDay(printed.getOrDefault(id, List.of()), start, end));
        if (inPrint && end.isBefore(today) && monthsBetween(from, to).allMatch(wholeMonths::isWhole)) {
            return new FynCoverage(CoverageStatus.COMPLETE, FynDates.months(from, to) + " is complete.", end, false);
        }
        return new FynCoverage(CoverageStatus.NOT_KNOWN, null, null, false);
    }

    /** The months with no payment and no printed statement at all: their figures are unknown, not zero. A
     *  month that has not begun is not one of them. */
    @Transactional(readOnly = true)
    public List<YearMonth> monthsWithNothing(UUID userId, YearMonth from, YearMonth to) {
        List<UUID> accountIds = accountRepository.findByUserId(userId).stream().map(Account::getId).toList();
        return monthsWithNothing(userId, accountIds, accountCoverage.printedCoverage(userId, accountIds).periods(),
                from, to, today(userId));
    }

    private List<YearMonth> monthsWithNothing(UUID userId, List<UUID> accountIds, Map<UUID, List<PrintedSpan>> printed,
                                              YearMonth from, YearMonth to, LocalDate today) {
        return monthsBetween(from, to)
                .filter(m -> !m.atDay(1).isAfter(today))
                .filter(m -> printed.values().stream().noneMatch(spans -> anyOverlaps(spans, m.atDay(1), m.atEndOfMonth())))
                .filter(m -> accountsWithRows(userId, accountIds, m.atDay(1), m.atEndOfMonth()).isEmpty())
                .toList();
    }

    /** The day each of these accounts' balance is from: how far its statements reach, or the day the person
     *  typed it in when that is later. An account with neither has no entry. */
    @Transactional(readOnly = true)
    public Map<UUID, LocalDate> balanceDates(UUID userId, List<Account> accounts) {
        Map<UUID, LocalDate> reach = accountCoverage.latestCoverageEnds(userId);
        ZoneId zone = UserZone.forUser(userRepository, userId);
        Map<UUID, LocalDate> dates = new HashMap<>();
        for (Account a : accounts) {
            LocalDate day = reach.get(a.getId());
            if (a.getBalanceTypedAt() != null) {
                LocalDate typed = a.getBalanceTypedAt().atZone(zone).toLocalDate();
                if (day == null || typed.isAfter(day)) day = typed;
            }
            if (day != null) dates.put(a.getId(), day);
        }
        return dates;
    }

    /** Which months the person's statements hold in full, a month still running never among them. Reads the
     *  statements once, for a caller that asks about several months. */
    @Transactional(readOnly = true)
    public Predicate<YearMonth> wholeMonths(UUID userId) {
        LocalDate today = today(userId);
        StatementReachService.WholeMonths whole = statementReach.wholeMonths(userId,
                accountRepository.findByUserId(userId).stream().map(Account::getId).toList(), reportRows.latestDate(userId));
        return month -> month.atEndOfMonth().isBefore(today) && whole.isWhole(month);
    }

    /** How far each account's statements reach: "From your statements: Sample Savings to 20 December." An account
     *  no statement speaks for is not named, and this never says "all your accounts". Null when there is none. */
    @Transactional(readOnly = true)
    public String covered(UUID userId) {
        Map<UUID, LocalDate> reach = accountCoverage.latestCoverageEnds(userId);
        LocalDate today = today(userId);
        String accounts = accountRepository.findByUserId(userId).stream()
                .filter(a -> reach.get(a.getId()) != null)
                .sorted(Comparator.comparing((Account a) -> nameOf(a.getName())).thenComparing(Account::getId))
                .map(a -> nameOf(a.getName()) + " to " + FynDates.day(reach.get(a.getId()), today))
                .collect(Collectors.joining(", "));
        return accounts.isEmpty() ? null : "From your statements: " + accounts + ".";
    }

    /** Today, where the person is. */
    public LocalDate today(UUID userId) {
        return LocalDate.now(UserZone.forUser(userRepository, userId));
    }

    private record AccountGap(Account account, DateRange days) {}

    /** @param lowersTheFigures whether to add that the real figures may be higher */
    private record Missing(CoverageStatus status, String words, boolean lowersTheFigures, LocalDate through) {}

    private Set<UUID> accountsWithRows(UUID userId, List<UUID> accountIds, LocalDate start, LocalDate end) {
        return accountIds.isEmpty() ? Set.of()
                : Set.copyOf(transactionRepository.findAccountIdsWithTransactionsBetween(userId, accountIds, start, end));
    }

    /** Where the person's records begin, when that is part-way through a month and their statements say so.
     *  Null when they begin on a 1st, or when a payment with no printed statement leaves it open. */
    private LocalDate firstDayInsideAMonth(UUID userId, List<UUID> accountIds, Map<UUID, List<PrintedSpan>> printed,
                                           LocalDate firstPayment) {
        LocalDate first = printed.values().stream().flatMap(List::stream).map(PrintedSpan::start)
                .min(Comparator.naturalOrder()).orElse(null);
        if (first == null || first.getDayOfMonth() == 1 || (firstPayment != null && firstPayment.isBefore(first))) return null;
        LocalDate monthEnd = YearMonth.from(first).atEndOfMonth();
        return printed.keySet().containsAll(accountsWithRows(userId, accountIds, first, monthEnd)) ? first : null;
    }

    private static boolean overlaps(LocalDate from, LocalDate to, LocalDate start, LocalDate end) {
        return !from.isAfter(end) && !to.isBefore(start);
    }

    private static boolean anyOverlaps(List<PrintedSpan> spans, LocalDate start, LocalDate end) {
        return spans.stream().anyMatch(p -> overlaps(p.start(), p.end(), start, end));
    }

    /** {@code spans} are oldest first, as {@link AccountCoverageService#printedCoverage} gives them. */
    private static boolean holdEveryDay(List<PrintedSpan> spans, LocalDate start, LocalDate end) {
        LocalDate next = start;
        for (PrintedSpan p : spans) {
            if (p.start().isAfter(next)) break;
            if (!p.end().isBefore(next)) next = p.end().plusDays(1);
        }
        return next.isAfter(end);
    }

    /** "October 2025" or "June to August 2025 or November to December 2025". {@code months} is not empty. */
    private static String runs(List<YearMonth> months) {
        List<String> runs = new ArrayList<>();
        YearMonth first = months.get(0);
        for (int i = 1; i <= months.size(); i++) {
            YearMonth last = months.get(i - 1);
            if (i < months.size() && months.get(i).equals(last.plusMonths(1))) continue;
            runs.add(FynDates.months(first, last));
            if (i < months.size()) first = months.get(i);
        }
        return String.join(" or ", runs);
    }

    private static Stream<YearMonth> monthsBetween(YearMonth from, YearMonth to) {
        return Stream.iterate(from, m -> !m.isAfter(to), m -> m.plusMonths(1));
    }

    static String nameOf(String accountName) {
        return accountName == null || accountName.isBlank() ? "account" : accountName.trim();
    }
}
