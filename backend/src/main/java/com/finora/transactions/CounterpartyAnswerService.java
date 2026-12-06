package com.finora.transactions;

import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.exception.ApiException;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserCounterpartyAnswerRepository;
import com.finora.security.OwnershipGuard;
import com.finora.util.CounterpartyAnswers;
import com.finora.util.CounterpartyIdentity;
import com.finora.util.CounterpartyType;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * The customer's answer to "who is this?" (who-is-this design, section 6): the only writer of
 * customer-set counterparty types.
 *
 * <p>For a payee key that identifies one payee, the answer is saved per (customer, key) and stamped
 * on every live row of that key, both directions -- so rows imported later arrive answered too. For a
 * weaker key it is stamped on the one row only and nothing is saved: a weak key never carries an
 * answer to a stranger's payments.
 */
@Service
public class CounterpartyAnswerService {

    /**
     * How many rows changed, whether the answer was saved for the payee's future rows, and the asked
     * row's type afterwards -- after "Use automatic" only the server knows what the derived type is.
     */
    public record CounterpartyAnswerResult(int changed, boolean remembered, CounterpartyType type) {}

    private final TransactionRepository transactionRepository;
    private final AccountRepository accountRepository;
    private final UserCounterpartyAnswerRepository answerRepository;
    private final com.finora.service.ReconciliationService reconciliationService;

    /** Payee joins; setter-injected so the services built by hand need no change. Unset reads none. */
    private com.finora.people.PayeeJoinReader joinReader;
    private com.finora.repository.PayeeJoinRepository joinRepository;

    @org.springframework.beans.factory.annotation.Autowired
    void setJoins(com.finora.people.PayeeJoinReader joinReader, com.finora.repository.PayeeJoinRepository joinRepository) {
        this.joinReader = joinReader;
        this.joinRepository = joinRepository;
    }

    /** Puts back what a service tag filed when the customer says the payee is a business (Sid
     *  2026-12-06); setter-injected as the joins are. Unset puts nothing back. */
    private com.finora.people.PersonRelationshipFilingService relationshipFiling;

    @org.springframework.beans.factory.annotation.Autowired
    void setRelationshipFiling(com.finora.people.PersonRelationshipFilingService relationshipFiling) {
        this.relationshipFiling = relationshipFiling;
    }

    public CounterpartyAnswerService(TransactionRepository transactionRepository, AccountRepository accountRepository,
                                     UserCounterpartyAnswerRepository answerRepository,
                                     com.finora.service.ReconciliationService reconciliationService) {
        this.transactionRepository = transactionRepository;
        this.accountRepository = accountRepository;
        this.answerRepository = answerRepository;
        this.reconciliationService = reconciliationService;
    }

    @Transactional
    public CounterpartyAnswerResult answer(UUID userId, UUID transactionId, CounterpartyType type) {
        if (type == null || type == CounterpartyType.UNKNOWN) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Choose who this payee is.");
        }
        List<UUID> liveAccountIds = liveAccountIds(userId);
        Transaction row = liveRow(userId, transactionId, liveAccountIds);
        String key = row.getCounterpartyKey();
        Instant now = Instant.now();
        boolean onePayee = CounterpartyIdentity.identifiesOnePayee(key);
        int changed;
        if (onePayee) {
            // A joined payee is answered for every spelling, and the answer given while joining gives
            // way (payee joins design, section 8); undoing the join leaves this answer on each.
            java.util.Set<String> keys = com.finora.people.PayeeJoinReader.forUser(joinReader, userId).keysOf(key);
            for (String k : keys) answerRepository.upsert(userId, k, type.name());
            if (joinRepository != null && keys.size() > 1) {
                joinRepository.clearWhoType(userId, keys);
                if (joinReader != null) joinReader.evict(userId);
            }
            changed = keys.size() > 1
                    ? transactionRepository.stampCounterpartyAnswerOnKeys(userId, keys, type, liveAccountIds, now)
                    : transactionRepository.stampCounterpartyAnswer(userId, key, type, liveAccountIds, now);
            if (type == CounterpartyType.BUSINESS && relationshipFiling != null) {
                // Read after the stamp (it clears the persistence context), so these are typed BUSINESS.
                java.util.List<Transaction> rows = new java.util.ArrayList<>();
                for (String k : keys) {
                    rows.addAll(transactionRepository.findByUserIdAndCounterpartyKeyAndTxnTypeAndAccountIdIn(
                            userId, k, Transaction.Type.EXPENSE, liveAccountIds));
                }
                relationshipFiling.putBackForBusiness(userId, rows);
            }
        } else {
            changed = transactionRepository.stampCounterpartyAnswerOnRow(userId, row.getId(), type, now);
            if (type == CounterpartyType.BUSINESS && relationshipFiling != null) {
                transactionRepository.findById(row.getId())
                        .ifPresent(t -> relationshipFiling.putBackForBusiness(userId, java.util.List.of(t)));
            }
        }
        // A new type can change what reconciliation concludes (a shop's credit typed PERSON is never
        // linked to its payment by name, typed BUSINESS it is), as after any edit and the backfill sweep.
        if (changed > 0) reconciliationService.reconcileForUser(userId);
        return new CounterpartyAnswerResult(changed, onePayee, type);
    }

    /** "Use automatic": drops the saved answer for the row's payee and re-derives the affected rows. */
    @Transactional
    public CounterpartyAnswerResult reset(UUID userId, UUID transactionId) {
        List<UUID> liveAccountIds = liveAccountIds(userId);
        Transaction row = liveRow(userId, transactionId, liveAccountIds);
        String key = row.getCounterpartyKey();
        List<Transaction> affected;
        if (CounterpartyIdentity.identifiesOnePayee(key)) {
            // Every spelling of a joined payee goes back to the automatic answer together.
            java.util.Set<String> keys = com.finora.people.PayeeJoinReader.forUser(joinReader, userId).keysOf(key);
            for (String k : keys) answerRepository.deleteByUserIdAndCounterpartyKey(userId, k);
            if (joinRepository != null && keys.size() > 1) {
                joinRepository.clearWhoType(userId, keys);
                if (joinReader != null) joinReader.evict(userId);
            }
            affected = transactionRepository.findByUserIdAndCounterpartyKeyIn(userId, keys).stream()
                    .filter(t -> liveAccountIds.contains(t.getAccountId()))
                    .filter(Transaction::isCounterpartyTypeSetByCustomer)
                    .toList();
        } else {
            affected = row.isCounterpartyTypeSetByCustomer() ? List.of(row) : List.of();
        }
        for (Transaction t : affected) {
            t.setCounterpartyTypeSetByCustomer(false);
            t.applyCounterpartyTyping(t.getDescription(), CounterpartyAnswers.NONE);
        }
        transactionRepository.saveAll(affected);
        if (!affected.isEmpty()) reconciliationService.reconcileForUser(userId);
        // The persistence context hands back the same managed row, so this is its re-derived type.
        return new CounterpartyAnswerResult(affected.size(), false, row.getCounterpartyType());
    }

    private List<UUID> liveAccountIds(UUID userId) {
        return accountRepository.findByUserId(userId).stream().map(Account::getId).toList();
    }

    private Transaction liveRow(UUID userId, UUID transactionId, List<UUID> liveAccountIds) {
        Transaction row = OwnershipGuard.requireOwned(transactionRepository.findById(transactionId),
                Transaction::getUserId, userId, "Transaction");
        if (!liveAccountIds.contains(row.getAccountId())) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Transaction not found");
        }
        return row;
    }
}
