package com.finora.people;

import com.finora.repository.PayeeJoinRepository;
import com.finora.util.PayeeJoins;
import org.springframework.stereotype.Component;

import java.util.UUID;

/** Loads one customer's {@link PayeeJoins}: one small query, empty for nearly everyone. */
@Component
public class PayeeJoinReader {

    private final PayeeJoinRepository joins;

    public PayeeJoinReader(PayeeJoinRepository joins) {
        this.joins = joins;
    }

    public PayeeJoins forUser(UUID userId) {
        return PayeeJoins.of(joins.findByUserId(userId));
    }

    /** Null-safe for services that take the reader by setter (their unit tests leave it unset). */
    public static PayeeJoins forUser(PayeeJoinReader reader, UUID userId) {
        return reader == null ? PayeeJoins.NONE : reader.forUser(userId);
    }
}
