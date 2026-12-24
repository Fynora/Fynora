package com.finora.service;

import com.finora.entity.Account;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.util.CounterpartyType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Takes what one customer said about a payee to that payee's new key, when {@link
 * CounterpartyBackfillSweepService} re-keys its rows after a change of key rule (payee joins design,
 * section 9). Everything here is keyed on the payee key and belongs to one customer. The tables
 * every customer shares (the shared corpus and its votes, AI understandings and suggestions) are not
 * touched: those stay under the key the bank's narration gave at the time.
 *
 * <p>Two shapes. What is <b>copied</b> (an answer, a family mark, a recurring answer's alias, a
 * question marked "Got it", a skipped Quick sort question) stays on the old key too, for rows not yet
 * re-keyed, and never replaces what the new key already has. What is <b>moved</b> (a loan line, a split
 * rule) counts money, so it can be in one place only.
 *
 * <p>Runs inside the sweep's transaction. Remembered senders and learned categories are carried by
 * their own repositories. {@code PayeeKeyCarryGuardIT} fails when a table with a payee key is in
 * neither place.
 */
@Component
public class PayeeKeyCarry {

    private final JdbcTemplate jdbc;
    private final AccountRepository accounts;
    private final TransactionRepository transactions;

    public PayeeKeyCarry(JdbcTemplate jdbc, AccountRepository accounts, TransactionRepository transactions) {
        this.jdbc = jdbc;
        this.accounts = accounts;
        this.transactions = transactions;
    }

    /**
     * Copies the customer's "who is this?" answer. A payment imported between the rule change and
     * the sweep already sits on the new key with the automatic type, so the new key's rows are
     * stamped with it.
     *
     * @return whether an answer was carried (a new key with its own answer keeps that one)
     */
    boolean answer(UUID userId, String oldKey, String newKey) {
        List<String> carried = jdbc.queryForList("""
                INSERT INTO user_counterparty_answers (id, user_id, counterparty_key, counterparty_type)
                SELECT gen_random_uuid(), a.user_id, ?, a.counterparty_type
                FROM user_counterparty_answers a WHERE a.user_id = ? AND a.counterparty_key = ?
                ON CONFLICT (user_id, counterparty_key) DO NOTHING
                RETURNING counterparty_type""", String.class, newKey, userId, oldKey);
        if (carried.isEmpty()) return false;
        List<UUID> live = accounts.findByUserId(userId).stream().map(Account::getId).toList();
        if (!live.isEmpty()) {
            transactions.stampCounterpartyAnswer(userId, newKey, CounterpartyType.valueOf(carried.get(0)), live, Instant.now());
        }
        return true;
    }

