package com.finora.people;

import com.finora.entity.LoanEntry;
import com.finora.entity.ShareLink;
import com.finora.entity.SplitRule;
import com.finora.entity.Transaction;
import com.finora.service.FlowClassifier;
import com.finora.util.CounterpartyIdentity;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.Deque;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * What the user's confirmed shares, split rules and loan entries mean for their figures
 * (docs/superpowers/specs/2026-10-18-shared-payments-and-loans-design.md §4-5). Pure: built from the
 * rows and the user's answers, nothing stored.
 *
 * <p>Rules are applied here, at read time, and never copied into share_links: a rule covers every past
 * month it matches, and removing it undoes every share it made. A row that is not among {@code rows},
 * or is a duplicate or superseded, makes every link and entry naming it vanish -- a re-upload that
 * replaced a credit must not keep lowering a bill.
 */
public final class PeopleLedger {

    /** How far either side of a credit a split rule looks for its bill (spec §6 A). */
    static final int RULE_WINDOW_DAYS = 14;

    public static final PeopleLedger EMPTY = new PeopleLedger(Map.of(), Map.of(), Set.of(), Map.of(), Map.of(), Map.of(),
            com.finora.util.PayeeJoins.NONE, Map.of(), Map.of(), List.of(), Map.of(), List.of(), MonthLines.NONE, FriendBills.NONE);

    /** A bill someone else paid (V377, Part 16 §6), as the ledger reads it: only {@code userPart}, the user's
     *  own part, moves a balance -- money the user owes {@code payerKey}, on the bill's day. {@code savedAt}:
     *  when the user added the bill; null when not known. */
    public record OtherBillView(UUID otherBillId, String payerKey, LocalDate date, UUID categoryId, BigDecimal userPart,
                                String note, Instant savedAt) {
        public OtherBillView(UUID otherBillId, String payerKey, LocalDate date, UUID categoryId, BigDecimal userPart) {
            this(otherBillId, payerKey, date, categoryId, userPart, null, null);
        }
    }

    /** What closed part of a friend-paid bill: the user paying the payer back from the bank, in cash, or
     *  money the payer already owed the user cancelling it out (D3). */
    public enum CoverKind { REPAID, CASH, COVERED }

    /** Part of the user's share of a friend-paid bill that is now covered, so their spending, in the bill's
     *  category, on {@code date} -- the day it was covered (D5). {@code sourceId}: the REPAID debit, the cash
     *  entry, or for COVERED the split part, lent payment or entry whose money the payer owed. */
    public record FriendSpend(UUID otherBillId, UUID categoryId, LocalDate date, BigDecimal amount, CoverKind via,
                              UUID sourceId) {}

    private record FriendBills(List<FriendSpend> spending, Map<UUID, BigDecimal> left, Map<UUID, BigDecimal> paidWithMoney,
                               Map<UUID, OtherBillView> views) {
        static final FriendBills NONE = new FriendBills(List.of(), Map.of(), Map.of(), Map.of());
    }

    /**
     * A line of "With people" in Reports (spec Part 14). The first six say why part of a payment out is not
     * the user's spending; the rest why part of money in is not their income.
     */
    public enum Line {
        LENT, REPAID, SHARE_OF_BILL, SPLIT_SETTLED, SPLIT_OWED, OFFICE_PART,
        PAID_BACK, PART_PAID, SHARE_RECEIVED, OFFICE_PAID, BORROWED, NOT_ANSWERED
    }

    /** Cash the user marked as settled with a person: in no bank figure, so only listed. {@code fromUser}:
     *  the user paid them, else they paid the user. */
    public record Cash(UUID entryId, String personKey, LocalDate date, BigDecimal amount, boolean fromUser) {}

    /** What the ledger takes off each bill and credit, by line, plus let-go counted as spending and cash. */
    private record MonthLines(Map<UUID, Map<Line, BigDecimal>> offSpending, Map<UUID, Map<Line, BigDecimal>> offIncome,
                              Map<UUID, BigDecimal> letGoSpent, List<Cash> cash) {
        static final MonthLines NONE = new MonthLines(Map.of(), Map.of(), Map.of(), List.of());
    }

    /** A part still owed: whose (main key), on which bill and its date, and how much is left (Part 7b). */
    public record OpenPart(UUID partId, UUID billId, String personKey, LocalDate billDate, BigDecimal left) {}

    /** A bill split among people (V353, spec Part 7), as the ledger reads it. {@code reimburse}: an office
     *  reimbursement (V359, Part 12): its one part, the employer's, lowers the bill but opens no balance.
     *  {@code savedAt}: when the user split the bill; null when not known. A part added later has no time of its own. */
    public record SplitView(UUID splitId, UUID billId, List<PartView> parts, boolean reimburse, Instant savedAt) {
        public SplitView(UUID splitId, UUID billId, List<PartView> parts) {
            this(splitId, billId, parts, false, null);
        }
        public SplitView(UUID splitId, UUID billId, List<PartView> parts, boolean reimburse) {
            this(splitId, billId, parts, reimburse, null);
        }
    }

    /** A reimbursement still waiting (Part 12): the employer's part, on which bill, and how much is left. */
    public record Waiting(UUID partId, UUID billId, String employerKey, LocalDate billDate, BigDecimal left) {}

    /** One person's part: {@code amount} as saved; {@code letGo}: the unpaid rest goes back to the user.
     *  {@code letGoPageClosed}: what the person's page had closed of it when it was let go, which stays counted. */
    public record PartView(UUID partId, String personKey, int position, BigDecimal amount, boolean letGo, List<PayView> payments,
                           BigDecimal letGoPageClosed, LocalDate dueDate) {
        public PartView(UUID partId, String personKey, int position, BigDecimal amount, boolean letGo, List<PayView> payments) {
            this(partId, personKey, position, amount, letGo, payments, BigDecimal.ZERO, null);
        }
        public PartView(UUID partId, String personKey, int position, BigDecimal amount, boolean letGo, List<PayView> payments,
                        BigDecimal letGoPageClosed) {
            this(partId, personKey, position, amount, letGo, payments, letGoPageClosed, null);
        }
    }

    /** Money that paid a part: a credit, or cash on {@code cashDay} when {@code creditId} is null. */
    public record PayView(UUID creditId, BigDecimal amount, LocalDate cashDay) {}

    /** What a part counts for now. {@code counted}: what it lowers the bill by and opens the person's
     *  balance with (capped by the bill; a let-go part, only what was paid). {@code paid}: what money
     *  closed of it, its own payments, {@code cashOnPersonPage} and {@code paidBackOnPersonPage};
     *  {@code left}: still owed. {@code cashOnPersonPage} / {@code letGoOnPersonPage}: how much "Paid in
     *  cash" and "Let go" on the person's page closed of it -- they close what is open with the person
     *  oldest first, as the balance does (Sid 2026-12-04: they count on the part too).
     *  {@code paidBackOnPersonPage}: money in answered "paid back", or filed so by the always-paid-back
     *  rule, that closed it the same way (Sid 2026-12-04, Part 7b). */
    public record PartStatus(BigDecimal counted, BigDecimal paid, BigDecimal left, BigDecimal cashOnPersonPage,
                             BigDecimal letGoOnPersonPage, BigDecimal paidBackOnPersonPage, BigDecimal cancelledOut) {
        PartStatus(BigDecimal counted, BigDecimal paid, BigDecimal left) {
            this(counted, paid, left, BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO);
        }
        /** {@code cancelledOut} (Part 16, D3): what of it money the user owed the person cancelled out: a bill
         *  they paid for the user, or money the user borrowed from them. Not in {@code paid} -- no money moved -- and not in {@code left}. */
        public PartStatus(BigDecimal counted, BigDecimal paid, BigDecimal left, BigDecimal cashOnPersonPage,
                          BigDecimal letGoOnPersonPage, BigDecimal paidBackOnPersonPage) {
            this(counted, paid, left, cashOnPersonPage, letGoOnPersonPage, paidBackOnPersonPage, BigDecimal.ZERO);
        }
    }

    public record Share(UUID creditId, UUID billId, BigDecimal amount, boolean fromRule) {}

    /** Positive: the person owes the user. Negative: the user owes them. {@code since}: the oldest
     *  date still open on that side. */
    public record Balance(String personKey, BigDecimal owedToUser, LocalDate since) {}

