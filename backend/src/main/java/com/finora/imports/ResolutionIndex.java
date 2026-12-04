package com.finora.imports;

import com.finora.entity.Transaction;
import com.finora.service.UserMerchantCategoryResolutionService.SavedCategory;

import java.util.Map;
import java.util.Optional;

/**
 * Every Tier-2 category resolution a user has (spec §3/§4), with who chose it (V319), pre-indexed
 * for one staging pass, so the read-only AI-fallback cache check costs nothing per row.
 *
 * <h2>Why this exists</h2>
 *
 * <p>{@code UserMerchantCategoryResolutionService.resolveReadOnly(userId, counterpartyKey,
 * direction)} is a live, unconditional {@code SELECT} on every call -- unlike {@code
 * MerchantNormalizationEngine.resolveReadOnly}, it has no per-transaction memo to amortize it,
 * because staging runs outside any transaction (see {@link MerchantIndex}'s own doc comment for
 * why). Calling it once per row from {@code TransactionNormalizer.normalize} reopens exactly the
 * kind of N+1 {@link MerchantIndex} and the hoisted {@code List<CategoryRule>} already fixed for
 * the other two per-row lookups in this pipeline -- caught by {@code ImportQueryCountIT} the same
 * way those were, the first time the two-tier AI resolution's own read-only path got wired into
 * the staging loop.
 *
 * <p>A user's resolved counterparties are bounded by their own transaction history, not by the
 * statement being staged, so -- like {@link MerchantIndex} -- the whole set can be loaded once,
 * eagerly, outside any transaction, and passed into {@code TransactionNormalizer.normalize} for
 * every row of the statement.
 */
public final class ResolutionIndex {

    private static final ResolutionIndex EMPTY = new ResolutionIndex(Map.of());

    /** The user's payee joins: a joined payee's saved answer is read through them. */
    private final com.finora.util.PayeeJoins joins;

    private final Map<Transaction.Type, Map<String, SavedCategory>> savedByDirectionThenKey;

    /**
     * Built only by {@code UserMerchantCategoryResolutionService.indexFor} (a different package
     * from this one), which is why this constructor is public rather than package-private: only
     * that class knows how to load the underlying resolution rows and resolve their category
     * names -- this class is deliberately just the storage, never the loading logic.
     */
    public ResolutionIndex(Map<Transaction.Type, Map<String, SavedCategory>> savedByDirectionThenKey) {
        this(savedByDirectionThenKey, com.finora.util.PayeeJoins.NONE);
    }

    public ResolutionIndex(Map<Transaction.Type, Map<String, SavedCategory>> savedByDirectionThenKey,
                           com.finora.util.PayeeJoins joins) {
        this(savedByDirectionThenKey, joins, null, null);
    }

    private ResolutionIndex(Map<Transaction.Type, Map<String, SavedCategory>> savedByDirectionThenKey,
                            com.finora.util.PayeeJoins joins,
                            Map<String, String> serviceTagCategoryByKey,
                            com.finora.util.CounterpartyAnswers counterpartyAnswers) {
        this.savedByDirectionThenKey = savedByDirectionThenKey;
        this.joins = joins == null ? com.finora.util.PayeeJoins.NONE : joins;
        this.serviceTagCategoryByKey = serviceTagCategoryByKey;
        this.counterpartyAnswers = counterpartyAnswers;
    }

    /**
     * The category of each service-tagged payee's money-out payments, by person key
     * ({@code PersonServiceTags.categoriesFor}), or null when this index was built without them:
     * the caller then looks the tag up live, so an index that never loaded tags cannot hide one.
     */
    private final Map<String, String> serviceTagCategoryByKey;

    /** This index plus the user's service tags, loaded once for the same staging pass; keeps the joins. */
    public ResolutionIndex withServiceTags(Map<String, String> serviceTagCategoryByKey) {
        return new ResolutionIndex(savedByDirectionThenKey, joins, Map.copyOf(serviceTagCategoryByKey),
                counterpartyAnswers);
    }

    /**
     * The user's "who is this?" answers ({@code user_counterparty_answers}), or null when this index
     * was built without them: the caller then reads them live, so an index that never loaded them
     * cannot hide one.
     */
    private final com.finora.util.CounterpartyAnswers counterpartyAnswers;

    /** This index plus the user's "who is this?" answers, loaded once for the same staging pass. */
    public ResolutionIndex withCounterpartyAnswers(com.finora.util.CounterpartyAnswers answers) {
        return new ResolutionIndex(savedByDirectionThenKey, joins, serviceTagCategoryByKey, answers);
    }

    /** The answers this index was built with; null when it was built without them. */
    public com.finora.util.CounterpartyAnswers counterpartyAnswers() {
        return counterpartyAnswers;
    }

    public static ResolutionIndex empty() {
        return EMPTY;
    }

    public Optional<SavedCategory> savedFor(String counterpartyKey, Transaction.Type direction) {
        Map<String, SavedCategory> byKey = savedByDirectionThenKey.get(direction);
        if (byKey == null) return Optional.empty();
        for (String key : com.finora.service.UserMerchantCategoryResolutionService.lookupOrder(counterpartyKey, joins)) {
            SavedCategory saved = byKey.get(key);
            if (saved != null) return Optional.of(saved);
        }
        return Optional.empty();
    }

    /** Whether {@link #serviceTagCategory} answers from this index rather than needing a live lookup. */
    public boolean hasServiceTags() {
        return serviceTagCategoryByKey != null;
    }

    /** The service tag's category for this payee; empty when untagged or when tags were not loaded. */
    public Optional<String> serviceTagCategory(String counterpartyKey) {
        if (serviceTagCategoryByKey == null || counterpartyKey == null) return Optional.empty();
        return Optional.ofNullable(serviceTagCategoryByKey.get(counterpartyKey));
    }
}
