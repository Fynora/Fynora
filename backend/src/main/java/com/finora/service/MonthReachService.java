package com.finora.service;

import com.finora.dto.MonthReachDto;
import com.finora.dto.MonthReachDto.BehindAccount;
import com.finora.dto.MonthReachDto.Code;
import com.finora.entity.Account;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.AccountCoverageService.PrintedCoverage;
import com.finora.service.AccountCoverageService.PrintedSpan;
import com.finora.util.UserZone;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * How far a month's statements reach, for the line under the money flow answer.
 *
 * <p>Judged on the periods printed on the statements, never on the dates of the payments: a statement to 30
 * November whose last payment was on the 28th covers the whole month.
 *
 * <p>Which accounts count as behind is {@link MonthComparisonGate#behindAccountIds}, the rule the rest of the app
 * uses, so only the newest two months name an account that stops short and a closed card stops mattering.
 */
@Service
public class MonthReachService {

    private final AccountCoverageService coverage;
    private final AccountRepository accountRepository;
    private final TransactionRepository transactionRepository;
    private final UserRepository userRepository;
    private final Clock clock;

    @Autowired
    public MonthReachService(AccountCoverageService coverage, AccountRepository accountRepository,
                             TransactionRepository transactionRepository, UserRepository userRepository) {
        this(coverage, accountRepository, transactionRepository, userRepository, Clock.systemUTC());
    }

    MonthReachService(AccountCoverageService coverage, AccountRepository accountRepository,
                      TransactionRepository transactionRepository, UserRepository userRepository, Clock clock) {
        this.coverage = coverage;
        this.accountRepository = accountRepository;
        this.transactionRepository = transactionRepository;
        this.userRepository = userRepository;
        this.clock = clock;
    }

    /**
     * What every month of one customer is judged on, read once however many months follow.
     *
     * @param today      the customer's own date
     * @param ends       how far each account is known to reach ({@link AccountCoverageService#latestCoverageEnds})
     * @param firstMonth the month of the oldest payment, null with no payments
     * @param newestMonth the month of the newest payment, null with no payments
     */
    public record Facts(UUID userId, LocalDate today, Map<UUID, Account> accounts, PrintedCoverage printed,
                        Map<UUID, LocalDate> ends, YearMonth firstMonth, YearMonth newestMonth) {

        /** A linked account that syncs normally: its payments keep arriving, so it has no day it stops at. */
        boolean syncs(UUID accountId) {
            return isLinked(accountId) && !ends.containsKey(accountId);
        }

        boolean isLinked(UUID accountId) {
            Account account = accounts.get(accountId);
            return account != null && account.getPrimarySource() == Account.PrimarySource.ACCOUNT_AGGREGATOR;
        }

        String nameOf(UUID accountId) {
            Account account = accounts.get(accountId);
            return account == null || account.getName() == null ? "" : account.getName();
        }
    }

    @Transactional(readOnly = true)
    public Facts factsFor(UUID userId) {
        LocalDate today = LocalDate.now(clock.withZone(UserZone.forUser(userRepository, userId)));
        Map<UUID, Account> accounts = accountRepository.findByUserId(userId).stream()
                .collect(Collectors.toMap(Account::getId, Function.identity(), (a, b) -> a, LinkedHashMap::new));
        if (accounts.isEmpty()) {
            return new Facts(userId, today, accounts, new PrintedCoverage(Map.of(), List.of()), Map.of(), null, null);
        }
        List<UUID> ids = List.copyOf(accounts.keySet());
        LocalDate latestAllowed = ReportableDates.latestAllowed(today);
        LocalDate earliest = transactionRepository.findEarliestTxnDate(userId, ids, latestAllowed);
        LocalDate latest = transactionRepository.findLatestTxnDate(userId, ids, latestAllowed);
        return new Facts(userId, today, accounts, coverage.printedCoverage(userId, ids), coverage.latestCoverageEnds(userId),
                earliest == null ? null : YearMonth.from(earliest), latest == null ? null : YearMonth.from(latest));
    }

    /**
     * @param firstRow each account with a counted payment in the month, with its earliest one
     * @param lastRow  the same accounts with their newest one
     */
    @Transactional(readOnly = true)
    public MonthReachDto forMonth(Facts facts, YearMonth month, Map<UUID, LocalDate> firstRow, Map<UUID, LocalDate> lastRow) {
        Map<UUID, PrintedSpan> printed = printedIn(month, facts.printed());
        Set<UUID> behindIds = behindIn(facts, month, firstRow.keySet());

        Set<UUID> judged = new HashSet<>(firstRow.keySet());
        judged.addAll(printed.keySet());
        judged.addAll(behindIds);
        if (judged.isEmpty() && isInHistory(facts, month)) {
            // A quiet month between two others: a linked account still covered it.
            facts.accounts().keySet().stream().filter(facts::syncs).forEach(judged::add);
        }

        LocalDate through = lastDay(facts, month, judged, printed, lastRow);
        LocalDate from = through == null ? null : firstDay(facts, month, judged, printed, firstRow);

        boolean ongoing = !month.isBefore(YearMonth.from(facts.today()));
        List<BehindAccount> behind = behindIds.stream()
                // Every account stops before the end of a month that is not over, so only one that stops before
                // another is worth naming.
                .filter(id -> !ongoing || (through != null && facts.ends().get(id).isBefore(through)))
                .map(id -> new BehindAccount(id, facts.nameOf(id), facts.ends().get(id)))
                .sorted(Comparator.comparing(BehindAccount::through).thenComparing(BehindAccount::name))
                .toList();
        List<String> unchecked = firstRow.keySet().stream()
                .filter(id -> !printed.containsKey(id) && !facts.isLinked(id) && !behindIds.contains(id))
                .map(facts::nameOf).sorted().toList();

        return new MonthReachDto(code(facts, month, ongoing, judged, printed, behind, unchecked), from, through,
                judged.size(), behind, unchecked);
    }

    private static Code code(Facts facts, YearMonth month, boolean ongoing, Set<UUID> judged, Map<UUID, PrintedSpan> printed,
                             List<BehindAccount> behind, List<String> unchecked) {
        if (ongoing) return Code.ONGOING;
        if (judged.isEmpty() || !behind.isEmpty() || MonthComparisonGate.overlapsGap(month, facts.printed().gaps())
                || startsLate(facts, month, printed)) {
            return Code.STATEMENTS_MISSING;
        }
        return unchecked.isEmpty() ? Code.REACHES_END : Code.UNKNOWN;
    }

    /** The customer's first month, when its earliest statement starts after the 1st. Nothing is said when no
     *  statement in it prints a period. */
    private static boolean startsLate(Facts facts, YearMonth month, Map<UUID, PrintedSpan> printed) {
        return month.equals(facts.firstMonth()) && !printed.isEmpty()
                && printed.values().stream().noneMatch(s -> !s.start().isAfter(month.atDay(1)));
    }

    private static boolean isInHistory(Facts facts, YearMonth month) {
        return facts.firstMonth() != null && !month.isBefore(facts.firstMonth()) && !month.isAfter(facts.newestMonth());
    }

    /** The accounts whose statements stop before the month ends. A month that is not one of the newest two is not
     *  judged, and asks nothing of the database. */
    private Set<UUID> behindIn(Facts facts, YearMonth month, Set<UUID> withRows) {
        if (facts.ends().isEmpty() || facts.newestMonth() == null || month.isAfter(facts.newestMonth())
                || month.isBefore(facts.newestMonth().minusMonths(MonthComparisonGate.RECENT_MONTHS - 1L))) {
            return Set.of();
        }
        Set<UUID> active = new HashSet<>(withRows);
        active.addAll(transactionRepository.findAccountIdsWithTransactionsBetween(
                facts.userId(), facts.ends().keySet(), month.minusMonths(1).atDay(1), month.atEndOfMonth()));
        return new HashSet<>(MonthComparisonGate.behindAccountIds(month, facts.newestMonth(), facts.ends(), active));
    }

    /** Each account's printed periods touching the month, as one span from the first start to the last end. */
    private static Map<UUID, PrintedSpan> printedIn(YearMonth month, PrintedCoverage coverage) {
        Map<UUID, PrintedSpan> out = new LinkedHashMap<>();
        coverage.periods().forEach((id, spans) -> spans.stream()
                .filter(s -> !s.start().isAfter(month.atEndOfMonth()) && !s.end().isBefore(month.atDay(1)))
                .reduce((a, b) -> new PrintedSpan(earlier(a.start(), b.start()), later(a.end(), b.end())))
                .ifPresent(s -> out.put(id, s)));
        return out;
    }

    private static LocalDate lastDay(Facts facts, YearMonth month, Set<UUID> judged, Map<UUID, PrintedSpan> printed,
                                     Map<UUID, LocalDate> lastRow) {
        LocalDate newest = null;
        for (UUID id : judged) {
            newest = later(newest, lastRow.get(id));
            PrintedSpan span = printed.get(id);
            // A statement printed to a day that has not come says nothing about the days after its payments.
            if (span != null && !span.end().isAfter(facts.today())) newest = later(newest, earlier(span.end(), month.atEndOfMonth()));
            if (facts.syncs(id) && !month.atDay(1).isAfter(facts.today())) {
                newest = later(newest, earlier(facts.today(), month.atEndOfMonth()));
            }
        }
        return newest;
    }

    /** The whole month as soon as one account prints no period: nothing says where its payments start. */
    private static LocalDate firstDay(Facts facts, YearMonth month, Set<UUID> judged, Map<UUID, PrintedSpan> printed,
                                      Map<UUID, LocalDate> firstRow) {
        LocalDate first = null;
        for (UUID id : judged) {
            PrintedSpan span = printed.get(id);
            if (span == null && (firstRow.containsKey(id) || facts.syncs(id))) return month.atDay(1);
            if (span != null) first = earlier(earlier(first, later(span.start(), month.atDay(1))), firstRow.get(id));
        }
        return first;
    }

    /** The earlier of two dates, either of which may be missing. */
    private static LocalDate earlier(LocalDate a, LocalDate b) {
        if (a == null || b == null) return a == null ? b : a;
        return a.isBefore(b) ? a : b;
    }

    /** The later of two dates, either of which may be missing. */
    private static LocalDate later(LocalDate a, LocalDate b) {
        if (a == null || b == null) return a == null ? b : a;
        return a.isAfter(b) ? a : b;
    }
}
