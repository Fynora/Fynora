package com.finora.people;

import com.finora.entity.PersonSetting;
import com.finora.entity.Transaction;
import com.finora.repository.PersonSettingRepository;
import com.finora.util.CounterpartyIdentity;
import org.springframework.stereotype.Component;

import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * The category a person's service tag files their money-out payments into, for categorisation
 * (docs/superpowers/specs/2026-11-28-people-relationships-design.md §5.6, Sid 2026-12-03: the tag
 * always wins over what the payee learned).
 *
 * <p>Money out only: money in from a cook could be a refund or a repayment, so filing it as an
 * expense category would be a guess (§5.2). Keys that identify one payee only, so a tag never
 * files payments for someone else who shares a weak key (§2 anti-goals).
 *
 * <p>Read only by {@code CategorizationService}; the tag itself never leaves the account (no
 * corpus, no AI prompt): the answer is a category name the customer's own data already holds.
 */
@Component
public class PersonServiceTags {

    private final PersonSettingRepository settings;

    public PersonServiceTags(PersonSettingRepository settings) {
        this.settings = settings;
    }

    /** The tag's category for one payment, or empty when the tag does not decide it. */
    public Optional<String> categoryFor(UUID userId, String counterpartyKey, Transaction.Type direction) {
        return serviceTagFor(userId, counterpartyKey, direction).flatMap(PersonRelationship::categoryName);
    }

    /** The service tag that decides this payment's category, or empty when none does. */
    public Optional<PersonRelationship> serviceTagFor(UUID userId, String counterpartyKey, Transaction.Type direction) {
        if (direction != Transaction.Type.EXPENSE || !CounterpartyIdentity.identifiesOnePayee(counterpartyKey)) {
            return Optional.empty();
        }
        return settings.findByUserIdAndPersonKey(userId, counterpartyKey)
                .map(s -> PersonRelationship.ofStored(s.getRelationship()))
                .filter(tag -> tag.categoryName().isPresent());
    }

    /**
     * Every service-tagged payee's category, by person key, loaded once for an import staging pass
     * (see {@code ResolutionIndex}). Money out only, as {@link #categoryFor}: the caller looks it
     * up for money-out rows alone.
     */
    public Map<String, String> categoriesFor(UUID userId) {
        Map<String, String> byKey = new HashMap<>();
        for (PersonSetting s : settings.findByUserId(userId)) {
            if (!CounterpartyIdentity.identifiesOnePayee(s.getPersonKey())) continue;
            categoryOf(s).ifPresent(name -> byKey.put(s.getPersonKey(), name));
        }
        return byKey;
    }

    private static Optional<String> categoryOf(PersonSetting s) {
        PersonRelationship tag = PersonRelationship.ofStored(s.getRelationship());
        return tag == null ? Optional.empty() : tag.categoryName();
    }
}
