package com.finora.people;

import com.finora.entity.LoanEntry;
import com.finora.entity.SplitRule;
import com.finora.entity.Transaction;
import com.finora.service.FlowClassifier;
import com.finora.util.CounterpartyIdentity;
import com.finora.util.CounterpartyType;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * The Insights rows that ask about money with people (spec §6 A-G), and the shares expected in. Pure
 * and deterministic: the person, the user's category, dates, amounts and words in the UPI note. No
 * AI; nothing here changes a figure -- every row waits for the user's answer.
 */
public final class PeopleSuggestions {

    /** At most this many rows at once, so a long history is asked about a little at a time. */
    static final int MAX_ITEMS = 5;
    static final int BILL_WINDOW_DAYS = 14;
    static final int LENT_AFTER_DAYS = 30;
    static final int SETTLE_AFTER_DAYS = 60;
    static final int LOOK_BACK_DAYS = 180;
    static final int MAX_BILL_OPTIONS = 5;
    /** Questions only about money this recent, and at most MAX_LENT_CHECKS "lent?" rows at once: a user
     *  who pays people often would otherwise get one question per payment, all of their history. */
    static final int ASK_WITHIN_DAYS = 90;
    static final int MAX_LENT_CHECKS = 2;

    /** Categories that say nothing about what a credit was for. */
    private static final Set<String> NOT_SPENDING = Set.of(
            "friend repayment", "personal transfer", "other", "transfer", "salary", "uncategorized");
    private static final Pattern SHARE_WORDS = Pattern.compile("(?i)\\b(rent|share|split|trip|dinner|lunch|bill)\\b");
    private static final List<String> ORDER = List.of(
            "PART_CHECK", "SHARE_CHECK", "LEFTOVER_CHECK", "PAYBACK_CHECK", "REPAY_CHECK", "EVERY_MONTH", "ALWAYS_PERSON", "LENT_CHECK",
            "SETTLE", "SETTLE_OWED");

    /** {@code relatedTxnId}: the earlier payment a PAYBACK_CHECK would mark as lent, or the bill an
     *  EVERY_MONTH rule is made from. {@code owed}: what the person owes, when they owe; on REPAY_CHECK
     *  and SETTLE_OWED, what the user owes them (positive).
     *  {@code trackable}: Fynora can tell who {@code personKey} is, so a loan answer ("they owed you",
     *  "borrowed") can be saved; a share question can be asked of anyone, so it is false there when the
     *  sender's id is unclear. */
    public record Suggestion(String kind, String ackKey, UUID txnId, UUID relatedTxnId, String personKey, String label,
                             BigDecimal amount, LocalDate date, String category, List<BillOption> bills, BigDecimal owed,
                             boolean trackable, PartOffer part, LocalDate dueDate) {
        public Suggestion(String kind, String ackKey, UUID txnId, UUID relatedTxnId, String personKey, String label,
                          BigDecimal amount, LocalDate date, String category, List<BillOption> bills, BigDecimal owed) {
            this(kind, ackKey, txnId, relatedTxnId, personKey, label, amount, date, category, bills, owed,
                    CounterpartyIdentity.identifiesOnePayee(personKey), null, null);
        }
        public Suggestion(String kind, String ackKey, UUID txnId, UUID relatedTxnId, String personKey, String label,
                          BigDecimal amount, LocalDate date, String category, List<BillOption> bills, BigDecimal owed,
                          boolean trackable, PartOffer part) {
            this(kind, ackKey, txnId, relatedTxnId, personKey, label, amount, date, category, bills, owed, trackable, part, null);
        }

        /** The same question with no join offered (payee joins switched off). */
        public Suggestion withoutJoin() {
            if (part == null || !part.canJoin()) return this;
            return new Suggestion(kind, ackKey, txnId, relatedTxnId, personKey, label, amount, date, category, bills, owed,
                    trackable, new PartOffer(part.partId(), part.personKey(), part.label(), part.billDate(), part.samePerson(), false),
                    dueDate);
        }
    }

    /** On a PART_CHECK (Part 7b): the split part the money may pay. {@code personKey} / {@code label}: whose
     *  part; {@code samePerson}: the money is from them. {@code canJoin}: it is not, the part is a person typed
     *  in by name and the money's sender is a clear UPI id -- after Yes the app offers once to join the two
     *  (payee joins, {@code mainKey} = {@code personKey}). */
    public record PartOffer(UUID partId, String personKey, String label, LocalDate billDate, boolean samePerson,
                            boolean canJoin) {}

