package com.finora.people;

import java.util.Optional;

/**
 * Who a person is to the customer (docs/superpowers/specs/2026-11-28-people-relationships-design.md
 * §4, decided by Sid 2026-11-28). Stored on {@code person_settings.relationship}; V346's CHECK lists
 * the same values in the same order.
 *
 * <p>A family tag behaves as the Family switch always has: no "lent?" question, no "settle it"
 * nudge. A service tag also names the category its person's payments file into. The other tags are
 * labels only.
 */
public enum PersonRelationship {
    SPOUSE(Group.FAMILY, null),
    PARENT(Group.FAMILY, null),
    CHILD(Group.FAMILY, null),
    SIBLING(Group.FAMILY, null),
    RELATIVE(Group.FAMILY, null),
    FRIEND(Group.SHARED_MONEY, null),
    FLATMATE(Group.SHARED_MONEY, null),
    COLLEAGUE(Group.SHARED_MONEY, null),
    LANDLORD(Group.SERVICE, "Rent"),
    TUTOR(Group.SERVICE, "Education"),
    DOCTOR(Group.SERVICE, "Health"),
    COOK(Group.SERVICE, Names.HOUSEHOLD_HELP),
    MAID(Group.SERVICE, Names.HOUSEHOLD_HELP),
    DRIVER(Group.SERVICE, Names.HOUSEHOLD_HELP),
    GARDENER(Group.SERVICE, Names.HOUSEHOLD_HELP),
    WATCHMAN(Group.SERVICE, Names.HOUSEHOLD_HELP),
    DHOBI(Group.SERVICE, Names.HOUSEHOLD_HELP),
    OTHER(Group.OTHER, null);

    public enum Group { FAMILY, SHARED_MONEY, SERVICE, OTHER }

    private static final class Names {
        static final String HOUSEHOLD_HELP = "Household help";
    }

    private final Group group;
    private final String categoryName;

    PersonRelationship(Group group, String categoryName) {
        this.group = group;
        this.categoryName = categoryName;
    }

    public Group group() { return group; }

    /** The tag as a person reads it: "Cook", "Landlord". */
    public String label() {
        return name().charAt(0) + name().substring(1).toLowerCase(java.util.Locale.ROOT);
    }

    /** The category a service tag files its person's money-out payments into; empty for any other tag. */
    public Optional<String> categoryName() { return Optional.ofNullable(categoryName); }

    /** Never asked about as a loan: what {@code person_settings.family} has always meant. */
    public boolean family() { return group == Group.FAMILY; }

    /** The stored value back to a tag; null for none or for a value this build does not know. */
    public static PersonRelationship ofStored(String stored) {
        if (stored == null) return null;
        try {
            return valueOf(stored);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
