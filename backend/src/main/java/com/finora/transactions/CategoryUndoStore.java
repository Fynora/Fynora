package com.finora.transactions;

import com.finora.entity.Transaction;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * {@code transaction_category_undo} (V399): what a payment's category was before its last "Only this
 * one" change, for Undo. Kept by the server rather than sent by the client, which could otherwise say
 * who decided a category. Times are the database's, so every app server agrees on the ten minutes.
 */
@Repository
public class CategoryUndoStore {

    /** How long Undo works. */
    static final String UNDO_FOR = "interval '10 minutes'";

    /** @param before    the choice to put back
     *  @param changedTo the category the payment must still be in for that */
    public record Kept(Transaction.CategoryChoice before, UUID changedTo) {}

    private final JdbcTemplate jdbc;

    public CategoryUndoStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Replaces what was kept for this payment: only its last change can be undone. */
    public void remember(UUID userId, UUID txnId, Transaction.CategoryChoice before, UUID changedTo) {
        jdbc.update("""
                INSERT INTO transaction_category_undo (txn_id, user_id, category_id, manually_set, needs_review,
                        decision_source, decision_rule_id, decision_confidence, changed_to)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (txn_id) DO UPDATE SET user_id = EXCLUDED.user_id, category_id = EXCLUDED.category_id,
                        manually_set = EXCLUDED.manually_set, needs_review = EXCLUDED.needs_review,
                        decision_source = EXCLUDED.decision_source, decision_rule_id = EXCLUDED.decision_rule_id,
                        decision_confidence = EXCLUDED.decision_confidence, changed_to = EXCLUDED.changed_to,
                        created_at = now()
                """, txnId, userId, before.categoryId(), before.manuallySet(), before.needsReview(),
                before.decisionSource().name(), before.decisionRuleId(), before.decisionConfidence(), changedTo);
    }

    /** The payments' categories were chosen another way since, so there is nothing to undo. */
    public void forget(Collection<UUID> txnIds) {
        if (txnIds.isEmpty()) return;
        jdbc.update("DELETE FROM transaction_category_undo WHERE txn_id = ANY (?)",
                (Object) txnIds.toArray(UUID[]::new));
    }

    public void forget(UUID txnId) {
        forget(List.of(txnId));
    }

    /** What was kept for this payment, while it can still be undone. */
    public Optional<Kept> find(UUID userId, UUID txnId) {
        return jdbc.query("""
                SELECT category_id, manually_set, needs_review, decision_source, decision_rule_id,
                       decision_confidence, changed_to
                FROM transaction_category_undo
                WHERE txn_id = ? AND user_id = ? AND created_at > now() - %s
                """.formatted(UNDO_FOR), (rs, n) -> new Kept(
                        new Transaction.CategoryChoice(rs.getObject("category_id", UUID.class),
                                rs.getBoolean("manually_set"), rs.getBoolean("needs_review"),
                                Transaction.DecisionSource.valueOf(rs.getString("decision_source")),
                                rs.getObject("decision_rule_id", UUID.class),
                                rs.getObject("decision_confidence", Integer.class)),
                        rs.getObject("changed_to", UUID.class)), txnId, userId)
                .stream().findFirst();
    }

    /** Removes what can no longer be undone. Returns how many rows went. */
    int deleteExpired() {
        return jdbc.update("DELETE FROM transaction_category_undo WHERE created_at <= now() - " + UNDO_FOR);
    }
}
