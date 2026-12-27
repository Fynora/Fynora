package com.finora.people;

import com.finora.entity.Category;
import com.finora.entity.PersonRelationshipFiling;
import com.finora.entity.Transaction;
import com.finora.repository.PersonRelationshipFilingRepository;
import com.finora.service.CategorizationService;
import com.finora.transactions.TransactionService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * Re-files a person's past money-out payments when the customer gives them a service tag, and puts
 * them back on Undo (docs/superpowers/specs/2026-11-28-people-relationships-design.md §5.2, §5.4,
 * §5.6). Payments after the tag need nothing here: the tag decides them at categorisation time
 * ({@link PersonServiceTags}).
 *
 * <p>Which payments: the person's money-out rows on live accounts whose category the customer has
 * not set by hand, plus rows an earlier service tag filed that are still where it put it. Not a
 * payment with a People answer (lent, paid back, let go), not a transfer between the customer's own
 * accounts, not one typed a business, and not one already in the category. Filing
 * marks them chosen, as "apply to all similar" does, so without the second group a switch from Cook
 * to Landlord would see the cook's rows as the customer's own and leave them in Household help.
 */
@Service
public class PersonRelationshipFilingService {

    /** What one save filed. {@code undoId} is null when nothing was. */
    public record Filed(int count, UUID undoId) {}

    private final TransactionService transactions;
    private final CategorizationService categorization;
    private final PersonRelationshipFilingRepository filings;
    private final com.finora.repository.LoanEntryRepository loanEntries;
    private final PayeeJoinReader joinReader;

    public PersonRelationshipFilingService(TransactionService transactions, CategorizationService categorization,
                                           PersonRelationshipFilingRepository filings,
                                           com.finora.repository.LoanEntryRepository loanEntries,
                                           PayeeJoinReader joinReader) {
        this.transactions = transactions;
        this.categorization = categorization;
        this.filings = filings;
        this.loanEntries = loanEntries;
        this.joinReader = joinReader;
    }

    /** The tags themselves, for payments a tag filed when they were imported; setter-injected. */
    private PersonServiceTags serviceTags;

    @org.springframework.beans.factory.annotation.Autowired
    void setServiceTags(PersonServiceTags serviceTags) {
        this.serviceTags = serviceTags;
    }

    /**
     * The customer said the payee is a business after a service tag filed its payments (Sid
     * 2026-12-06: "put them back when I say business"). What a tag save filed goes back to the
     * choice it had, while it is still where the tag put it, as Undo would. What the tag filed as it
     * was imported has no earlier choice kept: the engine names it again, now without the tag. A
     * category the customer chose since stays theirs. Runs in the caller's transaction, after the
     * rows are typed a business.
     *
     * @return payments put back or filed again
     */
    @Transactional
    public int putBackForBusiness(UUID userId, java.util.Collection<Transaction> rows) {
        List<Transaction> out = rows.stream().filter(t -> t.getTxnType() == Transaction.Type.EXPENSE).toList();
        if (out.isEmpty()) return 0;
        Map<UUID, PersonRelationshipFiling> latest = new HashMap<>();
        filings.findByUserIdAndTxnIdIn(userId, out.stream().map(Transaction::getId).toList()).stream()
                .sorted(Comparator.comparing(PersonRelationshipFiling::getCreatedAt))
                .forEach(f -> latest.put(f.getTxnId(), f));
        int changed = 0;
        List<Transaction> filedAtImport = new ArrayList<>();
        for (Transaction t : out) {
            PersonRelationshipFiling f = latest.get(t.getId());
            if (f != null) {
                if (transactions.restoreCategoryChoice(userId, t.getId(), f.before(), f.getCategoryId())) changed++;
            } else if (filedByTheTagAtImport(userId, t)) {
                filedAtImport.add(t);
            }
        }
        return changed + transactions.refileByEngine(userId, filedAtImport);
    }

    /** In the tag's category as the engine's own answer (the tag files LEARNED_PATTERN), not the
     *  customer's choice. */
    private boolean filedByTheTagAtImport(UUID userId, Transaction t) {
        if (serviceTags == null || t.isCategoryManuallySet() || t.getCategoryId() == null
                || t.getDecisionSource() != Transaction.DecisionSource.LEARNED_PATTERN) {
            return false;
        }
        return serviceTags.categoryFor(userId, t.getCounterpartyKey(), Transaction.Type.EXPENSE)
                .flatMap(name -> categorization.existingCategoryNamed(userId, name))
                .map(c -> c.getId().equals(t.getCategoryId())).orElse(false);
    }

    /** Every spelling of the person (payee joins, #2710): a joined person is filed and put back as one. */
    private java.util.Set<String> spellings(UUID userId, String personKey) {
        com.finora.util.PayeeJoins joins = PayeeJoinReader.forUser(joinReader, userId);
        return joins.keysOf(personKey);
    }

    /** The category the tag files into, and how many payments it would re-file and leave. Read-only. */
    @Transactional(readOnly = true)
    public PeopleDtos.RelationshipPreviewDto preview(UUID userId, String personKey, PersonRelationship tag) {
        Optional<String> name = tag == null ? Optional.empty() : tag.categoryName();
        if (name.isEmpty()) return new PeopleDtos.RelationshipPreviewDto(null, 0, 0);
        Reach reach = reach(userId, personKey, existingCategoryId(userId, name.get()));
        return new PeopleDtos.RelationshipPreviewDto(name.get(), reach.toFile().size(), reach.kept());
    }

