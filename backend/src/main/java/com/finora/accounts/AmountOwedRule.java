package com.finora.accounts;

import com.finora.entity.Account;
import com.finora.entity.StatementImport.BalanceApplicationMode;
import com.finora.repository.StatementImportRepository;
import org.springframework.stereotype.Component;

import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Whether Fynora knows an account's balance, or holds only a figure summed from zero. For a card the
 * balance is what is owed on it, which is where the name comes from.
 *
 * <p>A statement with no closing balance (a CSV export, typically) is imported ADDITIVE: the account
 * starts at zero and adds up the rows. Accounts almost never start at zero -- a card's payments at the
 * start of the file clear a bill whose spends are not in it, and a bank account held money before its
 * first statement -- so the sum can be far off, even negative. The same is true of an account added by
 * hand with no balance. Until the user states the figure, it is not shown and not counted in any total.
 *
 * <p>A balance is not known when nothing ever stated it: no statement's closing balance set it (no SET
 * anchor), the user never typed it, and it has no baseline date (an opening balance read at import, or
 * a typed balance). An account with an {@code ABSOLUTE} or {@code UNKNOWN_LEGACY} statement is left as
 * known: an old SET that left no anchor is not second-guessed.
 *
 * <p>Two kinds of account are never in it: investments, which have their own page and are valued by
 * hand, and the "Gmail receipts" account, which the app makes for itself
 * ({@link Account#GMAIL_RECEIPTS_NAME}) and nobody can give a balance for.
 *
 * <p>Derived, never stored: typing a balance, a statement that sets it, or deleting that statement
 * each change the answer on their own.
 *
 * <p>Design: docs/superpowers/specs/2026-10-26-card-amount-owed-prompt-design.md for cards, and
 * section 5 of 2026-12-29-accounts-web-redesign-design.md for every other account.
 */
@Component
public class AmountOwedRule {

    private final StatementImportRepository statementImportRepository;

    public AmountOwedRule(StatementImportRepository statementImportRepository) {
        this.statementImportRepository = statementImportRepository;
    }

    /** The ids of {@code accounts} whose balance is not known. One query, and none when no account
     *  could qualify. */
    public Set<UUID> unknownBalanceIds(UUID userId, Collection<Account> accounts) {
        // Always a mutable set, not Set.of(): callers ask contains(account.getId()), and Set.of()
        // throws on a null id (an unsaved account, as in hand-built tests).
        Set<UUID> unknown = new HashSet<>();
        for (Account a : accounts) {
            if (a.getId() != null && nothingStated(a)) unknown.add(a.getId());
        }
        if (unknown.isEmpty()) return unknown;
        for (StatementImportRepository.ImportMode m : statementImportRepository.findImportModesForUser(userId)) {
            BalanceApplicationMode mode = m.getBalanceApplicationMode();
            if (mode == BalanceApplicationMode.ABSOLUTE || mode == BalanceApplicationMode.UNKNOWN_LEGACY) {
                unknown.remove(m.getAccountId());
            }
        }
        return unknown;
    }

    /** How many of {@code accounts} in {@code unknown} are credit cards. */
    public static int cardsIn(Collection<Account> accounts, Set<UUID> unknown) {
        return (int) accounts.stream()
                .filter(a -> a.getAccountType() == Account.Type.CREDIT_CARD && unknown.contains(a.getId())).count();
    }

    public boolean isUnknown(Account account) {
        return !unknownBalanceIds(account.getUserId(), List.of(account)).isEmpty();
    }

    /** Whether anything states this account's figure: a statement's closing balance that set it, a
     *  balance the user typed, or an opening balance read at import (a baseline date). */
    public static boolean balanceStated(Account a) {
        return a.getLastAbsoluteSetStatementId() != null
                || a.getBalanceTypedAt() != null
                || a.getBalanceBaselineDate() != null;
    }

    private static boolean nothingStated(Account a) {
        return a.getAccountType() != Account.Type.INVESTMENT
                && !Account.GMAIL_RECEIPTS_NAME.equals(a.getName())
                && !balanceStated(a);
    }
}
