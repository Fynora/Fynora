package com.finora.people;

import com.finora.repository.PayeeJoinRepository;
import com.finora.util.PayeeJoins;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Loads one customer's {@link PayeeJoins}: one small query, empty for nearly everyone.
 *
 * <p>Many readers ask within one request (a Reports month asked seven times, measured in
 * PayeeJoinLookupCountIT), so inside a transaction the joins are read once and kept until it ends.
 * {@link #evict} drops them after a join is written, so the same transaction reads what it wrote.
 */
@Component
public class PayeeJoinReader {

    private final PayeeJoinRepository joins;

    public PayeeJoinReader(PayeeJoinRepository joins) {
        this.joins = joins;
    }

    public PayeeJoins forUser(UUID userId) {
        Map<UUID, PayeeJoins> cache = cache();
        if (cache == null) return PayeeJoins.of(joins.findByUserId(userId));
        return cache.computeIfAbsent(userId, u -> PayeeJoins.of(joins.findByUserId(u)));
    }

    /** Forget this user's joins for the rest of the transaction: call after writing a join. */
    public void evict(UUID userId) {
        Map<UUID, PayeeJoins> cache = cache();
        if (cache != null) cache.remove(userId);
    }

    /** Null-safe for services that take the reader by setter (their unit tests leave it unset). */
    public static PayeeJoins forUser(PayeeJoinReader reader, UUID userId) {
        return reader == null ? PayeeJoins.NONE : reader.forUser(userId);
    }

    /** The joins read in the current transaction, or null outside one. */
    @SuppressWarnings("unchecked")
    private Map<UUID, PayeeJoins> cache() {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) return null;
        Object held = TransactionSynchronizationManager.getResource(this);
        if (held != null) return (Map<UUID, PayeeJoins>) held;
        Map<UUID, PayeeJoins> fresh = new HashMap<>();
        TransactionSynchronizationManager.bindResource(this, fresh);
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                TransactionSynchronizationManager.unbindResourceIfPossible(PayeeJoinReader.this);
            }
        });
        return fresh;
    }
}
