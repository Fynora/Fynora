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

    /** Payee joins; setter-injected so the services that build this by hand need no change. */
    private PayeeJoinReader joinReader;

    @org.springframework.beans.factory.annotation.Autowired
    void setJoinReader(PayeeJoinReader joinReader) {
        this.joinReader = joinReader;
    }

    /** The names this user gave, by person key. Empty for most users: one small read. A joined person's
     *  name is under every spelling: the main one's, else the name another spelling was given
     *  (payee joins design, section 7). */
    public Map<String, String> namesFor(UUID userId) {
        Map<String, String> out = new HashMap<>();
        for (PersonSetting s : settings.findByUserId(userId)) {
            if (s.getDisplayName() != null) out.put(s.getPersonKey(), s.getDisplayName());
        }
        if (out.isEmpty()) return out;
        com.finora.util.PayeeJoins joins = PayeeJoinReader.forUser(joinReader, userId);
        if (joins.isEmpty()) return out;
        Map<String, String> joined = new HashMap<>(out);
        java.util.Set<String> done = new java.util.HashSet<>();
        // One name per joined person: the main one's, else the first named spelling in key order, so it
        // is the same one every time.
        for (String key : new java.util.TreeSet<>(out.keySet())) {
            String main = joins.mainOf(key);
            if (!done.add(main)) continue;
            String name = out.containsKey(main) ? out.get(main) : out.get(key);
            for (String k : joins.keysOf(key)) joined.put(k, name);
        }
        return joined;
    }

    /**
     * Who each person is to the user, by person key, for showing on their payments (ideas 5, 2026-12-06):
     * their tag, else RELATIVE for the old family switch. A joined person's under every spelling: the first
     * tag in {@link com.finora.util.PayeeJoins#keysOf} order, as the person page reads it; family if any
     * spelling was. Empty for most users: one small read.
     */
    public Map<String, PersonRelationship> relationshipsFor(UUID userId) {
        Map<String, PersonRelationship> tags = new HashMap<>();
        java.util.Set<String> family = new java.util.HashSet<>();
        for (PersonSetting s : settings.findByUserId(userId)) {
            PersonRelationship r = PersonRelationship.ofStored(s.getRelationship());
            if (r != null) tags.put(s.getPersonKey(), r);
            if (s.isFamily()) family.add(s.getPersonKey());
        }
        if (tags.isEmpty() && family.isEmpty()) return Map.of();
        com.finora.util.PayeeJoins joins = PayeeJoinReader.forUser(joinReader, userId);
        java.util.Set<String> keys = new java.util.HashSet<>(tags.keySet());
        keys.addAll(family);
        Map<String, PersonRelationship> out = new HashMap<>();
        for (String key : keys) {
            java.util.Set<String> spellings = joins.isEmpty() ? java.util.Set.of(key) : joins.keysOf(key);
            PersonRelationship shown = spellings.stream().map(tags::get).filter(java.util.Objects::nonNull).findFirst()
                    .orElse(spellings.stream().anyMatch(family::contains) ? PersonRelationship.RELATIVE : null);
            if (shown != null) for (String k : spellings) out.put(k, shown);
        }
        return out;
    }

    /** What to call the person on the other side of {@code t}: the user's name for them, else the bank's. */
    public static String label(Transaction t, Map<String, String> names) {
        String given = t == null || t.getCounterpartyKey() == null ? null : names.get(t.getCounterpartyKey());
        return given != null ? given : bankLabel(t);
    }

    /** Characters that print as nothing though they are letters or symbols: Hangul fillers, blank braille. */
    private static final java.util.Set<Integer> BLANK = java.util.Set.of(0x115F, 0x1160, 0x3164, 0xFFA0, 0x2800);

    /** {@code raw} as it is kept: no space around it, and null when there is nothing in it to see. */
    static String trimmed(String raw) {
        if (raw == null || raw.codePoints().noneMatch(PersonNames::visible)) return null;
        return raw.replaceAll("^[\\s\\p{Z}]+|[\\s\\p{Z}]+$", "");
    }

    private static boolean visible(int c) {
        return switch (Character.getType(c)) {
            case Character.CONTROL, Character.FORMAT, Character.SURROGATE, Character.UNASSIGNED,
                 Character.SPACE_SEPARATOR, Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR,
                 Character.NON_SPACING_MARK, Character.ENCLOSING_MARK -> false;
            default -> !BLANK.contains(c);
        };
    }

    /**
     * Whether every character may be in a name. Refused: controls and line breaks, half of a character,
     * and the invisible ones that can show a label backwards or make two names look alike. Kept: the two
     * joiners Indian scripts and emoji are written with, and the tags inside flag emoji.
     */
    static boolean allowed(String name) {
        return name.codePoints().noneMatch(c -> switch (Character.getType(c)) {
            case Character.CONTROL, Character.SURROGATE, Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR -> true;
            case Character.FORMAT -> c != 0x200C && c != 0x200D && !(c >= 0xE0020 && c <= 0xE007F);
            default -> false;
        });
    }

    /**
     * The name the user gave the one person a group of payments went to (a merchant in Reports, the
     * top merchant in Insights); null when they gave none, or the payments went to more than one person.
     */
    public static String givenName(java.util.Collection<Transaction> payments, Map<String, String> names) {
        if (names.isEmpty() || payments.isEmpty()) return null;
        // One person: one key, or spellings of one joined person, which share the name namesFor gives.
        String name = null;
        for (Transaction t : payments) {
            String n = t.getCounterpartyKey() == null ? null : names.get(t.getCounterpartyKey());
            if (n == null || (name != null && !name.equals(n))) return null;
            name = n;
        }
        return name;
    }

    /** Null-safe for services that take {@code PersonNames} by setter (their unit tests leave it unset). */
    public static Map<String, String> namesOrNone(PersonNames personNames, UUID userId) {
        return personNames == null ? Map.of() : personNames.namesFor(userId);
    }

    /** Newest by day, then by when it was saved, then by id: one payment every time, even two on one day. */
    public static final java.util.Comparator<Transaction> NEWEST = java.util.Comparator
            .comparing(Transaction::getTxnDate, java.util.Comparator.nullsFirst(java.util.Comparator.naturalOrder()))
            .thenComparing(Transaction::getCreatedAt, java.util.Comparator.nullsFirst(java.util.Comparator.naturalOrder()))
            .thenComparing(Transaction::getId, java.util.Comparator.nullsFirst(java.util.Comparator.naturalOrder()));

    /** The payment a person is named from: their newest on the user's list ({@code live} accounts), else
     *  (every account of theirs deleted) their newest anywhere. The person page's list of joins starts
     *  from the same payment, so its heading and the list never name one spelling twice. */
    public static java.util.Optional<Transaction> namingPayment(java.util.Collection<Transaction> rows,
                                                                java.util.Set<UUID> live) {
        java.util.Optional<Transaction> onList = rows.stream()
                .filter(t -> t.getTxnDate() != null && live.contains(t.getAccountId())).max(NEWEST);
        return onList.isPresent() ? onList : rows.stream().filter(t -> t.getTxnDate() != null).max(NEWEST);
    }

    /** The bank's name for them, ignoring any name the user gave: the person page shows it beside theirs. */
    public static String bankLabel(Transaction t) {
        return t == null ? "Unknown" : PayeeLabel.of(t, "Unknown");
    }
}
