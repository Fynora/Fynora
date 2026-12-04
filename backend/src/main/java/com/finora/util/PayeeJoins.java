package com.finora.util;

import com.finora.entity.PayeeJoin;

import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * One customer's payee joins (V346), loaded once per request, import or user, as {@link
 * CounterpartyAnswers} is. Payments keep their own key; a per-customer reader asks {@link #mainOf}
 * to group or compare, and {@link #keysOf} to look rows or saved data up (payee joins design,
 * section 6). {@link #NONE} changes nothing.
 *
 * <p>Never used by the tables every customer shares (the shared corpus, AI understandings and
 * suggestions): those keep the key the bank printed, or one customer's join would reach the others.
 */
public final class PayeeJoins {

    public static final PayeeJoins NONE = new PayeeJoins(Map.of(), Map.of());

    /** payee key -> the key it was joined to. */
    private final Map<String, String> next;
    private final Map<String, CounterpartyType> whoTypes;
    private final Map<String, String> mains = new HashMap<>();

    private PayeeJoins(Map<String, String> next, Map<String, CounterpartyType> whoTypes) {
        this.next = next;
        this.whoTypes = whoTypes;
        for (String key : next.keySet()) mains.put(key, follow(key));
        for (String main : new HashSet<>(mains.values())) mains.putIfAbsent(main, main);
    }

    public static PayeeJoins of(Collection<PayeeJoin> joins) {
        if (joins.isEmpty()) return NONE;
        Map<String, String> next = new HashMap<>();
        Map<String, CounterpartyType> who = new HashMap<>();
        for (PayeeJoin j : joins) {
            next.put(j.getPayeeKey(), j.getMainKey());
            if (j.getWhoType() != null) who.put(j.getPayeeKey(), j.getWhoType());
        }
        return new PayeeJoins(Map.copyOf(next), Map.copyOf(who));
    }

    public boolean isEmpty() {
        return next.isEmpty();
    }

    /** The end of {@code key}'s chain, or {@code key} itself. Null and blank come back unchanged. */
    public String mainOf(String key) {
        if (key == null || key.isBlank()) return key;
        return mains.getOrDefault(key, key);
    }

    /** Every key read as the same payee as {@code key}, itself included; empty for null or blank. */
    public Set<String> keysOf(String key) {
        if (key == null || key.isBlank()) return Set.of();
        String main = mainOf(key);
        Set<String> out = new LinkedHashSet<>();
        out.add(main);
        mains.forEach((k, m) -> { if (m.equals(main)) out.add(k); });
        out.add(key);
        return out;
    }

    public boolean same(String a, String b) {
        if (a == null || b == null || a.isBlank() || b.isBlank()) return false;
        return mainOf(a).equals(mainOf(b));
    }

    /**
     * The "who is this?" answer given while joining {@code key}'s person: it covers every spelling of
     * them, the main key included. Along the key's own chain the answer nearest the main wins; for a
     * key with none on its chain (the main key, say), a join straight into the main, then any join in
     * the group, in key order.
     */
    public Optional<CounterpartyType> joinedType(String key) {
        if (key == null || whoTypes.isEmpty()) return Optional.empty();
        CounterpartyType found = null;
        Set<String> seen = new HashSet<>();
        String k = key;
        while (k != null && next.containsKey(k) && seen.add(k)) {
            if (whoTypes.containsKey(k)) found = whoTypes.get(k);
            k = next.get(k);
        }
        if (found != null) return Optional.of(found);
        String main = mainOf(key);
        java.util.TreeSet<String> group = new java.util.TreeSet<>(keysOf(key));
        for (String g : group) if (whoTypes.containsKey(g) && main.equals(next.get(g))) return Optional.of(whoTypes.get(g));
        for (String g : group) if (whoTypes.containsKey(g)) return Optional.of(whoTypes.get(g));
        return Optional.empty();
    }

    /** These joins plus "{@code payee} is the same as {@code main}": what a join would make (its preview). */
    public PayeeJoins with(String payee, String main) {
        Map<String, String> n = new HashMap<>(next);
        n.put(payee, main);
        return new PayeeJoins(Map.copyOf(n), whoTypes);
    }

    /** These joins without the one that joined {@code payee}: what undoing it would leave. */
    public PayeeJoins without(String payee) {
        Map<String, String> n = new HashMap<>(next);
        n.remove(payee);
        Map<String, CounterpartyType> w = new HashMap<>(whoTypes);
        w.remove(payee);
        return n.isEmpty() ? NONE : new PayeeJoins(Map.copyOf(n), Map.copyOf(w));
    }

    /** Walks to the end of a chain. A stored loop (never written, but cheap to survive) ends at the
     *  smallest key on it, so every key of the loop agrees. */
    private String follow(String key) {
        Set<String> seen = new LinkedHashSet<>();
        String k = key;
        while (next.containsKey(k) && seen.add(k)) k = next.get(k);
        if (!next.containsKey(k)) return k;
        return seen.stream().min(String::compareTo).orElse(k);
    }
}
