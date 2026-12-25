package com.finora.sealedpass;

import com.finora.activation.ReportingDay;
import com.finora.entity.Account;
import com.finora.entity.ReferralGrant;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.repository.AccountRepository;
import com.finora.repository.ReferralGrantRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.sealedpass.SealedPassDto.PassAnswerDto;
import com.finora.service.AnalyticsService;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/** The friend's answer, worked out from their statement every time it is asked for: nothing about
 *  their spending is stored with the pass, and a payment they put right changes the answer. */
@Service
public class SealedPassAnswerService {

    private final SealedPassRepository passes;
    private final SealedPassRewardService rewards;
    private final StatementImportRepository statements;
    private final AccountRepository accounts;
    private final TransactionRepository transactions;
    private final AnalyticsService analytics;
    private final ReferralGrantRepository grants;
    private final ReportingDay reportingDay;

    public SealedPassAnswerService(SealedPassRepository passes, SealedPassRewardService rewards,
                                   StatementImportRepository statements, AccountRepository accounts,
                                   TransactionRepository transactions, AnalyticsService analytics,
                                   ReferralGrantRepository grants, ReportingDay reportingDay) {
        this.passes = passes;
        this.rewards = rewards;
        this.statements = statements;
        this.accounts = accounts;
        this.transactions = transactions;
        this.analytics = analytics;
        this.grants = grants;
        this.reportingDay = reportingDay;
    }

    /** Not one transaction: using the pass commits on its own, and must be done before the reading. */
    public PassAnswerDto answer(UUID userId) {
        rewards.useIfReady(userId);
        SealedPass pass = passes.findByClaimedBy(userId).orElse(null);
        if (pass == null) return waiting("NO_PASS", null);
        if (pass.getUsedAt() == null) return waiting("SEALED", pass.getQuestion());

        ReferralGrant grant = grants.findFirstByUserIdAndSourceOrderByCreatedAtAsc(userId, ReferralGrant.SOURCE_SEALED_PASS)
                .filter(g -> pass.getFriendRewardedAt() != null).orElse(null);
        LocalDate plusUntil = grant == null || grant.getExpiresAt() == null ? null
                : grant.getExpiresAt().atZone(reportingDay.zone()).toLocalDate();
        boolean plusWaiting = grant != null && ReferralGrant.STATUS_PENDING.equals(grant.getStatus());

        Set<UUID> liveAccounts = new HashSet<>();
        for (Account account : accounts.findByUserId(userId)) liveAccounts.add(account.getId());
        List<StatementImport> saved = statements.findByUserIdAndContentHash(userId, pass.getContentHash()).stream()
                .filter(s -> liveAccounts.contains(s.getAccountId())).toList();
        if (saved.isEmpty()) {
            return new PassAnswerDto("REMOVED", pass.getQuestion(), null, null, null, plusUntil, plusWaiting,
                    grant != null, List.of());
        }
        List<UUID> ids = saved.stream().map(StatementImport::getId).toList();
        Period period = periodOf(saved);
        return new PassAnswerDto("READY", pass.getQuestion(),
                SealedPassAnswers.answer(pass.getQuestion(), analytics.statementSpendLines(userId, ids)),
                period.from(), period.to(), plusUntil, plusWaiting, grant != null, ids);
    }

    private static PassAnswerDto waiting(String state, SealedPassQuestion question) {
        return new PassAnswerDto(state, question, null, null, null, null, false, false, List.of());
    }

    private record Period(LocalDate from, LocalDate to) {}

    /** Each account's printed period, or its own transaction dates when none was printed. */
    private Period periodOf(List<StatementImport> saved) {
        List<LocalDate> days = new ArrayList<>();
        for (StatementImport statement : saved) {
            if (statement.getStatementPeriodStart() != null && statement.getStatementPeriodEnd() != null) {
                days.add(statement.getStatementPeriodStart());
                days.add(statement.getStatementPeriodEnd());
            } else {
                transactions.findByStatementImportId(statement.getId()).stream().map(Transaction::getTxnDate)
                        .filter(Objects::nonNull).forEach(days::add);
            }
        }
        return new Period(days.stream().min(LocalDate::compareTo).orElse(null),
                days.stream().max(LocalDate::compareTo).orElse(null));
    }
}