    public record BillOption(UUID billId, String category, String payeeLabel, LocalDate date, BigDecimal amount,
                             BigDecimal remaining) {}

    public record ExpectedShare(String personKey, String label, BigDecimal usualAmount, int usualDay, boolean late, UUID ruleId) {}

    /** Coming up (Part 7c): a person's part of a bill a repeated split made, not paid yet. {@code late}: more than
     *  {@link #PART_LATE_DAYS} days after the bill. {@code billLabel}: the bill's category, else its payee. */
    public record ExpectedPart(UUID partId, UUID billId, String personKey, String label, String billLabel, BigDecimal left,
                               LocalDate billDate, boolean late) {}

    /** An office reimbursement still waiting (Part 12), for Coming up: who pays, which bill, what is left. */
    public record WaitingReimbursement(UUID partId, UUID billId, String employerLabel, String billLabel, BigDecimal left,
                                       LocalDate billDate) {}

    /** {@code expectedParts} (Part 7c) and {@code waitingReimbursements} (Part 12): an older app leaves them unread. */
    public record PeopleSuggestionsResult(List<Suggestion> items, List<ExpectedShare> expected, List<ExpectedPart> expectedParts,
                                          List<WaitingReimbursement> waitingReimbursements) {
        public PeopleSuggestionsResult(List<Suggestion> items, List<ExpectedShare> expected) {
            this(items, expected, List.of(), List.of());
        }
        public PeopleSuggestionsResult(List<Suggestion> items, List<ExpectedShare> expected, List<ExpectedPart> expectedParts) {
            this(items, expected, expectedParts, List.of());
        }
    }

    /** When an unpaid part of a repeated split reads late: two weeks after the bill, like the bill window. */
    public static final int PART_LATE_DAYS = 14;

    /** {@code acknowledged}: "KIND|ackKey" for every row the user marked "Got it". {@code also}: the
     *  kinds from {@link #ASKED_FOR} the app said it can show; an older app sends none, and gets none,
     *  because it has no screen for them. */
    public record Input(PeopleLedger ledger, Collection<Transaction> rows, Map<UUID, String> categoryNames,
                        Set<String> acknowledged, Set<String> familyKeys, Collection<SplitRule> rules,
                        Collection<LoanEntry> entries, Set<String> repaymentKeys, LocalDate today,
                        Set<String> kindSenderKeys, Set<String> also, Map<String, String> names, PersonKeys keys) {
        public Input(PeopleLedger ledger, Collection<Transaction> rows, Map<UUID, String> categoryNames,
                     Set<String> acknowledged, Set<String> familyKeys, Collection<SplitRule> rules,
                     Collection<LoanEntry> entries, Set<String> repaymentKeys, LocalDate today,
                     Set<String> kindSenderKeys, Set<String> also, Map<String, String> names) {
            this(ledger, rows, categoryNames, acknowledged, familyKeys, rules, entries, repaymentKeys, today,
                    kindSenderKeys, also, names, PersonKeys.of(ledger.joins(), Map.of()));
        }

        public Input(PeopleLedger ledger, Collection<Transaction> rows, Map<UUID, String> categoryNames,
                     Set<String> acknowledged, Set<String> familyKeys, Collection<SplitRule> rules,
                     Collection<LoanEntry> entries, Set<String> repaymentKeys, LocalDate today,
                     Set<String> kindSenderKeys) {
            this(ledger, rows, categoryNames, acknowledged, familyKeys, rules, entries, repaymentKeys, today,
                    kindSenderKeys, Set.of(), Map.of());
        }

        public Input(PeopleLedger ledger, Collection<Transaction> rows, Map<UUID, String> categoryNames,
                     Set<String> acknowledged, Set<String> familyKeys, Collection<SplitRule> rules,
                     Collection<LoanEntry> entries, Set<String> repaymentKeys, LocalDate today,
                     Set<String> kindSenderKeys, Set<String> also) {
            this(ledger, rows, categoryNames, acknowledged, familyKeys, rules, entries, repaymentKeys, today,
                    kindSenderKeys, also, Map.of());
        }
    }

    /** Kinds sent only to an app that asks for them (Part 3): in both apps the question row has no
     *  screen for a kind it does not know, and an unknown one breaks the whole Insights page. */
    public static final Set<String> ASKED_FOR = Set.of("REPAY_CHECK", "SETTLE_OWED", "PART_CHECK", "REPEAT_CHECK");

