package com.finora.people;

import com.finora.entity.InflowKind;
import com.finora.entity.LoanEntry;
import com.finora.entity.SenderInflowRule;
import com.finora.entity.ShareLink;
import com.finora.entity.SplitRule;
import com.finora.entity.Transaction;
import com.finora.repository.AccountRepository;
import com.finora.repository.InflowKindRepository;
import com.finora.repository.LoanEntryRepository;
import com.finora.repository.SenderInflowRuleRepository;
import com.finora.repository.ShareLinkRepository;
import com.finora.repository.SplitRuleRepository;
import com.finora.repository.TransactionRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Loads what {@link PeopleLedger} needs for one user. Cheap for a user who never confirmed a share,
 * a rule or a loan -- four small reads and no transactions -- so every figure can ask for it.
 * Otherwise it reads only the rows those answers can touch: the rows they name, and for each rule its
 * sender's credits and its category's bills. Rows on a deleted account are left out (they keep
 * deleted_at unset, see DashboardService).
 */
@Service
public class PeopleLedgerService {

    private final ShareLinkRepository shareLinks;
    private final SplitRuleRepository splitRules;
    private final LoanEntryRepository loanEntries;
    private final InflowKindRepository inflowKinds;
    private final SenderInflowRuleRepository senderRules;
    private final AccountRepository accounts;
    private final TransactionRepository transactions;
    private final com.finora.repository.UserRepository users;

    public PeopleLedgerService(ShareLinkRepository shareLinks, SplitRuleRepository splitRules,
                               LoanEntryRepository loanEntries, InflowKindRepository inflowKinds,
                               SenderInflowRuleRepository senderRules, AccountRepository accounts,
                               TransactionRepository transactions, com.finora.repository.UserRepository users) {
        this.shareLinks = shareLinks;
        this.splitRules = splitRules;
        this.loanEntries = loanEntries;
        this.inflowKinds = inflowKinds;
        this.senderRules = senderRules;
        this.accounts = accounts;
        this.transactions = transactions;
        this.users = users;
    }

    /** Split bills (V353, spec Part 7); setter-injected like the joins. Unset reads none. */
    private com.finora.repository.BillSplitRepository billSplits;
    private com.finora.repository.SplitPartRepository splitParts;
    private com.finora.repository.SplitPaymentRepository splitPayments;

    @org.springframework.beans.factory.annotation.Autowired
    void setSplits(com.finora.repository.BillSplitRepository billSplits, com.finora.repository.SplitPartRepository splitParts,
                   com.finora.repository.SplitPaymentRepository splitPayments) {
        this.billSplits = billSplits;
        this.splitParts = splitParts;
        this.splitPayments = splitPayments;
    }

    /** The user's split bills as the ledger reads them; cash is dated by the day it was saved, in {@code zone}. */
    @Transactional(readOnly = true)
    public List<PeopleLedger.SplitView> splitsOf(UUID userId, java.time.ZoneId zone) {
        if (billSplits == null) return List.of();
        List<com.finora.entity.BillSplit> splits = billSplits.findByUserId(userId);
        if (splits.isEmpty()) return List.of();
        Map<UUID, List<PeopleLedger.PayView>> pays = new java.util.HashMap<>();
        for (com.finora.entity.SplitPayment p : splitPayments.findByUserId(userId)) {
            pays.computeIfAbsent(p.getPartId(), k -> new java.util.ArrayList<>()).add(new PeopleLedger.PayView(p.getCreditTxnId(),
                    p.getAmount(), p.getCreditTxnId() != null ? null : p.getCreatedAt().atZone(zone).toLocalDate()));
        }
        Map<UUID, List<PeopleLedger.PartView>> parts = new java.util.HashMap<>();
        for (com.finora.entity.SplitPart p : splitParts.findByUserId(userId)) {
            parts.computeIfAbsent(p.getSplitId(), k -> new java.util.ArrayList<>()).add(new PeopleLedger.PartView(p.getId(),
                    p.getPersonKey(), p.getPosition(), p.getAmount(), p.getLetGoAt() != null, pays.getOrDefault(p.getId(), List.of()),
                    p.getLetGoPageClosed() == null ? java.math.BigDecimal.ZERO : p.getLetGoPageClosed(), p.getDueDate()));
        }
        return splits.stream().map(s -> new PeopleLedger.SplitView(s.getId(), s.getBillTxnId(), parts.getOrDefault(s.getId(), List.of()),
                s.isReimburse(), s.getCreatedAt()))
                .toList();
    }

    /** Bills someone else paid (V377, Part 16 §6); setter-injected like the splits. Unset reads none. */
    private com.finora.repository.EventOtherBillRepository otherBills;
    private com.finora.repository.EventOtherBillPartRepository otherParts;

    @org.springframework.beans.factory.annotation.Autowired
    void setOtherBills(com.finora.repository.EventOtherBillRepository otherBills,
                       com.finora.repository.EventOtherBillPartRepository otherParts) {
        this.otherBills = otherBills;
        this.otherParts = otherParts;
    }