    /** Copies everything else said about the payee. */
    void settings(UUID userId, String oldKey, String newKey) {
        // Every column of the row, so a setting added to person_settings later is carried too.
        jdbc.update("""
                INSERT INTO person_settings
                SELECT (jsonb_populate_record(p, jsonb_build_object('id', gen_random_uuid(), 'person_key', CAST(? AS text)))).*
                FROM person_settings p WHERE p.user_id = ? AND p.person_key = ?
                ON CONFLICT (user_id, person_key) DO NOTHING""", newKey, userId, oldKey);
        // One payee, one answer: a key another of the user's answers holds stays with that one
        // (RecurringAnswerService.payeeAliases).
        jdbc.update("""
                UPDATE category_rules r SET payee_aliases = array_append(r.payee_aliases, 'key:' || CAST(? AS text))
                WHERE r.user_id = ? AND r.scope = 'USER' AND r.field = 'PAYEE'
                  AND ('key:' || CAST(? AS text)) = ANY (r.payee_aliases)
                  AND NOT EXISTS (SELECT 1 FROM category_rules o
                                  WHERE o.user_id = r.user_id AND o.scope = 'USER' AND o.field = 'PAYEE'
                                    AND ('key:' || CAST(? AS text)) = ANY (o.payee_aliases))""",
                newKey, userId, oldKey, newKey);
        // The four kinds whose item key starts with a person (V281, V342). The others name a payment.
        jdbc.update("""
                INSERT INTO insight_acknowledgements (id, user_id, kind, item_key, acknowledged_at)
                SELECT gen_random_uuid(), a.user_id, a.kind, CAST(? AS text) || substr(a.item_key, length(CAST(? AS text)) + 1), a.acknowledged_at
                FROM insight_acknowledgements a
                WHERE a.user_id = ? AND a.kind IN ('SETTLE', 'SETTLE_OWED', 'EVERY_MONTH', 'ALWAYS_PERSON')
                  AND (a.item_key = ? OR left(a.item_key, length(CAST(? AS text)) + 1) = CAST(? AS text) || '|')
                ON CONFLICT (user_id, kind, item_key) DO NOTHING""",
                newKey, oldKey, userId, oldKey, oldKey, oldKey);
        // The same four kinds, kept with "Check later" (V388).
        jdbc.update("""
                INSERT INTO insight_saved_rows (user_id, kind, item_key, saved_at)
                SELECT s.user_id, s.kind, CAST(? AS text) || substr(s.item_key, length(CAST(? AS text)) + 1), s.saved_at
                FROM insight_saved_rows s
                WHERE s.user_id = ? AND s.kind IN ('SETTLE', 'SETTLE_OWED', 'EVERY_MONTH', 'ALWAYS_PERSON')
                  AND (s.item_key = ? OR left(s.item_key, length(CAST(? AS text)) + 1) = CAST(? AS text) || '|')
                ON CONFLICT (user_id, kind, item_key) DO NOTHING""",
                newKey, oldKey, userId, oldKey, oldKey, oldKey);
        // A skipped Quick sort question (V385) is named "<key>|<direction>": the payee's new key keeps
        // the question away just as long. A "row:" question names a payment, not a payee.
        jdbc.update("""
                INSERT INTO quick_sort_skips (id, user_id, question_key, skip_count, skipped_at, snoozed_until)
                SELECT gen_random_uuid(), s.user_id, CAST(? AS text) || substr(s.question_key, length(CAST(? AS text)) + 1),
                       s.skip_count, s.skipped_at, s.snoozed_until
                FROM quick_sort_skips s
                WHERE s.user_id = ? AND left(s.question_key, length(CAST(? AS text)) + 1) = CAST(? AS text) || '|'
                ON CONFLICT (user_id, question_key) DO NOTHING""",
                newKey, oldKey, userId, oldKey, oldKey);
        // A payee skipped in "Tell us who" is named "who:<key>" (QuickSortSkipRepository.WHO_PREFIX).
        jdbc.update("""
                INSERT INTO quick_sort_skips (id, user_id, question_key, skip_count, skipped_at, snoozed_until)
                SELECT gen_random_uuid(), s.user_id, 'who:' || CAST(? AS text), s.skip_count, s.skipped_at, s.snoozed_until
                FROM quick_sort_skips s
                WHERE s.user_id = ? AND s.question_key = 'who:' || CAST(? AS text)
                ON CONFLICT (user_id, question_key) DO NOTHING""",
                newKey, userId, oldKey);
    }

    /** A loan line about one payment goes where that payment goes. */
    void loansOfPayment(UUID userId, UUID txnId, String oldKey, String newKey) {
        jdbc.update("UPDATE loan_entries SET person_key = ? WHERE user_id = ? AND txn_id = ? AND person_key = ?",
                newKey, userId, txnId, oldKey);
    }

    /** A relationship tag's record of filing one payment goes where that payment goes, so Undo and a
     *  later tag still find it under the person's key (V349). */
    void filingsOfPayment(UUID userId, UUID txnId, String oldKey, String newKey) {
        jdbc.update("UPDATE person_relationship_filings SET person_key = ? WHERE user_id = ? AND txn_id = ? AND person_key = ?",
                newKey, userId, txnId, oldKey);
    }