    /** How far either side of a split bill money from the person may come and still be offered as paying their
     *  part (spec Part 7: like the bill window). */
    static final int PART_WINDOW_DAYS = BILL_WINDOW_DAYS;

    private PeopleSuggestions() {}

    public static PeopleSuggestionsResult build(Input in) {
        List<Transaction> live = liveRows(in);
        Set<UUID> entryTxns = new HashSet<>();
        for (LoanEntry e : in.entries()) if (e.getTxnId() != null) entryTxns.add(e.getTxnId());
        Set<UUID> sharedCredits = new HashSet<>();
        for (PeopleLedger.Share s : in.ledger().allShares()) sharedCredits.add(s.creditId());
        // A credit that pays a split part (Part 7) is spoken for the same way: only its leftover is asked about.
        for (Transaction t : in.rows()) if (t.getId() != null && in.ledger().splitPaidFromCredit(t.getId()).signum() > 0) sharedCredits.add(t.getId());
        com.finora.util.PayeeJoins joins = in.ledger().joins();
        Map<String, Integer> monthsPaid = monthsPaidByKey(live, joins);

        List<Suggestion> items = new ArrayList<>();

        for (Transaction c : live) {
            if (!PeopleLedger.isCredit(c) || !isPerson(c) || in.familyKeys().contains(c.getCounterpartyKey())) continue;
            if (ChronoUnit.DAYS.between(c.getTxnDate(), in.today()) > ASK_WITHIN_DAYS) continue;
            // The user already said what this money is: a kind on the payment, or on its sender.
            if (c.getInflowKindId() != null || in.kindSenderKeys().contains(c.getCounterpartyKey())) continue;
            // Money that paid only office reimbursements (Part 12) is the employer's: the employer is no one who
            // owes the user or lent to them, so its rest is never a "they owed you, or borrowed?" question.
            if (in.ledger().incomeTakenByCredit().containsKey(c.getId())) continue;
            // D. the part of a credit left over after the bills it is linked to: they owed you, or borrowed?
            if (sharedCredits.contains(c.getId()) && !entryTxns.contains(c.getId())
                    && CounterpartyIdentity.identifiesOnePayee(c.getCounterpartyKey())) {
                BigDecimal leftover = c.getAmount().subtract(in.ledger().usedFromCredit(c.getId()));
                if (leftover.signum() > 0) {
                    items.add(new Suggestion("LEFTOVER_CHECK", c.getId().toString(), c.getId(), null, c.getCounterpartyKey(),
                            label(in, c), leftover, c.getTxnDate(), name(in, c.getCategoryId()), List.of(), null));
                }
                continue;
            }
            if (sharedCredits.contains(c.getId()) || entryTxns.contains(c.getId()) || in.ledger().creditDecision(c) != null) continue;
            // 0. paying their part of a split bill? Asked in place of the questions below; "Got it" falls back to them.
            if (in.also().contains("PART_CHECK")) {
                Suggestion part = partCheck(in, c);
                if (part != null && !acknowledged(in, part, joins)) {
                    items.add(part);
                    continue;
                }
            }
            // A. a share of a bill?
            String category = name(in, c.getCategoryId());
            boolean spendingCategory = category != null && !NOT_SPENDING.contains(category.toLowerCase(Locale.ROOT))
                    && FlowClassifier.categoryIsTheUsersChoice(c);
            boolean repaymentWithNothingBefore = "friend repayment".equalsIgnoreCase(category)
                    && !anyEarlierPaymentTo(live, c, joins);
            boolean noteWord = c.getDescription() != null && SHARE_WORDS.matcher(c.getDescription()).find();
            if (spendingCategory || repaymentWithNothingBefore || noteWord) {
                items.add(new Suggestion("SHARE_CHECK", c.getId().toString(), c.getId(), null, c.getCounterpartyKey(),
                        label(in, c), c.getAmount(), c.getTxnDate(), category, billOptions(in, live, c), null));
                continue;
            }
            // C. paying back what you lent?
            String key = c.getCounterpartyKey();
            if (!CounterpartyIdentity.identifiesOnePayee(key) || in.repaymentKeys().contains(key)) continue;
            PeopleLedger.Balance balance = in.ledger().balances().get(joins.mainOf(key));
            if (balance != null && balance.owedToUser().signum() > 0) {
                items.add(new Suggestion("PAYBACK_CHECK", c.getId().toString(), c.getId(), null, key, label(in, c),
                        c.getAmount(), c.getTxnDate(), category, List.of(), balance.owedToUser()));
                continue;
            }
            Transaction earlier = earlierPaymentTo(live.stream().filter(d -> !gotCashFor(in, d)).toList(), c, LOOK_BACK_DAYS, entryTxns, in.ledger(), monthsPaid);
            if (earlier != null) {
                items.add(new Suggestion("PAYBACK_CHECK", c.getId().toString(), c.getId(), earlier.getId(), key, label(in, c),
                        c.getAmount(), c.getTxnDate(), category, List.of(), null));
            }
        }

        // B. lent, or paid for something?
        for (Transaction d : live) {
            if (!PeopleLedger.isBill(d) || !isPerson(d)) continue;
            String key = d.getCounterpartyKey();
            if (!CounterpartyIdentity.identifiesOnePayee(key) || in.familyKeys().contains(key)) continue;
            if (entryTxns.contains(d.getId()) || in.ledger().droppedIds().contains(d.getId())
                    || !in.ledger().sharesOf(d.getId()).isEmpty()) continue;
            if (monthsPaid.getOrDefault(joins.mainOf(key), 0) >= 3) continue;
            String category = name(in, d.getCategoryId());
            if (category != null && !NOT_SPENDING.contains(category.toLowerCase(Locale.ROOT))
                    && FlowClassifier.categoryIsTheUsersChoice(d)) continue;
            long age = ChronoUnit.DAYS.between(d.getTxnDate(), in.today());
            // B'. paying back what the user borrowed? Asked in place of "lent?" to someone the user owes,
            // and at once: there is nothing to wait for.
            PeopleLedger.Balance balance = in.ledger().balances().get(joins.mainOf(key));
            if (in.also().contains("REPAY_CHECK") && balance != null && balance.owedToUser().signum() < 0) {
                if (age > ASK_WITHIN_DAYS) continue;
                items.add(new Suggestion("REPAY_CHECK", d.getId().toString(), d.getId(), null, key, label(in, d),
                        d.getAmount(), d.getTxnDate(), category, List.of(), balance.owedToUser().negate()));
                continue;
            }
            if (age < LENT_AFTER_DAYS || age > ASK_WITHIN_DAYS) continue;
            boolean cameBack = live.stream().anyMatch(c -> PeopleLedger.isCredit(c) && joins.same(key, c.getCounterpartyKey())
                    && c.getTxnDate().isAfter(d.getTxnDate())
                    && !c.getTxnDate().isAfter(d.getTxnDate().plusDays(LENT_AFTER_DAYS)));
            if (cameBack) continue;
            items.add(new Suggestion("LENT_CHECK", d.getId().toString(), d.getId(), null, key, label(in, d),
                    d.getAmount(), d.getTxnDate(), category, List.of(), null));
        }

        items.addAll(settle(in, live));

        // F. every month?
        Map<String, Suggestion> everyMonth = new LinkedHashMap<>();
        Map<UUID, Transaction> byId = new HashMap<>();
        live.forEach(t -> byId.put(t.getId(), t));
        for (PeopleLedger.Share s : in.ledger().allShares()) {
            if (s.fromRule()) continue;
            Transaction c = byId.get(s.creditId());
            Transaction bill = byId.get(s.billId());
            if (c == null || bill == null || bill.getCategoryId() == null) continue;
            String sender = c.getCounterpartyKey();
            if (!CounterpartyIdentity.identifiesOnePayee(sender)) continue;
            // A rule finds next month's bill by its payee or, failing that, its merchant; with neither,
            // PeopleService.addSplitRule refuses, so the question would be a dead end.
            boolean billFindable = CounterpartyIdentity.identifiesOnePayee(bill.getCounterpartyKey())
                    || (bill.getMerchant() != null && !bill.getMerchant().isBlank());
            if (!billFindable) continue;
            boolean ruled = in.rules().stream().anyMatch(r -> r.isActive() && joins.same(r.getSenderKey(), sender)
                    && r.getBillCategoryId().equals(bill.getCategoryId()));
            if (ruled || !sameShapeInAnotherMonth(live, c, bill, joins)) continue;
            String ack = sender + "|" + bill.getCategoryId();
            Suggestion existing = everyMonth.get(ack);
            if (existing == null || c.getTxnDate().isAfter(existing.date())) {
                everyMonth.put(ack, new Suggestion("EVERY_MONTH", ack, c.getId(), bill.getId(), sender, label(in, c),
                        s.amount(), c.getTxnDate(), name(in, bill.getCategoryId()), List.of(), null));
            }
        }
        items.addAll(everyMonth.values());

        // G. always for this person?
        Map<String, Suggestion> always = new LinkedHashMap<>();
        for (LoanEntry e : in.entries()) {
            if (e.getDirection() != LoanEntry.Direction.PAID_BACK || e.getTxnId() == null) continue;
            String key = joins.mainOf(e.getPersonKey());
            if (!CounterpartyIdentity.identifiesOnePayee(e.getPersonKey()) || in.repaymentKeys().contains(key)) continue;
            Transaction c = byId.get(e.getTxnId());
            if (c == null) continue;
            Suggestion existing = always.get(key);
            if (existing == null || c.getTxnDate().isAfter(existing.date())) {
                always.put(key, new Suggestion("ALWAYS_PERSON", key, c.getId(), null, key, label(in, c),
                        c.getAmount(), c.getTxnDate(), null, List.of(), null));
            }
        }
        items.addAll(always.values());

        int[] lentShown = {0};
        List<Suggestion> shown = items.stream()
                .filter(s -> !acknowledged(in, s, joins))
                .sorted(Comparator.comparing((Suggestion s) -> ORDER.indexOf(s.kind()))
                        .thenComparing(Suggestion::date, Comparator.nullsLast(Comparator.reverseOrder())))
                // A payment-out question either way: "lent?" and "paying back?" share the cap.
                .filter(s -> !(s.kind().equals("LENT_CHECK") || s.kind().equals("REPAY_CHECK")) || lentShown[0]++ < MAX_LENT_CHECKS)
                .limit(MAX_ITEMS)
                .toList();
        return new PeopleSuggestionsResult(shown, expected(in, byId));
    }