    /** Files the person's reachable money-out payments into the tag's category; nothing for a tag
     *  that names no category. Runs inside the caller's transaction. */
    @Transactional
    public Filed file(UUID userId, String personKey, PersonRelationship tag) {
        if (tag == null) return new Filed(0, null);
        Optional<String> name = tag.categoryName();
        if (name.isEmpty()) return new Filed(0, null);
        List<Transaction> rows = reach(userId, personKey, existingCategoryId(userId, name.get())).toFile();
        if (rows.isEmpty()) return new Filed(0, null);
        // By name, ignoring case: a customer's own "household help" is theirs to keep and is used.
        Category category = categorization.resolveOrCreateCategory(userId, name.get());
        UUID batch = UUID.randomUUID();
        Instant now = Instant.now();
        List<PersonRelationshipFiling> records = new ArrayList<>();
        for (Transaction t : rows) {
            // Under the payment's own spelling, so PayeeKeyCarry.filingsOfPayment carries it with the payment.
            records.add(new PersonRelationshipFiling(batch, userId, t.getCounterpartyKey(), tag.name(), t, category.getId(), now));
        }
        filings.saveAll(records);
        transactions.fileForPersonTag(userId, rows, category);
        return new Filed(rows.size(), batch);
    }

    /**
     * Puts back what one save filed: each payment to the choice it had, while it is still in the
     * category the save put it in (a choice the customer made since stays theirs). The save's records
     * go; an earlier save's stay, so a later tag still finds the rows that one filed.
     *
     * @return payments put back
     */
    @Transactional
    public int undo(UUID userId, String personKey, UUID undoId) {
        if (undoId == null) return 0;
        List<PersonRelationshipFiling> batch = filings.findByUserIdAndPersonKeyInAndBatchId(userId, spellings(userId, personKey), undoId);
        int restored = 0;
        for (PersonRelationshipFiling f : batch) {
            if (transactions.restoreCategoryChoice(userId, f.getTxnId(), f.before(), f.getCategoryId())) restored++;
        }
        filings.deleteAll(batch);
        return restored;
    }

    /** The tag that save set, when it filed anything; empty for an unknown or emptied save. Runs in
     *  the caller's write transaction (no readOnly: joining one would switch its flushing off). */
    public Optional<String> tagOfSave(UUID userId, String personKey, UUID undoId) {
        if (undoId == null) return Optional.empty();
        return filings.findByUserIdAndPersonKeyInAndBatchId(userId, spellings(userId, personKey), undoId).stream()
                .map(PersonRelationshipFiling::getRelationship).findFirst();
    }

    /** The payments that save filed, by id; empty for none. In the caller's transaction, as {@link #tagOfSave}. */
    public List<UUID> paymentsOfSave(UUID userId, String personKey, UUID undoId) {
        if (undoId == null) return List.of();
        return filings.findByUserIdAndPersonKeyInAndBatchId(userId, spellings(userId, personKey), undoId).stream()
                .map(PersonRelationshipFiling::getTxnId).toList();
    }

    private record Reach(List<Transaction> toFile, int kept) {}

    private UUID existingCategoryId(UUID userId, String name) {
        return categorization.existingCategoryNamed(userId, name).map(Category::getId).orElse(null);
    }

    /** {@code target}: the tag's category when the user has it; rows already there are neither
     *  counted nor touched (a payment the tag step filed since stays as the tag step left it). */
    private Reach reach(UUID userId, String personKey, UUID target) {
        java.util.Set<String> keys = spellings(userId, personKey);
        Map<UUID, Transaction> byId = new java.util.LinkedHashMap<>();
        for (String k : keys) {
            for (Transaction t : transactions.payeeRows(userId, k, Transaction.Type.EXPENSE)) byId.putIfAbsent(t.getId(), t);
        }
        List<Transaction> rows = new ArrayList<>(byId.values());
        Map<UUID, PersonRelationshipFiling> latest = latestFilingByTxn(userId, keys);
        // Money lent to the cook, or paid back to them, is not their pay; a let-go has its own
        // category and its own undo. Such a payment stays where it is, and counts as kept.
        java.util.Set<UUID> answered = rows.isEmpty() ? java.util.Set.of()
                : new java.util.HashSet<>(loanEntries.answeredAmong(userId, rows.stream().map(Transaction::getId).toList()));
        List<Transaction> toFile = new ArrayList<>();
        int kept = 0;
        for (Transaction t : rows) {
            if (target != null && target.equals(t.getCategoryId())) continue;
            // Linked as a transfer between the customer's own accounts: not a payment to the person.
            // Typed a business (the customer's who-is-this answer, else the narration): not their pay,
            // and its row shows "Business", not the tag.
            if (answered.contains(t.getId()) || t.isTransfer()
                    || t.getCounterpartyType() == com.finora.util.CounterpartyType.BUSINESS) {
                kept++;
                continue;
            }
            PersonRelationshipFiling filed = latest.get(t.getId());
            boolean stillWhereATagPutIt = filed != null && Objects.equals(t.getCategoryId(), filed.getCategoryId());
            if (!t.isCategoryManuallySet() || stillWhereATagPutIt) toFile.add(t);
            else kept++;
        }
        return new Reach(toFile, kept);
    }

    private Map<UUID, PersonRelationshipFiling> latestFilingByTxn(UUID userId, java.util.Set<String> keys) {
        Map<UUID, PersonRelationshipFiling> latest = new HashMap<>();
        filings.findByUserIdAndPersonKeyIn(userId, keys).stream()
                .sorted(Comparator.comparing(PersonRelationshipFiling::getCreatedAt))
                .forEach(f -> latest.put(f.getTxnId(), f));
        return latest;
    }
}
