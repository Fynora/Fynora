package com.finora.service;

import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.InflowKind;
import com.finora.entity.SenderInflowRule;
import com.finora.repository.InflowKindRepository;
import com.finora.repository.SenderInflowRuleRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Set;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Loads a user's inflow choices, and is the one place production code builds a FlowTotals.Context. */
@Service
public class InflowChoiceService {

    private final InflowKindRepository kinds;
    private final SenderInflowRuleRepository rules;

    private final com.finora.people.PeopleLedgerService peopleLedgerService;

    /** No shares or loans -- for unit tests that build this by hand. */
    public InflowChoiceService(InflowKindRepository kinds, SenderInflowRuleRepository rules) {
        this(kinds, rules, null);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public InflowChoiceService(InflowKindRepository kinds, SenderInflowRuleRepository rules,
                               com.finora.people.PeopleLedgerService peopleLedgerService) {
        this.kinds = kinds;
        this.rules = rules;
        this.peopleLedgerService = peopleLedgerService;
    }

    /** Payee joins; setter-injected so the unit tests that build this by hand need no change. */
    private com.finora.people.PayeeJoinReader joinReader;

    @org.springframework.beans.factory.annotation.Autowired
    void setJoinReader(com.finora.people.PayeeJoinReader joinReader) {
        this.joinReader = joinReader;
    }

    @Transactional(readOnly = true)
    public InflowChoices forUser(UUID userId) {
        List<InflowKind> all = kinds.findByUserId(userId);
        if (all.isEmpty()) return InflowChoices.NONE;
        Map<UUID, InflowKind> byId = new HashMap<>();
        for (InflowKind k : all) byId.put(k.getId(), k);
        Map<String, UUID> bySender = new HashMap<>();
        for (SenderInflowRule r : rules.findByUserId(userId)) bySender.put(r.getCounterpartyKey(), r.getInflowKindId());
        // A joined sender's kind counts for every spelling of them: the main spelling's, else the
        // first in key order (payee joins design, section 7).
        com.finora.util.PayeeJoins joins = com.finora.people.PayeeJoinReader.forUser(joinReader, userId);
        if (!joins.isEmpty() && !bySender.isEmpty()) {
            Map<String, UUID> own = new HashMap<>(bySender);
            Set<String> done = new HashSet<>();
            for (String k : new java.util.TreeSet<>(own.keySet())) {
                String main = joins.mainOf(k);
                if (!done.add(main)) continue;
                UUID kind = own.containsKey(main) ? own.get(main) : own.get(k);
                for (String g : joins.keysOf(k)) bySender.put(g, kind);
            }
        }
        return new InflowChoices(byId, bySender);
    }

    /**
     * The credits the user has already explained: by an answer on the payment, by one remembered for
     * its sender, or as a share, repayment or loan in the people ledger. Reconciliation makes no
     * refund link over them, because a link outranks the answer (FlowClassifier).
     */
    @Transactional(readOnly = true)
    public java.util.function.Predicate<com.finora.entity.Transaction> explainedByUser(UUID userId) {
        InflowChoices choices = forUser(userId);
        com.finora.people.PeopleLedger people = peopleLedgerService == null
                ? com.finora.people.PeopleLedger.EMPTY : peopleLedgerService.forUser(userId);
        return credit -> choices.chosenFor(credit) != null || people.creditDecision(credit) != null;
    }

    /** Whether the people ledger already counts this credit as a share, repayment or loan. */
    @Transactional(readOnly = true)
    public boolean confirmedWithAPerson(UUID userId, com.finora.entity.Transaction credit) {
        return peopleLedgerService != null && peopleLedgerService.forUser(userId).creditDecision(credit) != null;
    }

    public FlowTotals.Context contextFor(UUID userId, Collection<Account> accounts, Collection<Category> categories) {
        return FlowTotals.context(accounts, categories, forUser(userId),
                peopleLedgerService == null ? com.finora.people.PeopleLedger.EMPTY : peopleLedgerService.forUser(userId));
    }
}
