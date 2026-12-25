package com.finora.service;

import com.finora.dto.InsightsPageDto;
import com.finora.entity.Account;
import com.finora.entity.Merchant;
import com.finora.entity.Transaction;
import com.finora.people.PersonNames;
import com.finora.people.ReportRows;
import com.finora.repository.MerchantRepository;
import com.finora.repository.UserRepository;
import com.finora.util.UserZone;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Reads what the Insights page needs, once, and hands it to {@link InsightsPageMath}, which holds the rules.
 * The rows are {@link InsightsService#pipeline}'s, so the month's total is the one Reports and the old
 * Insights page show.
 */
@Service
public class InsightsPageService {

    private final InsightsService insightsService;
    private final StatementReachService statementReach;
    private final ReportRows reportRows;
    private final MerchantRepository merchantRepository;
    private final PersonNames personNames;
    private final UserRepository userRepository;

    public InsightsPageService(InsightsService insightsService, StatementReachService statementReach, ReportRows reportRows,
                               MerchantRepository merchantRepository, PersonNames personNames, UserRepository userRepository) {
        this.insightsService = insightsService;
        this.statementReach = statementReach;
        this.reportRows = reportRows;
        this.merchantRepository = merchantRepository;
        this.personNames = personNames;
        this.userRepository = userRepository;
    }

    /** @param month {@code yyyy-MM}, or null for the newest month with a purchase */
    @Transactional(readOnly = true)
    public InsightsPageDto page(UUID userId, String month) {
        Optional<InsightsService.Pipeline> read = insightsService.pipeline(userId, month);
        if (read.isEmpty()) return InsightsPageMath.nothingYet();
        InsightsService.Pipeline p = read.get();
        return InsightsPageMath.page(input(userId, p))
                .withMissingStatements(InsightsPageMath.missingStatements(YearMonth.parse(p.currentMonth()), p.gaps()));
    }

    /** The page's questions with their answers and the facts behind them, for {@link AiInsightService#answer}. */
    @Transactional(readOnly = true)
    public List<InsightAnswerFacts.Answer> answers(UUID userId, String month) {
        return insightsService.pipeline(userId, month).map(p -> InsightsPageMath.answers(input(userId, p))).orElse(List.of());
    }

    private InsightsPageMath.Input input(UUID userId, InsightsService.Pipeline p) {
        YearMonth shown = YearMonth.parse(p.currentMonth());
        LocalDate today = LocalDate.now(UserZone.forUser(userRepository, userId));

        Map<UUID, Account.Type> accountTypes = new HashMap<>();
        for (Account a : p.accounts()) accountTypes.put(a.getId(), a.getAccountType());
        Map<UUID, String> merchantNames = new HashMap<>();
        for (Merchant m : merchantRepository.findByUserId(userId)) merchantNames.put(m.getId(), m.getCanonicalName());

        List<Transaction> monthRows = p.active().stream().filter(t -> YearMonth.from(t.getTxnDate()).equals(shown)).toList();
        StatementReachService.WholeMonths whole =
                statementReach.wholeMonths(userId, accountTypes.keySet(), reportRows.latestDate(userId));
        return new InsightsPageMath.Input(shown, today, whole::isWhole, p.txns(), p.all(), p.refunds(),
                p.categoriesById(), accountTypes, merchantNames, personNames.namesFor(userId),
                statementReach.coveredDays(userId, shown, monthRows, today));
    }
}
