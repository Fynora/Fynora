package com.finora.util;

import com.finora.entity.UserCounterpartyAnswer;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * One user's saved "who is this?" answers, by payee key -- what every counterparty writer reads so
 * a row for an answered payee is typed from the answer rather than the narration. Loaded once per
 * import, refresh or request, never per row.
 */
public record CounterpartyAnswers(Map<String, CounterpartyType> byKey) {

    public static final CounterpartyAnswers NONE = new CounterpartyAnswers(Map.of());

    public CounterpartyAnswers {
        byKey = Map.copyOf(byKey);
    }

    public static CounterpartyAnswers of(List<UserCounterpartyAnswer> rows) {
        Map<String, CounterpartyType> map = new HashMap<>();
        for (UserCounterpartyAnswer a : rows) map.put(a.getCounterpartyKey(), a.getCounterpartyType());
        return new CounterpartyAnswers(map);
    }

    public Optional<CounterpartyType> forKey(String key) {
        if (key == null || key.isBlank()) return Optional.empty();
        return Optional.ofNullable(byKey.get(key));
    }
}
