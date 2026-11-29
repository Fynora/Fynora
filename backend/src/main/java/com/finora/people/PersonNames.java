package com.finora.people;

import com.finora.entity.PersonSetting;
import com.finora.entity.Transaction;
import com.finora.repository.PersonSettingRepository;
import com.finora.util.PayeeLabel;
import org.springframework.stereotype.Service;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * The one place a person's label is made (people spec Part 8). The name the user gave them ("Rahul"),
 * else the bank's, from the payment ({@link PayeeLabel}). The balances list, the person page, a
 * payment's person, share chips, Insights questions and the Transactions list all read it here, and so
 * must the parts still to come: a joined person (Part 5) takes the target's name here, and the Split
 * screen and the shared summary (Parts 7, 10) read their labels from here. {@code PersonLabelGuardTest}
 * fails if code in this package builds a label any other way.
 */
@Service
public class PersonNames {
    private final PersonSettingRepository settings;

    public PersonNames(PersonSettingRepository settings) {
        this.settings = settings;
    }

    /** The names this user gave, by person key. Empty for most users: one small read. */
    public Map<String, String> namesFor(UUID userId) {
        Map<String, String> out = new HashMap<>();
        for (PersonSetting s : settings.findByUserId(userId)) {
            if (s.getDisplayName() != null) out.put(s.getPersonKey(), s.getDisplayName());
        }
        return out;
    }

    /** What to call the person on the other side of {@code t}: the user's name for them, else the bank's. */
    public static String label(Transaction t, Map<String, String> names) {
        String given = t == null || t.getCounterpartyKey() == null ? null : names.get(t.getCounterpartyKey());
        return given != null ? given : bankLabel(t);
    }

    /**
     * The name the user gave the one person a group of payments went to (a merchant in Reports, the
     * top merchant in Insights); null when they gave none, or the payments went to more than one person.
     */
    public static String givenName(java.util.Collection<Transaction> payments, Map<String, String> names) {
        if (names.isEmpty() || payments.isEmpty()) return null;
        String key = null;
        for (Transaction t : payments) {
            String k = t.getCounterpartyKey();
            if (k == null || (key != null && !key.equals(k))) return null;
            key = k;
        }
        return names.get(key);
    }

    /** Null-safe for services that take {@code PersonNames} by setter (their unit tests leave it unset). */
    public static Map<String, String> namesOrNone(PersonNames personNames, UUID userId) {
        return personNames == null ? Map.of() : personNames.namesFor(userId);
    }

    /** The bank's name for them, ignoring any name the user gave: the person page shows it beside theirs. */
    public static String bankLabel(Transaction t) {
        return t == null ? "Unknown" : PayeeLabel.of(t, "Unknown");
    }
}