    /** For each split rule: the sender's latest share and the day it usually comes; late once that day
     *  has passed this month with nothing from them. */
    /** The open split part {@code credit} most likely pays: its own person's (any amount), else -- only at the
     *  exact amount left -- a part of someone typed in by name; within {@link #PART_WINDOW_DAYS} of the bill,
     *  the nearest bill first. Null when none fits. */
    private static Suggestion partCheck(Input in, Transaction credit) {
        com.finora.util.PayeeJoins joins = in.ledger().joins();
        boolean clear = in.keys().hasPerson(credit);
        String sender = clear ? in.keys().personOf(credit) : null;
        BigDecimal left = credit.getAmount().subtract(in.ledger().usedFromCredit(credit.getId()));
        if (left.signum() <= 0) return null;
        PeopleLedger.OpenPart best = null;
        boolean bestSame = false;
        long bestGap = Long.MAX_VALUE;
        for (PeopleLedger.OpenPart p : in.ledger().openParts()) {
            long gap = Math.abs(ChronoUnit.DAYS.between(p.billDate(), credit.getTxnDate()));
            if (gap > PART_WINDOW_DAYS) continue;
            boolean same = sender != null && sender.equals(p.personKey());
            boolean typedExact = !same && PersonKeys.isTyped(p.personKey()) && left.compareTo(p.left()) == 0;
            if (!same && !typedExact) continue;
            if (best == null || (same && !bestSame) || (same == bestSame && gap < bestGap)) {
                best = p;
                bestSame = same;
                bestGap = gap;
            }
        }
        if (best == null) return null;
        PeopleLedger.OpenPart chosen = best;
        // Only a sender joined to nobody yet: joining one already in a group takes the whole group along, which
        // the join screen shows and this row does not.
        boolean canJoin = !bestSame && clear && CounterpartyIdentity.identifiesOnePayee(credit.getCounterpartyKey())
                && !PersonKeys.isTyped(sender) && joins.keysOf(credit.getCounterpartyKey()).size() == 1;
        String partLabel = labelOfKey(in, List.copyOf(in.rows()), best.personKey());
        Transaction bill = in.rows().stream().filter(t -> chosen.billId().equals(t.getId())).findFirst().orElse(null);
        String senderKey = sender != null ? sender : credit.getCounterpartyKey();
        return new Suggestion("PART_CHECK", credit.getId() + "|" + best.partId(), credit.getId(), best.billId(), senderKey,
                label(in, credit), left, credit.getTxnDate(), bill == null ? null : name(in, bill.getCategoryId()), List.of(),
                best.left(), clear, new PartOffer(best.partId(), best.personKey(), partLabel, best.billDate(), bestSame, canJoin));
    }

