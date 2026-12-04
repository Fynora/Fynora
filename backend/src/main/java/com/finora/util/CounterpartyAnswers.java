package com.finora.util;

import com.finora.entity.UserCounterpartyAnswer;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeSet;

/**
 * One user's saved "who is this?" answers, by payee key -- what every counterparty writer reads so
 * a row for an answered payee is typed from the answer rather than the narration. Loaded once per
 * import, refresh or request, never per row.
 *
 * <p>With the user's payee joins, a joined payee's answer is read in this order (payee joins design,
 * section 7): the answer given while joining (nearest the main key), the main key's saved answer, the
 * row's own key's, another key's in the group (in key order), else none.
 */
public record CounterpartyAnswers(Map<String, CounterpartyType> byKey, PayeeJoins joins) {

    public static final CounterpartyAnswers NONE = new CounterpartyAnswers(Map.of(), PayeeJoins.NONE);

    public CounterpartyAnswers {
        byKey = Map.copyOf(byKey);
        joins = joins == null ? PayeeJoins.NONE : joins;
    }

    public CounterpartyAnswers(Map<String, CounterpartyType> byKey) {
        this(byKey, PayeeJoins.NONE);
    }

    public static CounterpartyAnswers of(List<UserCounterpartyAnswer> rows) {
        return of(rows, PayeeJoins.NONE);
    }

    public static CounterpartyAnswers of(List<UserCounterpartyAnswer> rows, PayeeJoins joins) {
        Map<String, CounterpartyType> map = new HashMap<>();
        for (UserCounterpartyAnswer a : rows) map.put(a.getCounterpartyKey(), a.getCounterpartyType());
        return new CounterpartyAnswers(map, joins);
    }

    public Optional<CounterpartyType> forKey(String key) {
        if (key == null || key.isBlank()) return Optional.empty();
        if (joins.isEmpty()) return Optional.ofNullable(byKey.get(key));
        Optional<CounterpartyType> joined = joins.joinedType(key);
        if (joined.isPresent()) return joined;
        CounterpartyType main = byKey.get(joins.mainOf(key));
        if (main != null) return Optional.of(main);
        CounterpartyType own = byKey.get(key);
        if (own != null) return Optional.of(own);
        for (String k : new TreeSet<>(joins.keysOf(key))) {
            if (byKey.containsKey(k)) return Optional.of(byKey.get(k));
        }
        return Optional.empty();
    }
}