    /** What is still open of one movement of a balance, on the side the balance is on (spec Part 10).
     *  {@code left}: how much of it is still open, always positive; {@code original}: the whole
     *  movement, as the balance counted it. {@code txnId}: its payment, null for one with none.
     *  {@code kind}: the loan entry's direction that made it (PAID_BACK for the repayment rule). Money
     *  back closes the oldest first, so the items' {@code left} add up to the balance.
     *  {@code dueDate} (Part 13): when the loan entry or split part that made it is due; null with none.
     *  {@code entryId} / {@code partId}: that entry or part; null for what neither made. */
    public record OpenItem(LocalDate date, BigDecimal left, BigDecimal original, UUID txnId, String kind,
                           LocalDate dueDate, UUID entryId, UUID partId, UUID otherBillId) {
        public OpenItem(LocalDate date, BigDecimal left, BigDecimal original, UUID txnId, String kind) {
            this(date, left, original, txnId, kind, null, null, null, null);
        }
        public OpenItem(LocalDate date, BigDecimal left, BigDecimal original, UUID txnId, String kind,
                        LocalDate dueDate, UUID entryId, UUID partId) {
            this(date, left, original, txnId, kind, dueDate, entryId, partId, null);
        }
    }

    private static final FlowClassifier.FlowDecision SHARE = new FlowClassifier.FlowDecision(
            FlowClassifier.FlowClass.ADJUSTMENT, FlowClassifier.FlowReason.SHARE_OF_BILL);
    private static final FlowClassifier.FlowDecision PAID_BACK = new FlowClassifier.FlowDecision(
            FlowClassifier.FlowClass.ADJUSTMENT, FlowClassifier.FlowReason.PAID_BACK);
    private static final FlowClassifier.FlowDecision BORROWED = new FlowClassifier.FlowDecision(
            FlowClassifier.FlowClass.LIABILITY, FlowClassifier.FlowReason.BORROWED);

    private final Map<UUID, BigDecimal> sharedByBillId;
    private final Map<UUID, List<Share>> sharesByBillId;
    private final Set<UUID> droppedIds;
    private final Map<UUID, FlowClassifier.FlowDecision> creditDecisions;
    private final Map<String, Balance> balances;
    private final Map<String, List<OpenItem>> openItems;

    private final Map<UUID, PartStatus> partStatus;
    private final Map<UUID, BigDecimal> splitPaidByCredit;
    private final List<OpenPart> openParts;
    private final Map<UUID, BigDecimal> incomeTakenByCredit;
    private final List<Waiting> waitingReimbursements;

    private PeopleLedger(Map<UUID, BigDecimal> sharedByBillId, Map<UUID, List<Share>> sharesByBillId, Set<UUID> droppedIds,
                         Map<UUID, FlowClassifier.FlowDecision> creditDecisions, Map<String, Balance> balances,
                         Map<String, List<OpenItem>> openItems, com.finora.util.PayeeJoins joins,
                         Map<UUID, PartStatus> partStatus, Map<UUID, BigDecimal> splitPaidByCredit,
                         List<OpenPart> openParts, Map<UUID, BigDecimal> incomeTakenByCredit,
                         List<Waiting> waitingReimbursements, MonthLines monthLines, FriendBills friendBills) {
        this.monthLines = monthLines;
        this.friendBills = friendBills;
        this.openParts = openParts;
        this.incomeTakenByCredit = incomeTakenByCredit;
        this.waitingReimbursements = waitingReimbursements;
        this.partStatus = partStatus;
        this.splitPaidByCredit = splitPaidByCredit;
        this.sharedByBillId = sharedByBillId;
        this.sharesByBillId = sharesByBillId;
        this.droppedIds = droppedIds;
        this.creditDecisions = creditDecisions;
        this.balances = balances;
        this.openItems = openItems;
        this.joins = joins;
    }

    private final com.finora.util.PayeeJoins joins;
    private final MonthLines monthLines;
    private final FriendBills friendBills;

    /** Part 16 (D5): the user's parts of bills friends paid that are now covered, oldest first. Each is the
     *  user's spending in its bill's category on its date; no bank row carries it. */
    public List<FriendSpend> friendSpending() { return friendBills.spending(); }

    /** Friend-paid bill id -> what of the user's part is still owed; absent once nothing is. */
    public Map<UUID, BigDecimal> otherBillLeft() { return friendBills.left(); }

    /** Friend-paid bill id -> what money (a repayment or cash) paid of the user's part; absent for none. */
    public Map<UUID, BigDecimal> otherBillPaidWithMoney() { return friendBills.paidWithMoney(); }

    /** The friend-paid bill as this ledger read it (its payer, note, category); null for one it did not
     *  read -- a bill the user was left out of. */
    public OtherBillView otherBill(UUID otherBillId) { return friendBills.views().get(otherBillId); }

    /** Per bill, what of it is not the user's spending and why; the amounts add up to exactly what the
     *  figures leave out of it: the whole bill when it is dropped, else {@link #sharedByBillId}'s amount. */
    public Map<UUID, Map<Line, BigDecimal>> offSpending() { return monthLines.offSpending(); }

    /** Per credit, what of it is not the user's income and why; the amounts add up to the whole credit when
     *  it is dropped or the ledger decided it, else to {@link #incomeTakenByCredit}'s amount -- and a credit
     *  from a sender who always pays back counts in full as paid back. */
    public Map<UUID, Map<Line, BigDecimal>> offIncome() { return monthLines.offIncome(); }

    /** Per lent payment let go, how much of it is counted as the user's spending. */
    public Map<UUID, BigDecimal> letGoSpent() { return monthLines.letGoSpent(); }

    /** Cash settled with people, oldest first. */
    public List<Cash> cashSettled() { return monthLines.cash(); }

    /** Nothing linked or answered yet, read with {@code joins}: a question still compares spellings. */
    public static PeopleLedger empty(com.finora.util.PayeeJoins joins) {
        return joins.isEmpty() ? EMPTY : new PeopleLedger(Map.of(), Map.of(), Set.of(), Map.of(), Map.of(), Map.of(), joins,
                Map.of(), Map.of(), List.of(), Map.of(), List.of(), MonthLines.NONE, FriendBills.NONE);
    }

    /** The person a payee key is read as: its group's main key once joined (payee joins), else itself.
     *  {@link #balances} and {@link #openItems} are keyed this way. */
    public String personOf(String key) { return joins.mainOf(key); }

    /** The joins this ledger was built with. */
    public com.finora.util.PayeeJoins joins() { return joins; }

    /** Bill id -> the total of its shares, never more than the bill. */
    public Map<UUID, BigDecimal> sharedByBillId() { return sharedByBillId; }

    /** Rows no report counts: every credit with a share, every LENT or REPAID debit not let go. */
    public Set<UUID> droppedIds() { return droppedIds; }

    /** The ledger's reading of a credit, or null when it says nothing about it. */
    public FlowClassifier.FlowDecision creditDecision(Transaction t) {
        return t == null || t.getId() == null ? null : creditDecisions.get(t.getId());
    }

    public List<Share> sharesOf(UUID billId) { return sharesByBillId.getOrDefault(billId, List.of()); }

    /** Every share, all bills. */
    public List<Share> allShares() {
        return sharesByBillId.values().stream().flatMap(List::stream).toList();
    }