    /** The user's friend-paid bills as the ledger reads them: the user's own part (the part with no person),
     *  zero when they were left out. */
    @Transactional(readOnly = true)
    public List<PeopleLedger.OtherBillView> otherBillsOf(UUID userId) {
        if (otherBills == null) return List.of();
        List<com.finora.entity.EventOtherBill> bills = otherBills.findByUserId(userId);
        if (bills.isEmpty()) return List.of();
        Map<UUID, java.math.BigDecimal> userPart = new java.util.HashMap<>();
        for (com.finora.entity.EventOtherBillPart p : otherParts.findByUserId(userId)) {
            if (p.isUsers()) userPart.put(p.getOtherBillId(), p.getAmount());
        }
        return bills.stream().map(b -> new PeopleLedger.OtherBillView(b.getId(), b.getPayerKey(), b.getBillDate(),
                b.getCategoryId(), userPart.getOrDefault(b.getId(), java.math.BigDecimal.ZERO), b.getNote(), b.getCreatedAt())).toList();
    }

    /** Payee joins; setter-injected so nothing that builds this service changes. Unset reads none. */
    private PayeeJoinReader joinReader;

    @org.springframework.beans.factory.annotation.Autowired
    void setJoinReader(PayeeJoinReader joinReader) {
        this.joinReader = joinReader;
    }

    @Transactional(readOnly = true)
    public PeopleLedger forUser(UUID userId) {
        return forUser(userId, PayeeJoinReader.forUser(joinReader, userId));
    }

    /** The ledger read with {@code joins} -- the user's own, or the ones a join would make (its preview).
     *  Only reads: a repeated split (Part 7c) is made by the owner's own request, in
     *  {@link SplitRepeatInterceptor}, never by a read an admin page or a system pass can reach. */
    @Transactional(readOnly = true)
    public PeopleLedger forUser(UUID userId, com.finora.util.PayeeJoins joins) {
        List<ShareLink> links = shareLinks.findByUserId(userId);
        List<SplitRule> rules = splitRules.findByUserId(userId).stream().filter(SplitRule::isActive).toList();
        List<LoanEntry> entries = loanEntries.findByUserId(userId);
        java.time.ZoneId zone = com.finora.util.UserZone.forUser(users, userId);
        List<PeopleLedger.SplitView> splits = splitsOf(userId, zone);
        List<PeopleLedger.OtherBillView> friendBills = otherBillsOf(userId);
        if (links.isEmpty() && rules.isEmpty() && entries.isEmpty() && splits.isEmpty() && friendBills.isEmpty()) {
            return PeopleLedger.empty(joins);
        }

        Set<String> repaymentKeys = repaymentSenderKeys(userId);
        Set<UUID> ids = new HashSet<>();
        links.forEach(l -> { ids.add(l.getCreditTxnId()); ids.add(l.getBillTxnId()); });
        entries.forEach(e -> { if (e.getTxnId() != null) ids.add(e.getTxnId()); });
        splits.forEach(s -> {
            ids.add(s.billId());
            s.parts().forEach(p -> p.payments().forEach(x -> { if (x.creditId() != null) ids.add(x.creditId()); }));
        });
        Set<String> senderKeys = new HashSet<>(repaymentKeys);
        Set<UUID> ruleCategories = new HashSet<>();
        rules.forEach(r -> { senderKeys.add(r.getSenderKey()); ruleCategories.add(r.getBillCategoryId()); });
        // A joined sender's other spellings: their credits count for the rule and the repayment rule too.
        for (String k : Set.copyOf(senderKeys)) senderKeys.addAll(joins.keysOf(k));

        Map<UUID, Transaction> rows = new LinkedHashMap<>();
        transactions.findAllById(ids).forEach(t -> rows.put(t.getId(), t));
        if (!senderKeys.isEmpty()) {
            transactions.findByUserIdAndCounterpartyKeyIn(userId, senderKeys).forEach(t -> rows.put(t.getId(), t));
        }
        if (!ruleCategories.isEmpty()) {
            transactions.findByUserIdAndCategoryIdIn(userId, ruleCategories).forEach(t -> rows.put(t.getId(), t));
        }
        Set<UUID> liveAccounts = new HashSet<>();
        accounts.findByUserId(userId).forEach(a -> liveAccounts.add(a.getId()));
        List<Transaction> live = rows.values().stream()
                .filter(t -> userId.equals(t.getUserId()) && liveAccounts.contains(t.getAccountId())).toList();
        // "Paid in cash" has no payment: it counts on the day the user saved it, in their own zone.
        return PeopleLedger.build(live, links, rules, entries, splits, friendBills, repaymentKeys, zone, joins);
    }

    /** Every sender the user gave a kind (any kind): what their money is, the user already said. */
    @Transactional(readOnly = true)
    public Set<String> senderKeysWithAKind(UUID userId) {
        Set<String> keys = new HashSet<>();
        for (SenderInflowRule r : senderRules.findByUserId(userId)) keys.add(r.getCounterpartyKey());
        return keys;
    }

    /** Senders the user said always pay them back (a sender rule on the built-in Paid back kind). */
    Set<String> repaymentSenderKeys(UUID userId) {
        Set<UUID> paidBackKinds = new HashSet<>();
        for (InflowKind k : inflowKinds.findByUserId(userId)) {
            if (k.getBuiltIn() == InflowKind.BuiltIn.PAID_BACK) paidBackKinds.add(k.getId());
        }
        if (paidBackKinds.isEmpty()) return Set.of();
        Set<String> keys = new HashSet<>();
        for (SenderInflowRule r : senderRules.findByUserId(userId)) {
            if (paidBackKinds.contains(r.getInflowKindId())) keys.add(r.getCounterpartyKey());
        }
        return keys;
    }
}