    private static List<ExpectedShare> expected(Input in, Map<UUID, Transaction> byId) {
        List<ExpectedShare> out = new ArrayList<>();
        YearMonth thisMonth = YearMonth.from(in.today());
        for (SplitRule r : in.rules()) {
            if (!r.isActive() || !CounterpartyIdentity.identifiesOnePayee(r.getSenderKey())) continue;
            Transaction latest = null;
            BigDecimal amount = BigDecimal.ZERO;
            for (PeopleLedger.Share s : in.ledger().allShares()) {
                Transaction c = byId.get(s.creditId());
                if (c == null || !in.ledger().joins().same(r.getSenderKey(), c.getCounterpartyKey())) continue;
                if (latest == null || c.getTxnDate().isAfter(latest.getTxnDate())) { latest = c; amount = s.amount(); }
                else if (c.getId().equals(latest.getId())) amount = amount.add(s.amount());
            }
            if (latest == null) continue;
            boolean cameThisMonth = YearMonth.from(latest.getTxnDate()).equals(thisMonth);
            if (cameThisMonth) continue;
            int day = latest.getTxnDate().getDayOfMonth();
            boolean late = in.today().getDayOfMonth() > day;
            out.add(new ExpectedShare(r.getSenderKey(), label(in, latest), amount, day, late, r.getId()));
        }
        return out;
    }

