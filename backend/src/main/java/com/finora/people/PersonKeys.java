package com.finora.people;

import com.finora.entity.Transaction;
import com.finora.util.CounterpartyIdentity;
import com.finora.util.PayeeJoins;

import java.util.Map;
import java.util.UUID;

/**
 * The person People reads a payment as (people spec Part 5): the person the customer said it was
 * ("Whose payment is this?", V351), else its payee key, then through payee joins to the joined person.
 * Every People reader asks here, never the payment's key directly.
 *
 * <p>A person key is a clear payee key or a person typed in by name ({@code manual:<id>}). People only:
 * the tables every customer shares keep the bank's key.
 */
public final class PersonKeys {

    public static final String TYPED_PREFIX = "manual:";

    public static final PersonKeys NONE = new PersonKeys(PayeeJoins.NONE, Map.of());

    private final PayeeJoins joins;
    private final Map<UUID, String> chosen;

    private PersonKeys(PayeeJoins joins, Map<UUID, String> chosen) {
        this.joins = joins;
        this.chosen = chosen;
    }

    /** {@code chosen}: payment id -> the person key the customer said it was. */
    public static PersonKeys of(PayeeJoins joins, Map<UUID, String> chosen) {
        return new PersonKeys(joins, Map.copyOf(chosen));
    }

    public PayeeJoins joins() { return joins; }

    /** The key the payment is read under, before joins: the chosen person, else the payment's own key. */
    public String keyOf(Transaction t) {
        if (t == null) return null;
        String c = t.getId() == null ? null : chosen.get(t.getId());
        return c != null ? c : t.getCounterpartyKey();
    }

    /** The joined person the payment counts for; for an unclear payment nobody chose, its unclear key. */
    public String personOf(Transaction t) {
        return joins.mainOf(keyOf(t));
    }

    /** Whether the customer said whose payment this is. */
    public boolean chosen(Transaction t) {
        return t != null && t.getId() != null && chosen.containsKey(t.getId());
    }

    /** Whether the payment counts for one person: a clear payee, or a person the customer chose. */
    public boolean hasPerson(Transaction t) {
        return isOnePerson(keyOf(t));
    }

    /** A clear payee key, or a person typed in by name. */
    public static boolean isOnePerson(String key) {
        return CounterpartyIdentity.identifiesOnePayee(key) || isTyped(key);
    }

    public static boolean isTyped(String key) {
        return key != null && key.startsWith(TYPED_PREFIX) && key.length() > TYPED_PREFIX.length();
    }
}
