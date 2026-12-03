package com.finora.transactions;

import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.util.CounterpartyIdentity;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The payees "Tell us who" lists for a month (who-is-this design, section 8.2): nothing says who
 * they are and the customer has not said, their key names one payee, and money went to them that
 * month. Read by the who-only list and by the "Who you paid" card's count, so the two always agree.
 * Sorted or not does not matter here: this asks who, never what for.
 */
@Service
public class UnknownPayees {

    /**
     * One payee, both directions.
     *
     * @param rows     every counted live row of the payee, newest first
     * @param monthOut money paid to the payee in the month
     * @param allOut   money paid to the payee in all
     */
    public record Group(String key, List<Transaction> rows, BigDecimal monthOut, BigDecimal allOut, LocalDate latest) {}

    private final TransactionRepository transactionRepository;
    private final AccountRepository accountRepository;

    private com.finora.people.PayeeJoinReader joinReader;

    @org.springframework.beans.factory.annotation.Autowired
    void setJoinReader(com.finora.people.PayeeJoinReader joinReader) {
        this.joinReader = joinReader;
    }

    public UnknownPayees(TransactionRepository transactionRepository, AccountRepository accountRepository) {
        this.transactionRepository = transactionRepository;
        this.accountRepository = accountRepository;
    }

    /** Ranked: money out in the month, then in all, then the latest payment, then the key. */
    @Transactional(readOnly = true)
    public List<Group> forMonth(UUID userId, YearMonth month) {
        List<UUID> liveAccountIds = accountRepository.findByUserId(userId).stream().map(Account::getId).toList();
        if (liveAccountIds.isEmpty()) return List.of();
        // One payee under every spelling the user joined to it (payee joins design, section 6).
        com.finora.util.PayeeJoins joins = com.finora.people.PayeeJoinReader.forUser(joinReader, userId);
        Map<String, List<Transaction>> byKey = new LinkedHashMap<>();
        for (Transaction t : transactionRepository.findUnknownTypedRowsWithKey(userId, liveAccountIds)) {
            if (!CounterpartyIdentity.identifiesOnePayee(t.getCounterpartyKey()) || !PayeePattern.counts(t)) continue;
            byKey.computeIfAbsent(joins.mainOf(t.getCounterpartyKey()), k -> new ArrayList<>()).add(t);
        }
        List<Group> groups = new ArrayList<>();
        for (var e : byKey.entrySet()) {
            BigDecimal monthOut = BigDecimal.ZERO;
            BigDecimal allOut = BigDecimal.ZERO;
            for (Transaction t : e.getValue()) {
                if (t.getTxnType() != Transaction.Type.EXPENSE || t.getAmount() == null) continue;
                allOut = allOut.add(t.getAmount().abs());
                if (YearMonth.from(t.getTxnDate()).equals(month)) monthOut = monthOut.add(t.getAmount().abs());
            }
            if (monthOut.signum() <= 0) continue;
            List<Transaction> newestFirst = e.getValue().stream()
                    .sorted(Comparator.comparing(Transaction::getTxnDate).reversed()).toList();
            groups.add(new Group(e.getKey(), newestFirst, monthOut, allOut, newestFirst.get(0).getTxnDate()));
        }
        groups.sort(Comparator.comparing(Group::monthOut).reversed()
                .thenComparing(Group::allOut, Comparator.reverseOrder())
                .thenComparing(Group::latest, Comparator.reverseOrder())
                .thenComparing(Group::key));
        return groups;
    }
}