    /** Bills this credit could be a share of: same category first, then the rest; within each, the
     *  ones before the credit (nearest first), then after. */
    private static List<BillOption> billOptions(Input in, List<Transaction> live, Transaction credit) {
        LocalDate day = credit.getTxnDate();
        // A bill with a loan answer on it is refused as a share's bill (PEOPLE_ALREADY_LENT), even after
        // a let-go made it spending again.
        Set<UUID> answered = new HashSet<>();
        for (LoanEntry e : in.entries()) if (e.getTxnId() != null) answered.add(e.getTxnId());
        List<Transaction> candidates = live.stream()
                .filter(PeopleLedger::isBill)
                .filter(b -> !Objects.equals(b.getCounterpartyKey(), credit.getCounterpartyKey())
                        && !in.ledger().joins().same(b.getCounterpartyKey(), credit.getCounterpartyKey()))
                .filter(b -> !in.ledger().droppedIds().contains(b.getId()) && !answered.contains(b.getId()))
                .filter(b -> Math.abs(ChronoUnit.DAYS.between(day, b.getTxnDate())) <= BILL_WINDOW_DAYS)
                .filter(b -> remaining(in, b).signum() > 0)
                .sorted(Comparator
                        .comparing((Transaction b) -> Objects.equals(b.getCategoryId(), credit.getCategoryId()) ? 0 : 1)
                        .thenComparing(b -> b.getTxnDate().isAfter(day) ? 1 : 0)
                        .thenComparing(b -> Math.abs(ChronoUnit.DAYS.between(day, b.getTxnDate()))))
                .limit(MAX_BILL_OPTIONS)
                .toList();
        return candidates.stream().map(b -> new BillOption(b.getId(), name(in, b.getCategoryId()), label(in, b),
                b.getTxnDate(), b.getAmount(), remaining(in, b))).toList();
    }

    private static BigDecimal remaining(Input in, Transaction bill) {
        return bill.getAmount().subtract(in.ledger().sharedByBillId().getOrDefault(bill.getId(), BigDecimal.ZERO));
    }

    /** "I got cash for this": the user filed the payment as a withdrawal, so nobody owed them for it. */
    private static boolean gotCashFor(Input in, Transaction d) {
        return "cash withdrawal".equalsIgnoreCase(name(in, d.getCategoryId())) && FlowClassifier.categoryIsTheUsersChoice(d);
    }

