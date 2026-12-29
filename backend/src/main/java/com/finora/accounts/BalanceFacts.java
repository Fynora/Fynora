package com.finora.accounts;

import com.finora.entity.Account;
import com.finora.repository.AccountRepository;
import com.finora.repository.UserRepository;
import com.finora.util.UserZone;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Collection;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Where each account's balance comes from, the day it is as of, and how many payments moved it since.
 *
 * <p>The source follows {@link BalanceCoverage#knownThrough}: the statement whose closing balance last
 * set the account, unless the person typed a balance after the day that statement reaches; then the
 * typed figure; otherwise a sum of what the statements hold. A balance {@link AmountOwedRule} says is
 * not known has no date and no count.
 *
 * <p>"After" counts only payments that moved the balance on top of that figure. One already on the
 * account when the statement or the typed figure replaced the balance is not on top of it, and a Bank
 * Sync row never moves a balance ({@link AccountBalanceConvention#netEffectIsInBalance}).
 *
 * <p>Design: section 4.3 of docs/superpowers/specs/2026-12-29-accounts-web-redesign-design.md.
 */
public class BalanceFacts {

    public enum Source { STATEMENT, TYPED, ADDED_UP, NOT_KNOWN }

    /** {@code source} is null for an investment. {@code paymentsAfter} is null when no stated figure
     *  is there to be after. */
    public record Facts(Source source, LocalDate asOf, Integer paymentsAfter, Integer handTyped) {}

    private final AccountRepository accountRepository;
    private final UserRepository userRepository;

    public BalanceFacts(AccountRepository accountRepository, UserRepository userRepository) {
        this.accountRepository = accountRepository;
        this.userRepository = userRepository;
    }

    /** One query for all of a user's accounts, and one for their time zone. {@code unknown} is
     *  {@link AmountOwedRule#unknownBalanceIds}' answer for the same accounts. */
    public Map<UUID, Facts> of(UUID userId, Collection<Account> accounts, Set<UUID> unknown) {
        Map<UUID, Facts> facts = new HashMap<>();
        if (accounts.isEmpty()) return facts;
        Map<UUID, AccountRepository.BalanceEvidence> evidence = new HashMap<>();
        accountRepository.findBalanceEvidence(userId).forEach(e -> evidence.put(e.getAccountId(), e));
        ZoneId zone = UserZone.forUser(userRepository, userId);
        for (Account a : accounts) {
            AccountRepository.BalanceEvidence e = evidence.get(a.getId());
            if (e != null) facts.put(a.getId(), read(a, e, unknown.contains(a.getId()), zone));
        }
        return facts;
    }

    private static Facts read(Account a, AccountRepository.BalanceEvidence e, boolean unknown, ZoneId zone) {
        int handTyped = e.getHandTyped();
        if (a.getAccountType() == Account.Type.INVESTMENT) return new Facts(null, null, null, handTyped);
        if (unknown) return new Facts(Source.NOT_KNOWN, null, null, handTyped);
        LocalDate statementDay = e.getStatementDay();
        LocalDate baseline = a.getBalanceBaselineDate();
        if (statementDay != null && (baseline == null || !statementDay.isBefore(baseline))) {
            return new Facts(Source.STATEMENT, statementDay, e.getAfterStatement(), handTyped);
        }
        if (a.getBalanceTypedAt() != null) {
            return new Facts(Source.TYPED, a.getBalanceTypedAt().atZone(zone).toLocalDate(), e.getAfterTyped(), handTyped);
        }
        return new Facts(Source.ADDED_UP, e.getStatementsReach(), null, handTyped);
    }
}