    /** How much of this credit is already linked as shares. */
    public BigDecimal sharedFromCredit(UUID creditId) {
        return allShares().stream().filter(s -> s.creditId().equals(creditId))
                .map(Share::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    /** Part id -> what the part counts for now (spec Part 7); absent for a part whose bill is gone. */
    public Map<UUID, PartStatus> partStatus() { return partStatus; }

    /** How much of this credit pays split parts. */
    public BigDecimal splitPaidFromCredit(UUID creditId) { return splitPaidByCredit.getOrDefault(creditId, BigDecimal.ZERO); }

    /** What is still owed on a person's split parts (by main key): the part of their balance no lent
     *  payment carries, so a let-go of their lent payments leaves it to the let-go with no payment. */
    public BigDecimal partsLeftOf(String personKey) {
        return openParts.stream().filter(p -> p.personKey().equals(personKey)).map(OpenPart::left)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    /** Every split part with something left, oldest bill first. Never an office reimbursement (Part 12). */
    public List<OpenPart> openParts() { return openParts; }

    /** Credit id -> how much of it paid office reimbursements, for a credit that is otherwise still income
     *  (Part 12: a salary that carried one). Reports take only that much off it (ReportRows.netting). A
     *  credit used wholly is in {@link #droppedIds} instead. */
    public Map<UUID, BigDecimal> incomeTakenByCredit() { return incomeTakenByCredit; }

    /** Office reimbursements with something still to come, oldest bill first (Part 12). */
    public List<Waiting> waitingReimbursements() { return waitingReimbursements; }

    /** How much of this credit is spoken for: its shares and the split parts it pays. What is left of it
     *  is the leftover the user is asked about. */
    public BigDecimal usedFromCredit(UUID creditId) { return sharedFromCredit(creditId).add(splitPaidFromCredit(creditId)); }

    /** By person key; a settled person (balance exactly zero) is absent. */
    public Map<String, Balance> balances() { return balances; }

    /** What is open with a person, oldest first; empty for one who is settled or unknown. */
    public List<OpenItem> openItems(String personKey) { return openItems.getOrDefault(personKey, List.of()); }

    public static PeopleLedger build(Collection<Transaction> rows, Collection<ShareLink> links,
                                     Collection<SplitRule> rules, Collection<LoanEntry> entries,
                                     Set<String> repaymentSenderKeys) {
        return build(rows, links, rules, entries, repaymentSenderKeys, com.finora.util.UserZone.DEFAULT);
    }

    /** The day an entry counts on: its payment's date, or for an entry with no payment ("paid in cash",
     *  a let-go's remainder) the day it was saved, in the user's own zone. */
    public static LocalDate entryDay(LoanEntry e, Transaction t, java.time.ZoneId zone) {
        if (t != null) return t.getTxnDate();
        return e.getCreatedAt() == null ? LocalDate.now(zone) : e.getCreatedAt().atZone(zone).toLocalDate();
    }

    /** {@code zone} is the user's: an entry with no payment is dated by the day it was saved there. */
    public static PeopleLedger build(Collection<Transaction> rows, Collection<ShareLink> links,
                                     Collection<SplitRule> rules, Collection<LoanEntry> entries,
                                     Set<String> repaymentSenderKeys, java.time.ZoneId zone) {
        return build(rows, links, rules, entries, repaymentSenderKeys, zone, com.finora.util.PayeeJoins.NONE);
    }

    /**
     * {@code joins}: the payees the user said are the same (payee joins design, section 6). Keys are
     * compared through them, and balances are kept by each group's main key, so a joined person has one
     * balance whichever spelling a payment or an answer is under.
     */
    public static PeopleLedger build(Collection<Transaction> rows, Collection<ShareLink> links,
                                     Collection<SplitRule> rules, Collection<LoanEntry> entries,
                                     Set<String> repaymentSenderKeys, java.time.ZoneId zone,
                                     com.finora.util.PayeeJoins joins) {
        return build(rows, links, rules, entries, List.of(), repaymentSenderKeys, zone, joins);
    }

    /**
     * {@code splits}: the user's split bills (spec Part 7, approach a). A part lowers its bill straight away
     * and opens the person's balance on the bill's day; money that paid it closes it and leaves income.
     * Parts come after the explicit shares on a bill and never take it below zero; a bill answered as a
     * loan is not also split.
     */
    public static PeopleLedger build(Collection<Transaction> rows, Collection<ShareLink> links,
                                     Collection<SplitRule> rules, Collection<LoanEntry> entries,
                                     Collection<SplitView> splits, Set<String> repaymentSenderKeys,
                                     java.time.ZoneId zone, com.finora.util.PayeeJoins joins) {
        return build(rows, links, rules, entries, splits, List.of(), repaymentSenderKeys, zone, joins);
    }

    /**
     * {@code otherBills}: bills someone else paid (Part 16 §6). The user's part is money they owe the payer from
     * the bill's day, read like a borrowing; whatever closes it -- money back, cash, or what the payer owes the
     * user (D3) -- is a {@link FriendSpend}.
     */
    public static PeopleLedger build(Collection<Transaction> rows, Collection<ShareLink> links,
                                     Collection<SplitRule> rules, Collection<LoanEntry> entries,
                                     Collection<SplitView> splits, Collection<OtherBillView> otherBills,
                                     Set<String> repaymentSenderKeys, java.time.ZoneId zone,
                                     com.finora.util.PayeeJoins joins) {
        Set<String> repaymentMains = new HashSet<>();
        for (String k : repaymentSenderKeys) repaymentMains.add(joins.mainOf(k));
        Map<UUID, Transaction> live = new HashMap<>();
        for (Transaction t : rows) {
            if (t.getId() != null && isLive(t)) live.put(t.getId(), t);
        }

        Map<UUID, BigDecimal> billLeft = new HashMap<>();
        Map<UUID, BigDecimal> creditLeft = new HashMap<>();
        Map<UUID, List<Share>> sharesByBill = new LinkedHashMap<>();
        Set<UUID> dropped = new HashSet<>();
        Map<UUID, FlowClassifier.FlowDecision> decisions = new HashMap<>();

        // Credits the user answered with a loan entry: a rule never reads them as a share.
        Set<UUID> answered = new HashSet<>();
        for (LoanEntry e : entries) if (e.getTxnId() != null) answered.add(e.getTxnId());

        // 1. Explicit links, oldest first.
        Set<UUID> explicitlyLinked = new HashSet<>();
        links.stream().sorted(Comparator.comparing(ShareLink::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .forEach(link -> {
                    Transaction credit = live.get(link.getCreditTxnId());
                    Transaction bill = live.get(link.getBillTxnId());
                    if (!isCredit(credit) || !isBill(bill)) return;
                    explicitlyLinked.add(credit.getId());
                    BigDecimal amount = min(link.getAmount(), left(creditLeft, credit), left(billLeft, bill));
                    record(credit, bill, amount, false, creditLeft, billLeft, sharesByBill);
                });

        // 1b. Split bills (Part 7): parts in order, each capped by what the shares left of the bill; the
        //     money that paid a part, capped by what is left of the credit and of the part.
        Map<UUID, PartStatus> partStatus = new HashMap<>();
        Map<UUID, BigDecimal> splitPaidByCredit = new HashMap<>();
        Map<UUID, BigDecimal> splitLowered = new HashMap<>();
        List<Event> splitEvents = new ArrayList<>();
        // Each part's own Event, so the balance walk can say what person-page cash and let-go closed of it.
        Map<UUID, Event> partEvents = new HashMap<>();
        // A part's own payments: money in, but not "paid back on their page" -- the part counts them itself.
        // Each payment of a part, with the event that opened the part.
        Map<Event, Event> partPayments = new IdentityHashMap<>();
        // Part 12: what credits paid of office reimbursements, and the credits that also paid a friend's part.
        Map<UUID, BigDecimal> reimbursedByCredit = new HashMap<>();
        // Part 14: what credits paid of friends' parts, and each part's bill and whether it is the office's.
        Map<UUID, BigDecimal> friendPaidByCredit = new HashMap<>();
        Map<UUID, UUID> partBill = new HashMap<>();
        Set<UUID> officeParts = new HashSet<>();
        Set<UUID> payingFriends = new HashSet<>();
        List<Waiting> waiting = new ArrayList<>();
        for (SplitView split : splits) {
            Transaction bill = live.get(split.billId());
            if (!isBill(bill) || answered.contains(bill.getId())) continue;
            List<PartView> parts = split.parts().stream().sorted(Comparator.comparingInt(PartView::position)).toList();
            for (PartView part : parts) {
                partBill.put(part.partId(), bill.getId());
                if (split.reimburse()) officeParts.add(part.partId());
                BigDecimal cap = part.amount().min(left(billLeft, bill)).max(BigDecimal.ZERO);
                BigDecimal paid = BigDecimal.ZERO;
                List<Event> ownPayments = new ArrayList<>();
                for (PayView pay : part.payments()) {
                    BigDecimal room = cap.subtract(paid);
                    if (room.signum() <= 0) break;
                    BigDecimal amount;
                    LocalDate day;
                    UUID creditId = null;
                    if (pay.creditId() == null) {
                        amount = pay.amount().min(room);
                        day = pay.cashDay();
                    } else {
                        Transaction credit = live.get(pay.creditId());
                        if (!isCredit(credit)) continue;
                        amount = pay.amount().min(room).min(left(creditLeft, credit));
                        if (amount.signum() <= 0) continue;
                        creditLeft.put(credit.getId(), left(creditLeft, credit).subtract(amount));
                        splitPaidByCredit.merge(credit.getId(), amount, BigDecimal::add);
                        if (split.reimburse()) reimbursedByCredit.merge(credit.getId(), amount, BigDecimal::add);
                        else {
                            payingFriends.add(credit.getId());
                            friendPaidByCredit.merge(credit.getId(), amount, BigDecimal::add);
                        }
                        day = credit.getTxnDate();
                        creditId = credit.getId();
                    }
                    if (amount.signum() <= 0 || day == null) continue;
                    paid = paid.add(amount);
                    if (split.reimburse()) continue; // the employer is no person: no balance moves
                    Event payment = new Event(joins.mainOf(part.personKey()), day, amount.negate(), Cap.NONE, false, creditId,
                            LoanEntry.Direction.PAID_BACK.name());
                    splitEvents.add(payment);
                    ownPayments.add(payment);
                }
                // Let go: what was paid, its own payments and what the person's page had closed of it then.
                BigDecimal counted = part.letGo() ? paid.add(part.letGoPageClosed()).min(cap) : cap;
                partStatus.put(part.partId(), new PartStatus(counted, paid, counted.subtract(paid)));
                if (counted.signum() <= 0) continue;
                billLeft.put(bill.getId(), left(billLeft, bill).subtract(counted));
                splitLowered.merge(bill.getId(), counted, BigDecimal::add);
                if (split.reimburse()) {
                    if (counted.subtract(paid).signum() > 0) {
                        waiting.add(new Waiting(part.partId(), bill.getId(), joins.mainOf(part.personKey()), bill.getTxnDate(),
                                counted.subtract(paid)));
                    }
                    continue;
                }
                Event opened = new Event(joins.mainOf(part.personKey()), bill.getTxnDate(), counted, Cap.NONE, false, bill.getId(),
                        LoanEntry.Direction.LENT.name(), null, part.partId(), part.dueDate(), split.savedAt());
                splitEvents.add(opened);
                partEvents.put(part.partId(), opened);
                ownPayments.forEach(payment -> partPayments.put(payment, opened));
            }
        }
        // A credit that paid a part is answered: no rule reads it as a share, and the repayment rule skips it.
        Set<UUID> paidParts = new HashSet<>(splitPaidByCredit.keySet());

        // 2. Split rules: credits from the sender with no explicit link and no loan entry, in date order.
        List<Transaction> byDate = live.values().stream()
                .sorted(Comparator.comparing(Transaction::getTxnDate).thenComparing(Transaction::getId)).toList();
        for (SplitRule rule : rules) {
            if (!rule.isActive() || !CounterpartyIdentity.identifiesOnePayee(rule.getSenderKey())) continue;
            for (Transaction credit : byDate) {
                if (!isCredit(credit) || !joins.same(rule.getSenderKey(), credit.getCounterpartyKey())) continue;
                if (explicitlyLinked.contains(credit.getId()) || answered.contains(credit.getId())
                        || paidParts.contains(credit.getId())) continue;
                for (Transaction bill : ruleCandidates(rule, credit, byDate, joins)) {
                    // A bill the user answered as a loan is not a shared bill.
                    if (answered.contains(bill.getId())) continue;
                    BigDecimal amount = left(creditLeft, credit).min(left(billLeft, bill));
                    if (amount.signum() <= 0) continue;
                    record(credit, bill, amount, true, creditLeft, billLeft, sharesByBill);
                    if (left(creditLeft, credit).signum() <= 0) break;
                }
            }
        }

        Map<UUID, BigDecimal> shared = new LinkedHashMap<>();
        sharesByBill.forEach((billId, list) -> {
            BigDecimal sum = list.stream().map(Share::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
            if (sum.signum() > 0) shared.put(billId, sum);
            for (Share s : list) {
                dropped.add(s.creditId());
                decisions.put(s.creditId(), SHARE);
            }
        });

        splitLowered.forEach((billId, amount) -> shared.merge(billId, amount, BigDecimal::add));
        // A credit that paid only office reimbursements and is not used up stays income, less what it paid
        // (Part 12: a salary that carried one); used up, or also paying a friend, it leaves income whole.
        Map<UUID, BigDecimal> incomeTaken = new HashMap<>();
        for (UUID creditId : paidParts) {
            BigDecimal reimbursed = reimbursedByCredit.get(creditId);
            if (reimbursed != null && !payingFriends.contains(creditId) && !dropped.contains(creditId)
                    && left(creditLeft, live.get(creditId)).signum() > 0) {
                incomeTaken.put(creditId, reimbursed);
                continue;
            }
            dropped.add(creditId);
            decisions.putIfAbsent(creditId, PAID_BACK);
        }
        waiting.sort(Comparator.comparing(Waiting::billDate).thenComparing(Waiting::partId));

        // 3. Loan entries, each for what its payment says now (entryAmount): an entry whose payment was
        //    corrected follows the correction, and one whose payment no longer fits it is gone.
        Map<UUID, BigDecimal> sharedFromCredit = new HashMap<>();
        sharesByBill.values().forEach(list -> list.forEach(s -> sharedFromCredit.merge(s.creditId(), s.amount(), BigDecimal::add)));
        // An entry on a credit beside the parts it pays is its leftover, as beside shares.
        splitPaidByCredit.forEach((id, amount) -> sharedFromCredit.merge(id, amount, BigDecimal::add));
        List<Event> events = new ArrayList<>(splitEvents);
        Map<UUID, Map<Line, BigDecimal>> entriesOnCredits = new HashMap<>();
        Map<UUID, Line> billAnswer = new HashMap<>();
        List<Cash> cashSettled = new ArrayList<>();
        for (LoanEntry e : entries) {
            Transaction t = e.getTxnId() == null ? null : live.get(e.getTxnId());
            BigDecimal amount = entryAmount(e, t, t == null ? BigDecimal.ZERO : sharedFromCredit.getOrDefault(t.getId(), BigDecimal.ZERO));
            if (amount == null) continue;
            LocalDate when = entryDay(e, t, zone);
            switch (e.getDirection()) {
                case PAID_BACK -> { if (isCredit(t)) entriesOnCredits.computeIfAbsent(t.getId(), k -> new EnumMap<>(Line.class)).merge(Line.PAID_BACK, amount, BigDecimal::add); }
                case BORROWED -> { if (isCredit(t)) entriesOnCredits.computeIfAbsent(t.getId(), k -> new EnumMap<>(Line.class)).merge(Line.BORROWED, amount, BigDecimal::add); }
                case LENT -> { if (isBill(t)) billAnswer.putIfAbsent(t.getId(), Line.LENT); }
                case REPAID -> { if (isBill(t)) billAnswer.putIfAbsent(t.getId(), Line.REPAID); }
                case CASH_SETTLED -> { if (when != null) cashSettled.add(new Cash(e.getId(), joins.mainOf(e.getPersonKey()), when, amount, e.isCashFromUser())); }
                default -> { }
            }
            Cap cap = switch (e.getDirection()) {
                // Money back moves only a balance they owe: past it, it flips (more back than lent), but
                // with nothing owed it is a debt Fynora never saw ("they owed you"), not money the user
                // owes -- or, when the user let a loan of theirs go, that loan coming back after all.
                case PAID_BACK -> Cap.WHILE_OWED;
                // Its mirror (spec Part 3): paying back moves only a balance the user owes, and past it
                // the excess flips; with nothing owed it is a debt Fynora never saw.
                case REPAID -> Cap.WHILE_OWING;
                // "Paid in cash" and the part of a let-go no lent payment carries close what is owed and
                // never more: a repayment the user marks later, dated before them, already closed it.
                case CASH_SETTLED -> e.isCashFromUser() ? Cap.UP_TO_ZERO : Cap.TO_ZERO;
                case LET_GO -> t == null ? Cap.TO_ZERO : Cap.NONE;
                default -> Cap.NONE;
            };
            // The user paying them in cash closes what the user owes: the other way from their paying.
            BigDecimal signed = e.getDirection() == LoanEntry.Direction.CASH_SETTLED && e.isCashFromUser()
                    ? amount : signed(e.getDirection(), amount);
            boolean takesDue = e.getDirection() == LoanEntry.Direction.LENT || e.getDirection() == LoanEntry.Direction.BORROWED;
            events.add(new Event(joins.mainOf(e.getPersonKey()), when, signed, cap,
                    e.getDirection() == LoanEntry.Direction.LET_GO, t == null ? null : t.getId(), e.getDirection().name(),
                    e.getId(), null, takesDue ? e.getDueDate() : null, e.getCreatedAt()));
        }
        for (LoanEntry e : entries) {
            Transaction t = e.getTxnId() == null ? null : live.get(e.getTxnId());
            if (t == null) continue; // its row is gone: so is the entry
            switch (e.getDirection()) {
                case PAID_BACK -> { if (isCredit(t) && !decisions.containsKey(t.getId())) decisions.put(t.getId(), PAID_BACK); }
                case BORROWED -> { if (isCredit(t) && !decisions.containsKey(t.getId())) decisions.put(t.getId(), BORROWED); }
                default -> { }
            }
        }

        // 4. The repayment rule: a credit from the sender with no link or entry counts toward what
        //    they owe, never past zero.
        Set<UUID> alwaysPaidBack = new HashSet<>();
        for (Transaction t : byDate) {
            if (!isCredit(t) || t.getCounterpartyKey() == null || !repaymentMains.contains(joins.mainOf(t.getCounterpartyKey()))) continue;
            if (answered.contains(t.getId()) || decisions.containsKey(t.getId())) continue;
            if (!CounterpartyIdentity.identifiesOnePayee(t.getCounterpartyKey())) continue;
            events.add(new Event(joins.mainOf(t.getCounterpartyKey()), t.getTxnDate(), t.getAmount().negate(), Cap.TO_ZERO, false, t.getId(),
                    LoanEntry.Direction.PAID_BACK.name()));
            alwaysPaidBack.add(t.getId());
        }

        // 5. Bills a friend paid (Part 16): the user's part, owed to the payer from the bill's day.
        Map<UUID, OtherBillView> otherById = new HashMap<>();
        for (OtherBillView b : otherBills) {
            if (b.userPart() == null || b.userPart().signum() <= 0) continue;
            otherById.put(b.otherBillId(), b);
            events.add(new Event(joins.mainOf(b.payerKey()), b.date(), b.userPart().negate(), Cap.NONE, false, null,
                    LoanEntry.Direction.BORROWED.name(), null, null, null, b.otherBillId(), b.savedAt()));
        }

        Map<UUID, BigDecimal> reclaimed = new HashMap<>();
        Map<String, List<OpenItem>> openItems = new HashMap<>();
        Map<Event, BigDecimal[]> closedOnPersonPage = new IdentityHashMap<>();
        partEvents.values().forEach(ev -> closedOnPersonPage.put(ev,
                new BigDecimal[]{BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO}));
        List<FriendSpend> covers = new ArrayList<>();
        Map<String, Balance> balances = balances(events, reclaimed, openItems, closedOnPersonPage, partPayments, otherById, covers, zone);
        // A part's own payments come first; what person-page cash, paid-back money and let-go reached of it
        // closes the rest.
        partEvents.forEach((partId, ev) -> {
            PartStatus own = partStatus.get(partId);
            BigDecimal[] closed = closedOnPersonPage.get(ev);
            BigDecimal cash = closed[0].min(own.left()).max(BigDecimal.ZERO);
            BigDecimal back = closed[2].min(own.left().subtract(cash)).max(BigDecimal.ZERO);
            BigDecimal covered = closed[3].min(own.left().subtract(cash).subtract(back)).max(BigDecimal.ZERO);
            BigDecimal letGo = closed[1].min(own.left().subtract(cash).subtract(back).subtract(covered)).max(BigDecimal.ZERO);
            if (cash.signum() == 0 && letGo.signum() == 0 && back.signum() == 0 && covered.signum() == 0) return;
            partStatus.put(partId, new PartStatus(own.counted(), own.paid().add(cash).add(back),
                    own.left().subtract(cash).subtract(back).subtract(covered).subtract(letGo), cash, letGo, back, covered));
        });
        List<OpenPart> openParts = new ArrayList<>();
        partEvents.forEach((partId, ev) -> {
            BigDecimal left = partStatus.get(partId).left();
            if (left.signum() > 0) openParts.add(new OpenPart(partId, ev.txnId(), ev.personKey(), ev.date(), left));
        });
        openParts.sort(Comparator.comparing(OpenPart::billDate).thenComparing(OpenPart::partId));

        // A lent payment let go becomes spending, but only the part that never came back: the rest
        // nets off it the way a share does, so a half-repaid loan let go costs half. Money back marked
        // after the let-go (reclaimed) takes that much off it again.
        Map<UUID, BigDecimal> letGoAmount = new HashMap<>();
        for (Event ev : events) {
            if (ev.letGo() && ev.txnId() != null) letGoAmount.merge(ev.txnId(), ev.amount().negate(), BigDecimal::add);
        }
        reclaimed.forEach((txnId, back) -> letGoAmount.merge(txnId, back.negate(), BigDecimal::add));
        letGoAmount.values().removeIf(v -> v.signum() <= 0);
        for (LoanEntry e : entries) {
            Transaction t = e.getTxnId() == null ? null : live.get(e.getTxnId());
            if ((e.getDirection() == LoanEntry.Direction.LENT || e.getDirection() == LoanEntry.Direction.REPAID)
                    && isBill(t) && !letGoAmount.containsKey(t.getId())) {
                dropped.add(t.getId());
            }
        }
        Map<UUID, BigDecimal> letGoCameBack = new HashMap<>();
        Map<UUID, BigDecimal> letGoSpent = new HashMap<>();
        letGoAmount.forEach((txnId, gone) -> {
            Transaction debit = live.get(txnId);
            if (!isBill(debit) || debit.getAmount() == null) return;
            BigDecimal cameBack = debit.getAmount().subtract(gone).min(debit.getAmount());
            if (cameBack.signum() > 0) {
                shared.merge(txnId, cameBack, BigDecimal::add);
                letGoCameBack.put(txnId, cameBack);
            }
            BigDecimal spent = debit.getAmount().subtract(cameBack.max(BigDecimal.ZERO));
            if (spent.signum() > 0) letGoSpent.put(txnId, spent);
        });

        MonthLines monthLines = monthLines(live.values(), dropped, decisions, sharesByBill, partStatus, partBill, officeParts,
                letGoCameBack, letGoSpent, billAnswer, friendPaidByCredit, reimbursedByCredit, entriesOnCredits, incomeTaken,
                alwaysPaidBack, cashSettled);

        return new PeopleLedger(Map.copyOf(shared), Map.copyOf(sharesByBill), Set.copyOf(dropped),
                Map.copyOf(decisions), balances, Map.copyOf(openItems), joins, Map.copyOf(partStatus),
                Map.copyOf(splitPaidByCredit), List.copyOf(openParts), Map.copyOf(incomeTaken), List.copyOf(waiting), monthLines,
                friendBills(covers, openItems, otherById));
    }

    /** Part 16: the covers oldest first, and per friend-paid bill what is still owed and what money paid. */
    private static FriendBills friendBills(List<FriendSpend> covers, Map<String, List<OpenItem>> openItems,
                                           Map<UUID, OtherBillView> views) {
        if (views.isEmpty()) return FriendBills.NONE;
        List<FriendSpend> sorted = covers.stream().sorted(Comparator.comparing(FriendSpend::date)
                .thenComparing(FriendSpend::otherBillId).thenComparing(s -> s.via().ordinal())).toList();
        Map<UUID, BigDecimal> left = new HashMap<>();
        openItems.values().forEach(list -> list.forEach(i -> {
            if (i.otherBillId() != null) left.merge(i.otherBillId(), i.left(), BigDecimal::add);
        }));
        Map<UUID, BigDecimal> money = new HashMap<>();
        for (FriendSpend s : sorted) {
            if (s.via() != CoverKind.COVERED) money.merge(s.otherBillId(), s.amount(), BigDecimal::add);
        }
        return new FriendBills(sorted, Map.copyOf(left), Map.copyOf(money), Map.copyOf(views));
    }

    /** Part 14: each bill's and credit's lines (see {@link #offSpending}, {@link #offIncome}). */
    private static MonthLines monthLines(Collection<Transaction> live, Set<UUID> dropped,
                                         Map<UUID, FlowClassifier.FlowDecision> decisions, Map<UUID, List<Share>> sharesByBill,
                                         Map<UUID, PartStatus> partStatus, Map<UUID, UUID> partBill, Set<UUID> officeParts,
                                         Map<UUID, BigDecimal> letGoCameBack, Map<UUID, BigDecimal> letGoSpent,
                                         Map<UUID, Line> billAnswer, Map<UUID, BigDecimal> friendPaidByCredit,
                                         Map<UUID, BigDecimal> reimbursedByCredit, Map<UUID, Map<Line, BigDecimal>> entriesOnCredits,
                                         Map<UUID, BigDecimal> incomeTaken, Set<UUID> alwaysPaidBack, List<Cash> cash) {
        Map<UUID, Map<Line, BigDecimal>> offSpending = new HashMap<>();
        Map<UUID, Map<Line, BigDecimal>> offIncome = new HashMap<>();
        Map<UUID, Map<Line, BigDecimal>> partLines = new HashMap<>();
        partStatus.forEach((partId, st) -> {
            UUID billId = partBill.get(partId);
            if (billId == null || st.counted().signum() <= 0) return;
            Map<Line, BigDecimal> lines = partLines.computeIfAbsent(billId, k -> new EnumMap<>(Line.class));
            if (officeParts.contains(partId)) {
                lines.merge(Line.OFFICE_PART, st.counted(), BigDecimal::add);
            } else {
                BigDecimal owed = st.left().max(BigDecimal.ZERO);
                lines.merge(Line.SPLIT_OWED, owed, BigDecimal::add);
                lines.merge(Line.SPLIT_SETTLED, st.counted().subtract(owed), BigDecimal::add);
            }
        });
        Map<UUID, BigDecimal> sharesFromCredit = new HashMap<>();
        for (Transaction t : live) {
            Map<Line, BigDecimal> lines = new EnumMap<>(Line.class);
            if (isBill(t)) {
                if (dropped.contains(t.getId())) {
                    lines.put(billAnswer.getOrDefault(t.getId(), Line.LENT), t.getAmount());
                } else {
                    for (Share s : sharesByBill.getOrDefault(t.getId(), List.of())) {
                        lines.merge(Line.SHARE_OF_BILL, s.amount(), BigDecimal::add);
                        sharesFromCredit.merge(s.creditId(), s.amount(), BigDecimal::add);
                    }
                    partLines.getOrDefault(t.getId(), Map.of()).forEach((k, v) -> lines.merge(k, v, BigDecimal::add));
                    BigDecimal back = letGoCameBack.get(t.getId());
                    if (back != null) lines.merge(Line.LENT, back, BigDecimal::add);
                }
                put(offSpending, t.getId(), lines);
            }
        }
        for (Transaction t : live) {
            if (!isCredit(t)) continue;
            Map<Line, BigDecimal> lines = new EnumMap<>(Line.class);
            boolean whole = dropped.contains(t.getId()) || decisions.containsKey(t.getId());
            if (whole) {
                lines.merge(Line.SHARE_RECEIVED, sharesFromCredit.getOrDefault(t.getId(), BigDecimal.ZERO), BigDecimal::add);
                lines.merge(Line.PART_PAID, friendPaidByCredit.getOrDefault(t.getId(), BigDecimal.ZERO), BigDecimal::add);
                lines.merge(Line.OFFICE_PAID, reimbursedByCredit.getOrDefault(t.getId(), BigDecimal.ZERO), BigDecimal::add);
                entriesOnCredits.getOrDefault(t.getId(), Map.of()).forEach((k, v) -> lines.merge(k, v, BigDecimal::add));
                BigDecimal rest = t.getAmount().subtract(lines.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add));
                if (rest.signum() > 0) {
                    // Decided without an amount for all of it (a paid-back or borrowed whole credit): the
                    // decision's line; dropped with nothing said about the rest: still to answer.
                    FlowClassifier.FlowDecision d = decisions.get(t.getId());
                    Line line = dropped.contains(t.getId()) ? Line.NOT_ANSWERED
                            : d != null && d.reason() == FlowClassifier.FlowReason.BORROWED ? Line.BORROWED : Line.PAID_BACK;
                    lines.merge(line, rest, BigDecimal::add);
                }
            } else if (incomeTaken.containsKey(t.getId())) {
                lines.put(Line.OFFICE_PAID, incomeTaken.get(t.getId()));
            } else if (alwaysPaidBack.contains(t.getId())) {
                lines.put(Line.PAID_BACK, t.getAmount());
            }
            put(offIncome, t.getId(), lines);
        }
        List<Cash> sortedCash = cash.stream().sorted(Comparator.comparing(Cash::date)).toList();
        return new MonthLines(Map.copyOf(offSpending), Map.copyOf(offIncome), Map.copyOf(letGoSpent), sortedCash);
    }

    private static void put(Map<UUID, Map<Line, BigDecimal>> into, UUID id, Map<Line, BigDecimal> lines) {
        lines.values().removeIf(v -> v.signum() <= 0);
        if (!lines.isEmpty()) into.put(id, java.util.Collections.unmodifiableMap(lines));
    }

    /**
     * What an entry counts for against its payment as it reads now, or null when it counts for
     * nothing: its payment is gone, or no longer the kind of payment the entry was made on (a lent
     * payment edited into money in). A whole-payment entry follows a corrected amount; the leftover
     * beside a credit's shares, and a let-go, never count past what the payment still holds. Cash
     * settled and let-go entries without a payment are their own amount.
     */
    static BigDecimal entryAmount(LoanEntry e, Transaction t, BigDecimal sharedFromCredit) {
        if (e.getTxnId() == null) return e.getAmount();
        if (t == null || t.getAmount() == null) return null;
        BigDecimal out = switch (e.getDirection()) {
            case LENT, REPAID -> isBill(t) ? t.getAmount() : null;
            // A credit with shares beside the entry: the entry is the leftover (PeopleService.addEntry).
            case PAID_BACK, BORROWED -> !isCredit(t) ? null
                    : sharedFromCredit.signum() > 0 ? e.getAmount().min(t.getAmount().subtract(sharedFromCredit)) : t.getAmount();
            case LET_GO -> isBill(t) ? e.getAmount().min(t.getAmount()) : null;
            case CASH_SETTLED -> e.getAmount();
        };
        return out == null || out.signum() <= 0 ? null : out;
    }

    /** How far money back may move a balance. TO_ZERO: only bring a positive balance to zero (the
     *  repayment rule). WHILE_OWED: only while one is owed, then in full, so the excess flips it. */
    private enum Cap {
        NONE, TO_ZERO, WHILE_OWED,
        /** The mirrors, for a balance the user owes: only while it is below zero, then up to zero only. */
        UP_TO_ZERO,
        /** Only while the user owes, then in full, so the excess flips it. */
        WHILE_OWING;

        boolean whileUserOwes() { return this == UP_TO_ZERO || this == WHILE_OWING; }
    }

    /** One movement of a person's balance. {@code letGo}: a let-go entry, on lent payment {@code txnId}
     *  (null for the part no lent payment carries). {@code kind}: the direction that made it. */
    /** {@code entryId} / {@code partId}: the loan entry or split part that made it; {@code dueDate} (Part 13):
     *  when that LENT or BORROWED entry, or part, is due. */
    /** {@code otherBillId} (Part 16): the friend-paid bill whose user part this is; null for every other.
     *  {@code savedAt}: when the user saved the entry or split that made it; null when not known. */
    private record Event(String personKey, LocalDate date, BigDecimal amount, Cap cap, boolean letGo, UUID txnId, String kind,
                         UUID entryId, UUID partId, LocalDate dueDate, UUID otherBillId, Instant savedAt) {
        Event(String personKey, LocalDate date, BigDecimal amount, Cap cap, boolean letGo, UUID txnId, String kind) {
            this(personKey, date, amount, cap, letGo, txnId, kind, null, null, null, null, null);
        }
        Event(String personKey, LocalDate date, BigDecimal amount, Cap cap, boolean letGo, UUID txnId, String kind,
              UUID entryId, UUID partId, LocalDate dueDate, Instant savedAt) {
            this(personKey, date, amount, cap, letGo, txnId, kind, entryId, partId, dueDate, null, savedAt);
        }
    }

    private static BigDecimal signed(LoanEntry.Direction direction, BigDecimal a) {
        return switch (direction) {
            case LENT, REPAID -> a;
            case PAID_BACK, CASH_SETTLED, LET_GO, BORROWED -> a.negate();
        };
    }

    /**
     * The day an event takes its turn in the running balance: its own date, except for a close the user saved
     * while a debt it could close was dated ahead ({@link com.finora.service.ReportableDates} allows tomorrow).
     * "Paid in cash", a let-go no lent payment carries, and money marked paid back then wait for the latest such
     * payment; on their own day they would find nothing owed and count for nothing. A debt dated by the day the
     * close was saved is not waited for: money that came before it did not pay it.
     */
    private static LocalDate turn(Event e, List<Event> ofPerson, java.time.ZoneId zone) {
        boolean paidBack = e.cap() == Cap.WHILE_OWED || e.cap() == Cap.WHILE_OWING;
        if (!(closesWithoutPayment(e) || paidBack) || e.savedAt() == null) return e.date();
        LocalDate savedOn = e.savedAt().atZone(zone).toLocalDate();
        LocalDate day = e.date();
        for (Event o : ofPerson) {
            if (o.cap() != Cap.NONE || o.letGo() || o.savedAt() == null || o.savedAt().isAfter(e.savedAt())) continue;
            if (o.amount().signum() != e.amount().signum() && o.date().isAfter(savedOn) && o.date().isAfter(day)) day = o.date();
        }
        return day;
    }

    /** "Paid in cash", or a let-go no lent payment carries. */
    private static boolean closesWithoutPayment(Event e) {
        return e.txnId() == null && (e.cap() == Cap.TO_ZERO || e.cap() == Cap.UP_TO_ZERO);
    }

    /**
     * The most a close may take of {@code total} without closing what later events close too. Before events
     * waited for their turn such a close could do nothing, so the user may have closed the same debt again
     * another way (the real repayment, the part's own payment, a let-go), and the two together would say the
     * user owes them. Walks on from the close at {@code at} as if it took nothing: the least then left open is
     * what no later close needs.
     */
    private static BigDecimal notClosedLater(int at, List<Event> list, BigDecimal total, Map<Event, Event> partPayments) {
        BigDecimal left = total;
        BigDecimal least = total;
        for (Event o : list.subList(at + 1, list.size())) {
            boolean closes = partPayments.containsKey(o) || o.letGo() || o.cap() == Cap.TO_ZERO || o.cap() == Cap.WHILE_OWED;
            if (closes) {
                if (o.cap() != Cap.NONE && left.signum() <= 0) continue;
                left = left.subtract(o.cap() == Cap.TO_ZERO ? o.amount().abs().min(left) : o.amount().abs());
                least = least.min(left);
            } else if (o.cap() == Cap.NONE && o.amount().signum() > 0) {
                left = left.add(o.amount());
            }
        }
        return least.max(BigDecimal.ZERO);
    }

    /** The mirror of {@link #notClosedLater} for the {@code owed} the user owes: what no later repayment needs. */
    private static BigDecimal notRepaidLater(int at, List<Event> list, BigDecimal owed, Map<Event, Event> partPayments) {
        BigDecimal left = owed;
        BigDecimal least = owed;
        for (Event o : list.subList(at + 1, list.size())) {
            if (o.cap().whileUserOwes()) {
                if (left.signum() <= 0) continue;
                left = left.subtract(o.cap() == Cap.UP_TO_ZERO ? o.amount().min(left) : o.amount());
                least = least.min(left);
            } else if (o.cap() == Cap.NONE && o.amount().signum() < 0 && !o.letGo() && !partPayments.containsKey(o)) {
                left = left.add(o.amount().abs());
            }
        }
        return least.max(BigDecimal.ZERO);
    }

    /**
     * The debt a close says it is for, or null when it names none: a part's own payment is that part's, and a
     * let-go on a lent payment is that loan's.
     */
    private static Event namedDebt(Event e, List<Event> ofPerson, Map<Event, Event> partPayments) {
        Event part = partPayments.get(e);
        if (part != null || !e.letGo() || e.txnId() == null) return part;
        return ofPerson.stream().filter(o -> e.txnId().equals(o.txnId()) && o.partId() == null
                && LoanEntry.Direction.LENT.name().equals(o.kind())).findFirst().orElse(null);
    }

    /**
     * How much of each debt the closes that name it take, and how much of each such close goes there. Only what
     * is left of either meets the person's other debts, oldest first. Otherwise something else, such as money
     * the user borrowed, could use up a part its own payment closes, and the person's page would call one debt
     * open and the bill another.
     */
    private static Map<Event, BigDecimal> metByName(List<Event> ofPerson, Map<Event, Event> partPayments) {
        Map<Event, BigDecimal> met = new IdentityHashMap<>();
        for (Event e : ofPerson) {
            Event debt = namedDebt(e, ofPerson, partPayments);
            if (debt == null) continue;
            BigDecimal take = e.amount().abs().min(debt.amount().subtract(met.getOrDefault(debt, BigDecimal.ZERO)));
            if (take.signum() <= 0) continue;
            met.merge(debt, take, BigDecimal::add);
            met.put(e, take);
        }
        return met;
    }

    /**
     * Running balance per person in date order, with the oldest open side's date (first in, first
     * out, but for a close that names its debt: {@link #metByName}). On one day, what is owed comes
     * before what closes it, so a close capped to the balance sees the loan it closes. Money back with
     * nothing owed takes back that much of an earlier let-go of the person's -- the part no lent payment
     * carries first, then the newest lent payment's -- and {@code reclaimed} gets, per lent payment, how
     * much of its let-go came back.
     */
    private static Map<String, Balance> balances(List<Event> events, Map<UUID, BigDecimal> reclaimed,
                                                 Map<String, List<OpenItem>> openItems,
                                                 Map<Event, BigDecimal[]> closedOnPersonPage,
                                                 Map<Event, Event> partPayments, Map<UUID, OtherBillView> otherBills,
                                                 List<FriendSpend> covers, java.time.ZoneId zone) {
        Map<String, List<Event>> byPerson = new LinkedHashMap<>();
        for (Event e : events) byPerson.computeIfAbsent(e.personKey(), k -> new ArrayList<>()).add(e);
        Map<String, Balance> out = new LinkedHashMap<>();
        byPerson.forEach((person, list) -> {
            // Same day: what opens a balance (lent, borrowed) before what closes one, so a loan and its
            // repayment on one day meet; then money out before money in, as before. Cash from the user comes last:
            // it settles what they owe once the day's money back and let-go are in.
            Map<Event, LocalDate> turns = new IdentityHashMap<>();
            for (Event e : list) turns.put(e, turn(e, list, zone));
            // A part's own payment can be dated before its bill: it waits for it, or it would pay another debt
            // and leave less for the cash that closed that one.
            partPayments.forEach((payment, part) -> turns.computeIfPresent(payment,
                    (p, day) -> part.date().isAfter(day) ? part.date() : day));
            // Whether anything had to wait: the extra care below is for such a history only.
            boolean waited = list.stream().anyMatch(e -> turns.get(e).isAfter(e.date()));
            list.sort(Comparator.comparing((Event e) -> turns.get(e))
                    .thenComparing(e -> e.cap() == Cap.NONE && !e.letGo() ? 0
                            : e.cap() == Cap.UP_TO_ZERO ? 3
                            : waited && closesWithoutPayment(e) || turns.get(e).isAfter(e.date()) ? 1 : 2)
                    .thenComparing(e -> -e.amount().signum()));
            Map<Event, BigDecimal> met = metByName(list, partPayments);
            // Open amounts on each side: what they owe the user (+) and what the user owes them (-).
            // {LocalDate date, BigDecimal amount, Event made it, BigDecimal its amount as counted}, one sign at a time
            Deque<Object[]> open = new ArrayDeque<>();
            // Let-go seen so far that money back could still take back: {Event, BigDecimal left}.
            List<Object[]> letGoLeft = new ArrayList<>();
            BigDecimal total = BigDecimal.ZERO;
            for (int at = 0; at < list.size(); at++) {
                Event e = list.get(at);
                BigDecimal amount = e.amount();
                if (e.cap().whileUserOwes()) {
                    if (total.signum() >= 0) continue;
                    if (e.cap() == Cap.UP_TO_ZERO) amount = amount.min(total.negate());
                    // What waited, or cash beside something that did, leaves open what the user repaid later.
                    if (e.cap() == Cap.UP_TO_ZERO ? waited : turns.get(e).isAfter(e.date())) {
                        BigDecimal room = notRepaidLater(at, list, total.negate(), partPayments);
                        if (room.compareTo(total.negate()) < 0) amount = amount.min(room);
                    }
                } else if (e.cap() != Cap.NONE && total.signum() <= 0) {
                    if (e.cap() == Cap.WHILE_OWED) reclaim(amount.abs(), letGoLeft, reclaimed);
                    continue;
                }
                if (e.cap() == Cap.TO_ZERO) {
                    BigDecimal room = total;
                    if (waited && closesWithoutPayment(e)) room = notClosedLater(at, list, total, partPayments);
                    amount = amount.abs().min(room.max(BigDecimal.ZERO)).negate();
                }
                // Money marked paid back that waited leaves open what was then closed another way, as cash does.
                if (e.cap() == Cap.WHILE_OWED && turns.get(e).isAfter(e.date())) {
                    BigDecimal room = notClosedLater(at, list, total, partPayments);
                    if (room.compareTo(total) < 0) amount = amount.abs().min(room).negate();
                    else {
                        // Nor does it count again what the parts' own payments closed that day; more than that is
                        // money over what was owed, and still counts.
                        BigDecimal onParts = BigDecimal.ZERO;
                        for (Event o : list.subList(0, at))
                            if (partPayments.containsKey(o) && turns.get(o).equals(turns.get(e))) onParts = onParts.add(o.amount().abs());
                        if (onParts.signum() > 0) amount = amount.abs().min(total.max(amount.abs().subtract(onParts))).negate();
                    }
                }
                // More back than is owed: the excess takes back a let-go before it flips the balance.
                if (e.cap() == Cap.WHILE_OWED && amount.abs().compareTo(total) > 0) {
                    BigDecimal back = reclaim(amount.abs().subtract(total), letGoLeft, reclaimed);
                    amount = amount.add(back);
                }
                if (e.letGo()) letGoLeft.add(new Object[]{e, amount.abs()});
                total = total.add(amount);
                // A debt and the closes that name it meet each other first, whatever else came between them.
                BigDecimal rest = amount.signum() < 0 ? amount.add(met.getOrDefault(e, BigDecimal.ZERO))
                        : amount.subtract(met.getOrDefault(e, BigDecimal.ZERO));
                while (rest.signum() != 0 && !open.isEmpty()
                        && ((BigDecimal) open.peekFirst()[1]).signum() != rest.signum()) {
                    Object[] head = open.peekFirst();
                    BigDecimal headAmt = (BigDecimal) head[1];
                    // Person-page cash (from them), a let-go, or money answered paid back closing a watched
                    // part: {cash, let go, paid back, cancelled out}. A part's own payment is not one: the part counts it.
                    BigDecimal[] watched = closedOnPersonPage.get((Event) head[2]);
                    if (watched != null && rest.signum() < 0) {
                        BigDecimal take = headAmt.abs().min(rest.abs());
                        if (e.letGo()) watched[1] = watched[1].add(take);
                        else if (LoanEntry.Direction.CASH_SETTLED.name().equals(e.kind())) watched[0] = watched[0].add(take);
                        else if (LoanEntry.Direction.PAID_BACK.name().equals(e.kind()) && !partPayments.containsKey(e))
                            watched[2] = watched[2].add(take);
                        else if (LoanEntry.Direction.BORROWED.name().equals(e.kind())) watched[3] = watched[3].add(take);
                    }
                    // A part opens while the user owes them: money or cash left over from before paid that much of
                    // it, a let-go left over lets that much go, and what the user borrowed, or a bill they paid
                    // for the user, cancels it out.
                    BigDecimal[] opening = closedOnPersonPage.get(e);
                    if (opening != null) {
                        String owedFor = ((Event) head[2]).kind();
                        BigDecimal take = headAmt.abs().min(rest.abs());
                        if (LoanEntry.Direction.PAID_BACK.name().equals(owedFor)) opening[2] = opening[2].add(take);
                        else if (LoanEntry.Direction.BORROWED.name().equals(owedFor)) opening[3] = opening[3].add(take);
                        else if (LoanEntry.Direction.CASH_SETTLED.name().equals(owedFor)) opening[0] = opening[0].add(take);
                        else if (LoanEntry.Direction.LET_GO.name().equals(owedFor)) opening[1] = opening[1].add(take);
                    }
                    cover((Event) head[2], e, headAmt.abs().min(rest.abs()), otherBills, covers);
                    BigDecimal sum = headAmt.add(rest);
                    if (sum.signum() == headAmt.signum()) { head[1] = sum; rest = BigDecimal.ZERO; }
                    else { open.pollFirst(); rest = sum; }
                }
                if (rest.signum() != 0) open.addLast(new Object[]{e.date(), rest, e, amount});
            }
            if (total.signum() != 0) {
                LocalDate since = open.isEmpty() ? null : (LocalDate) open.peekFirst()[0];
                out.put(person, new Balance(person, total, since));
                openItems.put(person, open.stream().map(o -> new OpenItem((LocalDate) o[0], ((BigDecimal) o[1]).abs(),
                        ((BigDecimal) o[3]).abs(), ((Event) o[2]).txnId(), ((Event) o[2]).kind(), ((Event) o[2]).dueDate(),
                        ((Event) o[2]).entryId(), ((Event) o[2]).partId(), ((Event) o[2]).otherBillId())).toList());
            }
        });
        return Map.copyOf(out);
    }

    /** Takes up to {@code amount} back from the let-go seen so far (see {@link #balances}); returns how
     *  much it took. */
    private static BigDecimal reclaim(BigDecimal amount, List<Object[]> letGoLeft, Map<UUID, BigDecimal> reclaimed) {
        List<Object[]> order = new ArrayList<>(letGoLeft);
        order.sort(Comparator.comparing((Object[] p) -> ((Event) p[0]).txnId() != null)
                .thenComparing((Object[] p) -> ((Event) p[0]).date(), Comparator.reverseOrder()));
        BigDecimal want = amount;
        for (Object[] pot : order) {
            if (want.signum() <= 0) break;
            BigDecimal take = want.min((BigDecimal) pot[1]);
            if (take.signum() <= 0) continue;
            pot[1] = ((BigDecimal) pot[1]).subtract(take);
            want = want.subtract(take);
            UUID txnId = ((Event) pot[0]).txnId();
            if (txnId != null) reclaimed.merge(txnId, take, BigDecimal::add);
        }
        return amount.subtract(want);
    }

    /**
     * Part 16 (D3, D5): {@code take} of an open movement {@code head} met {@code e} going the other way. When
     * exactly one of them is a friend-paid bill's user part, that much of it is covered, on {@code e}'s date --
     * the later of the two -- by what the other one is: a repayment, cash from the user, or else money the
     * payer owed the user.
     */
    private static void cover(Event head, Event e, BigDecimal take,
                              Map<UUID, OtherBillView> otherBills, List<FriendSpend> covers) {
        if (take.signum() <= 0 || (head.otherBillId() == null) == (e.otherBillId() == null)) return;
        Event friend = head.otherBillId() != null ? head : e;
        Event other = friend == head ? e : head;
        CoverKind via;
        UUID source;
        if (LoanEntry.Direction.REPAID.name().equals(other.kind())) {
            via = CoverKind.REPAID;
            source = other.txnId() != null ? other.txnId() : other.entryId();
        } else if (LoanEntry.Direction.CASH_SETTLED.name().equals(other.kind())) {
            via = CoverKind.CASH;
            source = other.entryId();
        } else {
            via = CoverKind.COVERED;
            source = other.partId() != null ? other.partId() : other.txnId() != null ? other.txnId() : other.entryId();
        }
        OtherBillView bill = otherBills.get(friend.otherBillId());
        // Cash that waited for its turn is dated before the bill it covers.
        LocalDate day = e.date().isBefore(head.date()) ? head.date() : e.date();
        covers.add(new FriendSpend(friend.otherBillId(), bill == null ? null : bill.categoryId(), day, take, via, source));
    }

    /** Bills a rule may fill for this credit: same identity, within the window, the ones before the
     *  credit first (nearest first), then the ones after (nearest first). */
    private static List<Transaction> ruleCandidates(SplitRule rule, Transaction credit, List<Transaction> byDate,
                                                    com.finora.util.PayeeJoins joins) {
        LocalDate day = credit.getTxnDate();
        List<Transaction> before = new ArrayList<>();
        List<Transaction> after = new ArrayList<>();
        for (Transaction b : byDate) {
            if (!billOfRule(rule, b, joins)) continue;
            long gap = b.getTxnDate().toEpochDay() - day.toEpochDay();
            if (gap < -RULE_WINDOW_DAYS || gap > RULE_WINDOW_DAYS) continue;
            (gap <= 0 ? before : after).add(b);
        }
        before.sort(Comparator.comparing(Transaction::getTxnDate).reversed());
        after.sort(Comparator.comparing(Transaction::getTxnDate));
        List<Transaction> out = new ArrayList<>(before);
        out.addAll(after);
        return out;
    }

    /** A bill the rule shares: its category, paid to its payee (or merchant). */
    static boolean billOfRule(SplitRule rule, Transaction b, com.finora.util.PayeeJoins joins) {
        if (!isBill(b) || !rule.getBillCategoryId().equals(b.getCategoryId())) return false;
        return rule.getBillPayeeKey() != null
                ? joins.same(rule.getBillPayeeKey(), b.getCounterpartyKey())
                : b.getMerchant() != null && b.getMerchant().equalsIgnoreCase(rule.getBillMerchant());
    }

    private static void record(Transaction credit, Transaction bill, BigDecimal amount, boolean fromRule,
                               Map<UUID, BigDecimal> creditLeft, Map<UUID, BigDecimal> billLeft,
                               Map<UUID, List<Share>> sharesByBill) {
        if (amount.signum() <= 0) return;
        creditLeft.put(credit.getId(), left(creditLeft, credit).subtract(amount));
        billLeft.put(bill.getId(), left(billLeft, bill).subtract(amount));
        sharesByBill.computeIfAbsent(bill.getId(), k -> new ArrayList<>()).add(new Share(credit.getId(), bill.getId(), amount, fromRule));
    }

    private static BigDecimal left(Map<UUID, BigDecimal> leftById, Transaction t) {
        return leftById.getOrDefault(t.getId(), t.getAmount() == null ? BigDecimal.ZERO : t.getAmount());
    }

    private static BigDecimal min(BigDecimal a, BigDecimal b, BigDecimal c) {
        return a.min(b).min(c).max(BigDecimal.ZERO);
    }

    private static boolean isLive(Transaction t) {
        return t.getIsDuplicateOf() == null
                && t.getReconciliationStatus() != Transaction.ReconciliationStatus.SUPERSEDED;
    }

    /** Money in or out that is just that: not matched as a transfer, a refund, a reversal or an
     *  investment transfer. Only such a row can be a share, a bill, a loan or a repayment -- a paired
     *  row is not spending, so a share against it would take the credit out of every figure while
     *  lowering nothing. */
    static boolean isPlain(Transaction t) {
        return t != null && t.getReconciliationStatus() == Transaction.ReconciliationStatus.OK;
    }

    static boolean isCredit(Transaction t) { return isPlain(t) && t.getTxnType() == Transaction.Type.INCOME; }
    static boolean isBill(Transaction t) { return isPlain(t) && t.getTxnType() == Transaction.Type.EXPENSE; }
}