    /** The nearest unanswered payment to the same person in the {@code days} before this credit. */
    private static Transaction earlierPaymentTo(List<Transaction> live, Transaction credit, int days, Set<UUID> entryTxns,
                                                PeopleLedger ledger, Map<String, Integer> monthsPaid) {
        String key = credit.getCounterpartyKey();
        if (key == null || monthsPaid.getOrDefault(ledger.personOf(key), 0) >= 3) return null;
        return live.stream()
                .filter(d -> PeopleLedger.isBill(d) && ledger.joins().same(key, d.getCounterpartyKey()))
                .filter(d -> !d.getTxnDate().isAfter(credit.getTxnDate())
                        && !d.getTxnDate().isBefore(credit.getTxnDate().minusDays(days)))
                .filter(d -> !entryTxns.contains(d.getId()) && !ledger.droppedIds().contains(d.getId()))
                // "Yes, paid back" marks this payment lent first, which the server refuses for a payment
                // others paid shares of (PEOPLE_BILL_ALREADY_SHARED).
                .filter(d -> ledger.sharesOf(d.getId()).isEmpty())
                .max(Comparator.comparing(Transaction::getTxnDate))
                .orElse(null);
    }

    private static boolean anyEarlierPaymentTo(List<Transaction> live, Transaction credit, com.finora.util.PayeeJoins joins) {
        return live.stream().anyMatch(d -> PeopleLedger.isBill(d) && (Objects.equals(d.getCounterpartyKey(), credit.getCounterpartyKey())
                || joins.same(d.getCounterpartyKey(), credit.getCounterpartyKey()))
                && !d.getTxnDate().isAfter(credit.getTxnDate()));
    }

    /** Another month where this sender's credit sits within the window of a bill of the same identity. */
    private static boolean sameShapeInAnotherMonth(List<Transaction> live, Transaction credit, Transaction bill,
                                                   com.finora.util.PayeeJoins joins) {
        YearMonth month = YearMonth.from(credit.getTxnDate());
        return live.stream().filter(c -> PeopleLedger.isCredit(c) && joins.same(credit.getCounterpartyKey(), c.getCounterpartyKey())
                        && !YearMonth.from(c.getTxnDate()).equals(month))
                .anyMatch(c -> live.stream().anyMatch(b -> PeopleLedger.isBill(b)
                        && Objects.equals(b.getCategoryId(), bill.getCategoryId())
                        && (Objects.equals(b.getCounterpartyKey(), bill.getCounterpartyKey())
                            || joins.same(b.getCounterpartyKey(), bill.getCounterpartyKey()))
                        && Math.abs(ChronoUnit.DAYS.between(c.getTxnDate(), b.getTxnDate())) <= BILL_WINDOW_DAYS));
    }

    /** Distinct months each key was paid in: three or more is a repeating payment, never a loan. */
    private static Map<String, Integer> monthsPaidByKey(List<Transaction> live, com.finora.util.PayeeJoins joins) {
        Map<String, Set<YearMonth>> months = new HashMap<>();
        for (Transaction t : live) {
            if (PeopleLedger.isBill(t) && t.getCounterpartyKey() != null) {
                months.computeIfAbsent(joins.mainOf(t.getCounterpartyKey()), k -> new HashSet<>()).add(YearMonth.from(t.getTxnDate()));
            }
        }
        Map<String, Integer> out = new HashMap<>();
        months.forEach((k, v) -> out.put(k, v.size()));
        return out;
    }

    private static boolean isPerson(Transaction t) {
        return t.getCounterpartyType() == CounterpartyType.PERSON && t.getCounterpartyKey() != null;
    }

    private static String name(Input in, UUID categoryId) {
        return categoryId == null ? null : in.categoryNames().get(categoryId);
    }

    /** Through {@link PersonNames}: the name the user gave them, else the bank's. */
    private static String label(Input in, Transaction t) { return PersonNames.label(t, in.names()); }

