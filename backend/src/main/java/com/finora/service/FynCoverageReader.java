package com.finora.service;

import com.finora.dto.StatementBehindDto;
import com.finora.entity.Account;
import com.finora.people.ReportRows;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.AccountCoverageService.DateRange;
import com.finora.service.FynCoverage.CoverageStatus;
import com.finora.util.UserZone;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.stream.Stream;

/**
 * What the statements behind a Fyn answer cover, in words. Every test is one the app already makes:
 * {@link StatementReachService} for a whole month and for an account that stops short,
 * {@link AccountCoverageService} for a hole between two statements. When none of them settles it, a CSV
 * that prints no period for example, nothing is claimed.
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

        boolean anyRows = !accountIds.isEmpty()
                && !transactionRepository.findAccountIdsWithTransactionsBetween(userId, accountIds, start, end).isEmpty();
        boolean anyStatement = accountCoverage.printedCoverage(userId, accountIds).periods().values().stream()
                .flatMap(List::stream).anyMatch(p -> !p.start().isAfter(end) && !p.end().isBefore(start));
        if (!anyRows && !anyStatement) {
            return new FynCoverage(CoverageStatus.NO_STATEMENT,
                    "No statement covers " + FynDates.months(from, to) + " yet.", null, true);
        }

        FynCoverage gap = accounts.stream()
                .flatMap(a -> accountCoverage.printedCoverage(userId, List.of(a.getId())).gaps().stream()
                        .filter(g -> !g.start().isAfter(end) && !g.end().isBefore(start))
                        .map(g -> new AccountGap(a, g)))
                .min(Comparator.<AccountGap, LocalDate>comparing(g -> g.days().start())
                        .thenComparing(g -> nameOf(g.account().getName())))
                .map(g -> new FynCoverage(CoverageStatus.GAP, FynDates.days(g.days().start(), g.days().end(), today)
                        + " is missing for your " + nameOf(g.account().getName()) + ".", null, true))
                .orElse(null);
        if (gap != null) return gap;

        StatementReachService.WholeMonths wholeMonths =
                statementReach.wholeMonths(userId, accountIds, reportRows.latestDate(userId));
        LocalDate latest = wholeMonths.edges().latest();
        if (latest != null) {
            StatementBehindDto behind = monthsBetween(from, to)
                    .map(m -> statementReach.behindFor(userId, m, YearMonth.from(latest)).orElse(null))
                    .filter(Objects::nonNull)
                    .min(Comparator.comparing(StatementBehindDto::coveredThrough))
                    .orElse(null);
            if (behind != null) {
                return new FynCoverage(CoverageStatus.STOPS_EARLY, "Your " + nameOf(behind.accountName()) + " statement stops at "
                        + FynDates.day(behind.coveredThrough(), today)
                        + (spending ? ", so the real figures may be higher." : "."), behind.coveredThrough(), true);
            }
        }

        // A month still running is never complete, whatever a statement prints.
        if (end.isBefore(today) && monthsBetween(from, to).allMatch(wholeMonths::isWhole)) {
            return new FynCoverage(CoverageStatus.COMPLETE, FynDates.months(from, to) + " is complete.", end, false);
        }
        return new FynCoverage(CoverageStatus.NOT_KNOWN, null, null, false);
    }

    /** The day every account with a known reach is covered to, so the balance is said as of a day all of
     *  them hold. Null when no account's reach is known. */
    @Transactional(readOnly = true)
    public LocalDate balanceAsOf(UUID userId) {
        return accountCoverage.latestCoverageEnds(userId).values().stream().min(Comparator.naturalOrder()).orElse(null);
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

    /** Today, where the person is. */
    public LocalDate today(UUID userId) {
        return LocalDate.now(UserZone.forUser(userRepository, userId));
    }

    private record AccountGap(Account account, DateRange days) {}

    private static Stream<YearMonth> monthsBetween(YearMonth from, YearMonth to) {
        return Stream.iterate(from, m -> !m.isAfter(to), m -> m.plusMonths(1));
    }

    private static String nameOf(String accountName) {
        return accountName == null || accountName.isBlank() ? "account" : accountName.trim();
    }
}