    /**
     * Split rules, and loan lines with no payment (paid in cash, the rest of a let-go): moved once no
     * live row is left on the old key. When one key became several, they go to the one with the most
     * live rows, ties to the smaller key. A deleted row is never re-keyed, so it does not hold them.
     */
    void theRestOnceEmpty(UUID userId, String oldKey, java.util.Collection<String> newKeys) {
        if (liveRows(userId, oldKey) > 0) return;
        String winner = newKeys.stream().min(java.util.Comparator
                .comparingLong((String k) -> -liveRows(userId, k))
                .thenComparing(java.util.Comparator.naturalOrder())).orElse(null);
        if (winner == null) return;
        jdbc.update("UPDATE loan_entries SET person_key = ? WHERE user_id = ? AND person_key = ? AND txn_id IS NULL",
                winner, userId, oldKey);
        jdbc.update("UPDATE split_rules SET sender_key = ? WHERE user_id = ? AND sender_key = ?", winner, userId, oldKey);
        jdbc.update("UPDATE split_rules SET bill_payee_key = ? WHERE user_id = ? AND bill_payee_key = ?", winner, userId, oldKey);
        // "Whose payment is this?" (people spec Part 5): an unclear payment said to be this payee's.
        jdbc.update("UPDATE payment_people SET person_key = ? WHERE user_id = ? AND person_key = ?", winner, userId, oldKey);
        // A part of a split bill (people spec Part 7): what this person owes of it.
        jdbc.update("UPDATE split_parts SET person_key = ? WHERE user_id = ? AND person_key = ?", winner, userId, oldKey);
        // A repeated split (people spec Part 7c): who it splits each month's bill with, and whose bill it is.
        jdbc.update("UPDATE split_repeat_parts SET person_key = ? WHERE user_id = ? AND person_key = ?", winner, userId, oldKey);
        jdbc.update("UPDATE split_repeats SET bill_payee_key = ? WHERE user_id = ? AND bill_payee_key = ?", winner, userId, oldKey);
        // A bill a friend paid (people spec Part 16, PR 3): who paid it, and each person's part of it.
        jdbc.update("UPDATE event_other_bills SET payer_key = ? WHERE user_id = ? AND payer_key = ?", winner, userId, oldKey);
        jdbc.update("UPDATE event_other_bill_parts SET person_key = ? WHERE user_id = ? AND person_key = ?", winner, userId, oldKey);
        joins(userId, oldKey, winner);
    }

    /**
     * Payee joins (V346), either side. A join the new key turns into "the same as itself" is dropped:
     * the key rule has made the two one payee. The "who" answer given while joining is then kept as that
     * key's own, unless it has one. Where the new key already has its own join, that one is kept.
     */
    private void joins(UUID userId, String oldKey, String winner) {
        jdbc.update("""
                INSERT INTO user_counterparty_answers (id, user_id, counterparty_key, counterparty_type)
                SELECT gen_random_uuid(), j.user_id, ?, j.who_type FROM payee_joins j
                WHERE j.user_id = ? AND j.who_type IS NOT NULL
                  AND ((j.payee_key = ? AND j.main_key = ?) OR (j.main_key = ? AND j.payee_key = ?))
                ON CONFLICT (user_id, counterparty_key) DO NOTHING""", winner, userId, oldKey, winner, oldKey, winner);
        jdbc.update("""
                DELETE FROM payee_joins j WHERE j.user_id = ?
                  AND ((j.payee_key = ? AND (j.main_key = ? OR EXISTS (SELECT 1 FROM payee_joins o
                                                                      WHERE o.user_id = j.user_id AND o.payee_key = ?)))
                       OR (j.main_key = ? AND j.payee_key = ?))""", userId, oldKey, winner, winner, oldKey, winner);
        jdbc.update("UPDATE payee_joins SET payee_key = ?, updated_at = now() WHERE user_id = ? AND payee_key = ?", winner, userId, oldKey);
        jdbc.update("UPDATE payee_joins SET main_key = ?, updated_at = now() WHERE user_id = ? AND main_key = ?", winner, userId, oldKey);
    }

    private long liveRows(UUID userId, String key) {
        Long n = jdbc.queryForObject("""
                SELECT count(*) FROM transactions
                WHERE user_id = ? AND counterparty_key = ? AND deleted_at IS NULL""", Long.class, userId, key);
        return n == null ? 0 : n;
    }
}