    /** E. settle it? One question per person with an open balance, from the day it is due (Part 13) or
     *  {@link #SETTLE_AFTER_DAYS} after it opened. Answered or not; callers filter. */
    private static List<Suggestion> settle(Input in, List<Transaction> live) {
        com.finora.util.PayeeJoins joins = in.ledger().joins();
        List<Suggestion> out = new ArrayList<>();
        Map<String, LoanEntry> newestEntry = new HashMap<>();
        for (LoanEntry e : in.entries()) {
            LoanEntry seen = newestEntry.get(joins.mainOf(e.getPersonKey()));
            if (seen == null || createdAt(e).isAfter(createdAt(seen))) newestEntry.put(joins.mainOf(e.getPersonKey()), e);
        }
        for (PeopleLedger.Balance b : in.ledger().balances().values()) {
            if (b.owedToUser().signum() == 0 || b.since() == null || in.familyKeys().contains(b.personKey())) continue;
            // E'. the user owes them: paid in cash? Only for an app that can show it.
            boolean userOwes = b.owedToUser().signum() < 0;
            if (userOwes && !in.also().contains("SETTLE_OWED")) continue;
            // Part 13: each open item is asked about the day after its due date, or SETTLE_AFTER_DAYS after
            // it opened when it has none; the question comes once the first of those days has come.
            LocalDate askFrom = null;
            LocalDate passedDue = null;
            for (PeopleLedger.OpenItem o : in.ledger().openItems(b.personKey())) {
                LocalDate from = o.dueDate() != null ? o.dueDate().plusDays(1) : o.date().plusDays(SETTLE_AFTER_DAYS);
                if (askFrom == null || from.isBefore(askFrom)) askFrom = from;
                if (o.dueDate() != null && o.dueDate().isBefore(in.today())
                        && (passedDue == null || o.dueDate().isBefore(passedDue))) passedDue = o.dueDate();
            }
            if (askFrom == null) askFrom = b.since().plusDays(SETTLE_AFTER_DAYS);
            if (in.today().isBefore(askFrom)) continue;
            LoanEntry newest = newestEntry.get(b.personKey());
            // A passed due date is part of the key: "Keep waiting" holds until a date that has since passed
            // changes; with none, the key is as it always was, so earlier answers stay answered.
            String ack = b.personKey() + "|" + (newest == null ? "" : newest.getId())
                    + (passedDue == null ? "" : "|due:" + passedDue);
            BigDecimal open = b.owedToUser().abs();
            out.add(new Suggestion(userOwes ? "SETTLE_OWED" : "SETTLE", ack, null, null, b.personKey(),
                    labelOfKey(in, live, b.personKey()), open, b.since(), null, List.of(), open,
                    CounterpartyIdentity.identifiesOnePayee(b.personKey()), null, passedDue));
        }
        return out;
    }

    /** People Part 17 PR 2: every settle question (SETTLE, and SETTLE_OWED) the user has not answered, with
     *  no display cap -- what a reminder may be about. */
    public static List<Suggestion> unansweredSettle(Input in) {
        return settle(in, liveRows(in)).stream().filter(s -> !acknowledged(in, s, in.ledger().joins())).toList();
    }

    private static List<Transaction> liveRows(Input in) {
        return in.rows().stream()
                .filter(t -> t.getId() != null && t.getTxnDate() != null && t.getAmount() != null
                        && t.getIsDuplicateOf() == null
                        && t.getReconciliationStatus() != Transaction.ReconciliationStatus.SUPERSEDED)
                .toList();
    }

    private static String labelOfKey(Input in, List<Transaction> live, String key) {
        if (in.names().containsKey(key)) return in.names().get(key);
        return live.stream().filter(t -> key.equals(t.getCounterpartyKey()) || in.ledger().joins().same(key, t.getCounterpartyKey()))
                .max(Comparator.comparing(Transaction::getTxnDate)).map(t -> label(in, t)).orElse("Unknown");
    }

    /** Marked "Got it". A question about a person whose spelling was joined since stays answered: its
     *  item key starts with a person, and any spelling of them counts (payee joins design, section 8). */
    private static boolean acknowledged(Input in, Suggestion s, com.finora.util.PayeeJoins joins) {
        if (in.acknowledged().contains(s.kind() + "|" + s.ackKey())) return true;
        if (joins.isEmpty() || !PERSON_ITEM_KEYS.contains(s.kind())) return false;
        int bar = s.ackKey().indexOf('|');
        String person = bar < 0 ? s.ackKey() : s.ackKey().substring(0, bar);
        String rest = bar < 0 ? "" : s.ackKey().substring(bar);
        for (String k : joins.keysOf(person)) {
            if (in.acknowledged().contains(s.kind() + "|" + k + rest)) return true;
        }
        return false;
    }

    /** The kinds whose item key starts with a person key (V281, V342). */
    private static final Set<String> PERSON_ITEM_KEYS = Set.of("SETTLE", "SETTLE_OWED", "EVERY_MONTH", "ALWAYS_PERSON");

    private static Instant createdAt(LoanEntry e) { return e.getCreatedAt() == null ? Instant.EPOCH : e.getCreatedAt(); }
}
