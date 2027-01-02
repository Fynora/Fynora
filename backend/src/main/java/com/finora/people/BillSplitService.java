package com.finora.people;

import com.finora.entity.BillSplit;
import com.finora.entity.SplitPart;
import com.finora.entity.SplitPayment;
import com.finora.entity.Transaction;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.BillSplitRepository;
import com.finora.repository.LoanEntryRepository;
import com.finora.repository.ShareLinkRepository;
import com.finora.repository.SplitPartRepository;
import com.finora.repository.SplitPaymentRepository;
import com.finora.repository.TransactionRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Split a bill among people (people spec Part 7, PR 7a): equally, by amount or by parts. Saving lowers the
 * bill to the user's share straight away and opens each person's part; money they send closes it.
 * Every figure follows through {@link PeopleLedger}; nothing here changes a transaction.
 */
@Service
public class BillSplitService {

    /** How far before a bill money in can have paid a part of it (paid ahead), and how far after. */
    static final int CREDITS_BEFORE_DAYS = 14;
    static final int CREDITS_AFTER_DAYS = 60;
    /** An office reimbursement can take months, and often arrives inside a salary (Sid, 2026-12-05). */
    static final int REIMBURSEMENT_AFTER_DAYS = 180;
    static final int MAX_CREDITS = 20;

    private final PeopleService people;
    private final PeopleLedgerService ledgers;
    private final BillSplitRepository splits;
    private final SplitPartRepository parts;
    private final SplitPaymentRepository payments;
    private final ShareLinkRepository shareLinks;
    private final LoanEntryRepository loanEntries;
    private final TransactionRepository transactions;
    private final com.finora.repository.UserRepository users;
    private final com.finora.service.AuditService audit;

    public BillSplitService(PeopleService people, PeopleLedgerService ledgers, BillSplitRepository splits, SplitPartRepository parts,
                            SplitPaymentRepository payments, ShareLinkRepository shareLinks, LoanEntryRepository loanEntries,
                            TransactionRepository transactions, com.finora.repository.UserRepository users,
                            com.finora.service.AuditService audit) {
        this.people = people;
        this.ledgers = ledgers;
        this.splits = splits;
        this.parts = parts;
        this.payments = payments;
        this.shareLinks = shareLinks;
        this.loanEntries = loanEntries;
        this.transactions = transactions;
        this.users = users;
        this.audit = audit;
    }

    /** Part 7c; setter-injected and lazy: SplitRepeatService saves its splits through this service. */
    private SplitRepeatService repeats;

    @org.springframework.beans.factory.annotation.Autowired
    void setRepeats(@org.springframework.context.annotation.Lazy SplitRepeatService repeats) {
        this.repeats = repeats;
    }

    // ---- read ----

    /** The bill's split as it reads now; no parts for a bill not split. */
    @Transactional(readOnly = true)
    public PeopleDtos.SplitDto split(UUID userId, UUID billId) {
        Transaction bill = people.owned(userId, billId);
        PeopleLedger ledger = ledgers.forUser(userId);
        BillSplit split = splits.findByUserIdAndBillTxnId(userId, billId).orElse(null);
        String reason = cannotSplit(userId, bill);
        BigDecimal amount = bill.getAmount() == null ? BigDecimal.ZERO : bill.getAmount();
        BigDecimal yourShare = PeopleLedger.isBill(bill)
                ? amount.subtract(ledger.sharedByBillId().getOrDefault(billId, BigDecimal.ZERO)).max(BigDecimal.ZERO) : amount;
        List<PeopleDtos.PartDto> partDtos = split == null ? List.of() : partDtos(userId, split, ledger);
        boolean repeating = repeats != null && repeats.repeatOf(userId, billId, split).isPresent();
        return new PeopleDtos.SplitDto(billId, amount, available(userId, bill), split == null ? null : split.getMode().name(),
                split == null ? null : split.getUserParts(), yourShare, partDtos, reason == null, reason, repeating,
                split != null && split.isReimburse());
    }

    /** Money in that could have paid {@code partId}: plain credits near the bill with something left, none
     *  answered as a loan; suggested first (Part 7b: the money the Insights question would offer for this
     *  part), then the part's own person, then the newest. */
    @Transactional(readOnly = true)
    public List<PeopleDtos.PartCreditDto> credits(UUID userId, UUID partId) {
        SplitPart part = ownedPart(userId, partId);
        BillSplit split = splits.findById(part.getSplitId()).orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
        Transaction bill = people.owned(userId, split.getBillTxnId());
        if (bill.getTxnDate() == null) return List.of();
        LocalDate from = bill.getTxnDate().minusDays(CREDITS_BEFORE_DAYS);
        LocalDate to = bill.getTxnDate().plusDays(split.isReimburse() ? REIMBURSEMENT_AFTER_DAYS : CREDITS_AFTER_DAYS);
        com.finora.util.PayeeJoins joins = people.joins(userId);
        PersonKeys keys = people.personKeys(userId, joins);
        PeopleLedger ledger = ledgers.forUser(userId, joins);
        String person = joins.mainOf(part.getPersonKey());
        Set<UUID> answered = new HashSet<>();
        loanEntries.findByUserId(userId).forEach(e -> { if (e.getTxnId() != null) answered.add(e.getTxnId()); });
        Set<UUID> payingThis = new HashSet<>();
        payments.findByPartIdIn(List.of(partId)).forEach(p -> { if (p.getCreditTxnId() != null) payingThis.add(p.getCreditTxnId()); });
        Set<UUID> live = people.liveAccounts(userId);
        List<Transaction> found = transactions.findByUserIdAndAccountIdIn(userId, live).stream()
                .filter(PeopleLedger::isCredit)
                .filter(t -> t.getTxnDate() != null && !t.getTxnDate().isBefore(from) && !t.getTxnDate().isAfter(to))
                .filter(t -> t.getIsDuplicateOf() == null && !answered.contains(t.getId()) && !payingThis.contains(t.getId()))
                .filter(t -> t.getAmount().subtract(ledger.usedFromCredit(t.getId())).signum() > 0)
                .toList();
        Set<String> senders = new HashSet<>();
        found.forEach(t -> { if (keys.hasPerson(t)) senders.add(keys.personOf(t)); });
        Map<String, String> labels = people.labels(userId, senders);
        BigDecimal partLeft = ledger.partStatus().containsKey(partId) ? ledger.partStatus().get(partId).left() : BigDecimal.ZERO;
        java.util.function.Predicate<Transaction> suggested = t -> {
            if (Math.abs(java.time.temporal.ChronoUnit.DAYS.between(bill.getTxnDate(), t.getTxnDate())) > PeopleSuggestions.PART_WINDOW_DAYS
                    || partLeft.signum() <= 0) return false;
            if (keys.hasPerson(t) && person.equals(keys.personOf(t))) return true;
            return PersonKeys.isTyped(person) && t.getAmount().subtract(ledger.usedFromCredit(t.getId())).compareTo(partLeft) == 0;
        };
        return found.stream()
                .sorted(Comparator.comparing((Transaction t) -> !suggested.test(t))
                        .thenComparing((Transaction t) -> !(keys.hasPerson(t) && person.equals(keys.personOf(t))))
                        .thenComparing(Transaction::getTxnDate, Comparator.reverseOrder()).thenComparing(Transaction::getId))
                .limit(MAX_CREDITS)
                .map(t -> {
                    boolean same = keys.hasPerson(t) && person.equals(keys.personOf(t));
                    String label = keys.hasPerson(t) ? labels.get(keys.personOf(t)) : null;
                    return new PeopleDtos.PartCreditDto(t.getId(), label != null ? label : PersonNames.bankLabel(t), t.getTxnDate(),
                            t.getAmount().subtract(ledger.usedFromCredit(t.getId())), same, suggested.test(t));
                }).toList();
    }

    // ---- write ----

    /** Saves the split, replacing its parts when it is edited. Parts already paid keep their payments and
     *  cannot drop below them; a person who has paid cannot be taken off. */
    @Transactional
    public PeopleDtos.SplitDto save(UUID userId, UUID billId, PeopleDtos.SplitRequest req) {
        people.oneWriteAtATime(userId);
        Transaction bill = people.owned(userId, billId);
        requireSplittable(userId, bill);
        BillSplit split = splits.findByUserIdAndBillTxnId(userId, billId).orElse(null);
        List<SplitPart> existing = split == null ? List.of() : parts.findBySplitIdOrderByPositionAsc(split.getId());
        Map<UUID, SplitPart> existingById = new HashMap<>();
        existing.forEach(p -> existingById.put(p.getId(), p));
        com.finora.util.PayeeJoins joins = people.joins(userId);

        // Part 12: an office reimbursement is one part, the employer's: the whole bill (by parts, the user on
        // none) or a typed amount. An older app sends no kind, and its edit keeps the split's own.
        boolean wasReimburse = split != null && split.isReimburse();
        boolean reimburse = req.reimburse() != null ? req.reimburse() : wasReimburse;
        if (reimburse) {
            if (req.parts().size() != 1) throw new ApiException(ErrorCode.VALIDATION_ERROR);
            boolean whole = req.mode() == BillSplit.Mode.PARTS && Integer.valueOf(0).equals(req.userParts())
                    && Integer.valueOf(1).equals(req.parts().get(0).parts());
            if (req.mode() != BillSplit.Mode.AMOUNT && !whole) throw new ApiException(ErrorCode.VALIDATION_ERROR);
        }
        if (split != null && reimburse != wasReimburse) {
            PeopleLedger before = ledgers.forUser(userId, joins);
            boolean paid = !payments.findByPartIdIn(existing.stream().map(SplitPart::getId).toList()).isEmpty()
                    || existing.stream().anyMatch(p -> paidOf(p, before).signum() > 0);
            if (paid) throw new ApiException(ErrorCode.PEOPLE_SPLIT_KIND_PAID);
        }

        // Who: an existing part, one of the user's people, or someone new by name (made only once all else fits).
        // Two parts a payee join has since made one person's stay two parts, each sent by its id.
        List<String> keys = new ArrayList<>();
        List<SplitPart> olds = new ArrayList<>();
        Set<UUID> claimed = new HashSet<>();
        Set<String> byKey = new HashSet<>();
        Set<String> byPart = new HashSet<>();
        for (PeopleDtos.PartRequest p : req.parts()) {
            int given = (p.partId() != null ? 1 : 0) + (p.newName() != null ? 1 : 0)
                    + (p.personKey() != null && p.partId() == null ? 1 : 0);
            if (given != 1) throw new ApiException(ErrorCode.VALIDATION_ERROR);
            String key;
            SplitPart old = null;
            if (p.partId() != null) {
                old = existingById.get(p.partId());
                if (old == null || !claimed.add(old.getId())) throw new ApiException(ErrorCode.VALIDATION_ERROR);
                key = joins.mainOf(old.getPersonKey());
            } else if (p.personKey() != null) {
                if (!PersonKeys.isOnePerson(p.personKey())) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
                key = joins.mainOf(p.personKey());
                if (!people.knownPerson(userId, key, joins)) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
            } else {
                String name = PersonNames.trimmed(p.newName());
                if (name == null || name.length() > 60 || !PersonNames.allowed(name)) throw new ApiException(ErrorCode.PEOPLE_NAME_NOT_ALLOWED);
                key = null;
            }
            // One person twice is refused, except as parts already saved, each by its id.
            if (key != null) {
                boolean twice = p.partId() != null ? byKey.contains(key) : byKey.contains(key) || byPart.contains(key);
                if (twice) throw new ApiException(ErrorCode.VALIDATION_ERROR);
                (p.partId() != null ? byPart : byKey).add(key);
            }
            keys.add(key);
            olds.add(old);
        }
        // An existing person sent by key, not by part id, keeps their part (and its payments).
        for (int i = 0; i < keys.size(); i++) {
            if (olds.get(i) != null || keys.get(i) == null) continue;
            String key = keys.get(i);
            SplitPart same = existing.stream().filter(e -> !claimed.contains(e.getId()) && key.equals(joins.mainOf(e.getPersonKey())))
                    .findFirst().orElse(null);
            if (same != null) { claimed.add(same.getId()); olds.set(i, same); }
        }

        BigDecimal available = available(userId, bill);
        List<BigDecimal> amounts = amounts(req, available);
        BigDecimal total = amounts.stream().reduce(BigDecimal.ZERO, BigDecimal::add);
        if (total.compareTo(available) > 0) throw new ApiException(ErrorCode.PEOPLE_SPLIT_TOO_MUCH);
        if (amounts.stream().anyMatch(a -> a.signum() <= 0)) throw new ApiException(ErrorCode.VALIDATION_ERROR);

        // Payments already made: a part keeps them, so it cannot drop below them, and a paid person stays.
        PeopleLedger ledger = ledgers.forUser(userId, joins);
        Set<UUID> kept = new HashSet<>();
        for (int i = 0; i < keys.size(); i++) {
            SplitPart old = olds.get(i);
            if (old == null) continue;
            kept.add(old.getId());
            BigDecimal paid = paidOf(old, ledger);
            if (amounts.get(i).compareTo(paid) < 0) {
                throw paidRefusal(userId, old, paid, "so their part can't be less than that.");
            }
        }
        for (SplitPart old : existing) {
            if (kept.contains(old.getId())) continue;
            BigDecimal paid = paidOf(old, ledger);
            if (paid.signum() > 0 || !payments.findByPartIdIn(List.of(old.getId())).isEmpty()) {
                throw paidRefusal(userId, old, paid, "so they can't be taken off. Undo their payment first.");
            }
        }

        // Part 13: one due date for every part, when the app sets it; an office reimbursement takes none.
        boolean setDue = Boolean.TRUE.equals(req.setDueDate()) || reimburse;
        java.time.LocalDate due = reimburse ? null : req.dueDate();
        if (setDue && due != null) {
            java.time.ZoneId zone = com.finora.util.UserZone.forUser(users, userId);
            PeopleService.checkDueDate(due, bill.getTxnDate(), java.time.LocalDate.now(zone), true);
        }

        boolean edited = split != null;
        if (split == null) split = new BillSplit(userId, billId, req.mode(), null);
        split.setMode(req.mode());
        split.setUserParts(req.mode() == BillSplit.Mode.PARTS ? userParts(req) : null);
        split.setReimburse(reimburse);
        split.touch();
        split = splits.save(split);
        for (SplitPart old : existing) if (!kept.contains(old.getId())) parts.delete(old);
        parts.flush();
        for (int i = 0; i < keys.size(); i++) {
            PeopleDtos.PartRequest p = req.parts().get(i);
            Integer partCount = req.mode() == BillSplit.Mode.PARTS ? p.parts() : null;
            SplitPart old = olds.get(i);
            if (old != null) {
                old.setAmount(amounts.get(i));
                old.setParts(partCount);
                old.setPosition(i);
                if (setDue) old.setDueDate(due);
                parts.save(old);
            } else {
                String key = keys.get(i) != null ? keys.get(i) : people.newTypedPerson(userId, p.newName());
                SplitPart made = new SplitPart(split.getId(), userId, key, i, amounts.get(i), partCount);
                if (setDue) made.setDueDate(due);
                parts.save(made);
            }
        }
        audit.record(userId, "BILL_SPLIT_SAVED", "Transaction", billId,
                Map.<String, Object>of("mode", req.mode().name(), "people", keys.size(), "edited", edited, "reimburse", reimburse));
        // Part 7c: "Repeat every month" on (later matching bills split the same way) or off (they stop; the
        // splits it made stay). Null, from an older app, leaves it as it is.
        if (repeats != null && req.repeat() != null) {
            parts.flush();
            if (req.repeat()) repeats.fromSplit(userId, bill, split);
            else repeats.stop(userId, billId, split);
        }
        return split(userId, billId);
    }

    /** Undo the split: every part and payment goes; money that paid a part is unanswered again. */
    @Transactional
    public void undo(UUID userId, UUID billId) {
        people.oneWriteAtATime(userId);
        Transaction bill = people.owned(userId, billId);
        splits.findByUserIdAndBillTxnId(userId, bill.getId()).ifPresent(split -> {
            // Part 7c: undo never stops a repeat, even on the bill it was set on (Sid, 2026-12-05): only the
            // switch does. Later bills keep repeating; this bill is not split again (split_repeat_bills).
            List<SplitPart> list = parts.findBySplitIdOrderByPositionAsc(split.getId());
            payments.deleteAll(payments.findByPartIdIn(list.stream().map(SplitPart::getId).toList()));
            parts.deleteAll(list);
            splits.delete(split);
            audit.record(userId, "BILL_SPLIT_UNDONE", "Transaction", billId, Map.<String, Object>of("people", list.size()));
        });
    }

    /** Money that paid a part: a credit (all it and the part both have left, or {@code amount}), or cash. */
    @Transactional
    public PeopleDtos.SplitDto pay(UUID userId, UUID partId, PeopleDtos.PartPaymentRequest req) {
        people.oneWriteAtATime(userId);
        SplitPart part = ownedPart(userId, partId);
        if (part.getLetGoAt() != null) throw new ApiException(ErrorCode.PEOPLE_SPLIT_PART_LET_GO);
        BillSplit split = splits.findById(part.getSplitId()).orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
        PeopleLedger ledger = ledgers.forUser(userId);
        PeopleLedger.PartStatus status = ledger.partStatus().get(part.getId());
        if (status == null) throw new ApiException(ErrorCode.PEOPLE_NOTHING_OWED);
        BigDecimal partLeft = status.left();
        SplitPayment row;
        if (req.creditId() == null) {
            if (req.amount() == null) throw new ApiException(ErrorCode.VALIDATION_ERROR);
            if (partLeft.signum() <= 0) throw new ApiException(ErrorCode.PEOPLE_NOTHING_OWED);
            // The code's own words are about money that came in; cash is held to the part.
            if (req.amount().compareTo(partLeft) > 0) {
                throw new ApiException(ErrorCode.PEOPLE_MORE_THAN_LEFT, "Only " + rupees(partLeft) + " is left of this part.");
            }
            row = new SplitPayment(part.getId(), userId, null, req.amount());
        } else {
            Transaction credit = people.owned(userId, req.creditId());
            if (!PeopleLedger.isPlain(credit)) throw new ApiException(ErrorCode.PEOPLE_NOT_PLAIN);
            if (!PeopleLedger.isCredit(credit)) throw new ApiException(ErrorCode.PEOPLE_WRONG_DIRECTION);
            if (!loanEntries.findByUserIdAndTxnId(userId, credit.getId()).isEmpty()) {
                throw new ApiException(ErrorCode.PEOPLE_ALREADY_ANSWERED,
                        "This money already has an answer (paid back or borrowed). Undo it first.");
            }
            // A second tap with the same credit replaces its earlier amount on this part.
            SplitPayment earlier = payments.findByPartIdIn(List.of(part.getId())).stream()
                    .filter(p -> credit.getId().equals(p.getCreditTxnId())).findFirst().orElse(null);
            BigDecimal earlierAmount = earlier == null ? BigDecimal.ZERO
                    : earlier.getAmount().min(ledger.splitPaidFromCredit(credit.getId()));
            BigDecimal creditLeft = credit.getAmount().subtract(ledger.usedFromCredit(credit.getId())).add(earlierAmount);
            BigDecimal room = partLeft.add(earlierAmount).min(creditLeft);
            if (room.signum() <= 0) throw new ApiException(ErrorCode.PEOPLE_NOTHING_LEFT);
            BigDecimal amount = req.amount() == null ? room : req.amount();
            // A typed amount (Part 12: part of a salary) can be short on the part's side, not the credit's.
            if (amount.compareTo(partLeft.add(earlierAmount)) > 0) {
                throw new ApiException(ErrorCode.PEOPLE_MORE_THAN_LEFT,
                        "Only " + rupees(partLeft.add(earlierAmount)) + " is left of this part.");
            }
            if (amount.compareTo(room) > 0) throw new ApiException(ErrorCode.PEOPLE_MORE_THAN_LEFT);
            row = earlier != null ? earlier : new SplitPayment(part.getId(), userId, credit.getId(), amount);
            row.setAmount(amount);
        }
        payments.save(row);
        audit.record(userId, "SPLIT_PART_PAID", "Transaction", split.getBillTxnId(),
                Map.<String, Object>of("cash", req.creditId() == null));
        return split(userId, split.getBillTxnId());
    }

    /** Takes one payment off its part: the part is owed again, a credit unanswered again. */
    @Transactional
    public PeopleDtos.SplitDto unpay(UUID userId, UUID paymentId) {
        people.oneWriteAtATime(userId);
        SplitPayment row = payments.findById(paymentId).filter(p -> userId.equals(p.getUserId()))
                .orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
        SplitPart part = ownedPart(userId, row.getPartId());
        BillSplit split = splits.findById(part.getSplitId()).orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
        payments.delete(row);
        audit.record(userId, "SPLIT_PART_UNPAID", "Transaction", split.getBillTxnId(), Map.of());
        return split(userId, split.getBillTxnId());
    }

    /** Let the unpaid rest of a part go: it goes back into the user's share, in the bill's own category. */
    @Transactional
    public PeopleDtos.SplitDto letGo(UUID userId, UUID partId) {
        people.oneWriteAtATime(userId);
        SplitPart part = ownedPart(userId, partId);
        BillSplit split = splits.findById(part.getSplitId()).orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
        if (part.getLetGoAt() == null) {
            PeopleLedger.PartStatus status = ledgers.forUser(userId).partStatus().get(part.getId());
            if (status == null || status.left().signum() <= 0) throw new ApiException(ErrorCode.PEOPLE_NOTHING_OWED);
            part.setLetGoAt(java.time.Instant.now());
            // What the person's page closed of it stays counted, and what money the user owed them cancelled
            // out, or the user would owe that again; only the rest comes back to the user.
            part.setLetGoPageClosed(status.cashOnPersonPage().add(status.letGoOnPersonPage()).add(status.paidBackOnPersonPage())
                    .add(status.cancelledOut()));
            parts.save(part);
            audit.record(userId, "SPLIT_PART_LET_GO", "Transaction", split.getBillTxnId(), Map.of());
        }
        return split(userId, split.getBillTxnId());
    }

    @Transactional
    public PeopleDtos.SplitDto undoLetGo(UUID userId, UUID partId) {
        people.oneWriteAtATime(userId);
        SplitPart part = ownedPart(userId, partId);
        BillSplit split = splits.findById(part.getSplitId()).orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
        if (part.getLetGoAt() != null) {
            part.setLetGoAt(null);
            part.setLetGoPageClosed(null);
            parts.save(part);
            audit.record(userId, "SPLIT_PART_LET_GO_UNDONE", "Transaction", split.getBillTxnId(), Map.of());
        }
        return split(userId, split.getBillTxnId());
    }

    // ---- the arithmetic ----

    /**
     * Each person's rupees. Equally: the bill (less its shares) among them and the user, one share each.
     * By parts: by each person's parts and the user's. By amount: as typed. Paise left over from dividing
     * stay with the user. {@link #divide} is the one rule both apps mirror (splitMath).
     */
    static List<BigDecimal> amounts(PeopleDtos.SplitRequest req, BigDecimal available) {
        return switch (req.mode()) {
            case AMOUNT -> req.parts().stream().map(p -> {
                if (p.amount() == null) throw new ApiException(ErrorCode.VALIDATION_ERROR);
                return p.amount().setScale(2, RoundingMode.UNNECESSARY);
            }).toList();
            case EQUAL -> divide(available, req.parts().stream().map(p -> 1).toList(), 1);
            case PARTS -> {
                if (req.parts().stream().anyMatch(p -> p.parts() == null)) throw new ApiException(ErrorCode.VALIDATION_ERROR);
                yield divide(available, req.parts().stream().map(PeopleDtos.PartRequest::parts).toList(), userParts(req));
            }
        };
    }

    /** {@code total} by {@code each} person's parts beside the user's {@code yours}: every person's rupees,
     *  rounded down to the paisa, so what is left over is the user's. */
    static List<BigDecimal> divide(BigDecimal total, List<Integer> each, int yours) {
        long paise = total.movePointRight(2).setScale(0, RoundingMode.DOWN).longValueExact();
        long all = each.stream().mapToLong(Integer::longValue).sum() + yours;
        if (all <= 0) throw new ApiException(ErrorCode.VALIDATION_ERROR);
        return each.stream().map(n -> BigDecimal.valueOf(Math.floorDiv(paise * n, all), 2)).toList();
    }

    private static int userParts(PeopleDtos.SplitRequest req) {
        return req.userParts() == null ? 1 : req.userParts();
    }

    // ---- helpers ----

    /** The bill less what is linked to it as shares by the user (not by an every-month rule): what parts may take. */
    private BigDecimal available(UUID userId, Transaction bill) {
        if (bill.getAmount() == null) return BigDecimal.ZERO;
        PeopleLedger ledger = ledgers.forUser(userId);
        BigDecimal linked = ledger.sharesOf(bill.getId()).stream().filter(s -> !s.fromRule())
                .map(PeopleLedger.Share::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        return bill.getAmount().subtract(linked).max(BigDecimal.ZERO);
    }

    /** Null when the bill can be split, else why not, in the user's words. */
    private String cannotSplit(UUID userId, Transaction bill) {
        if (!PeopleLedger.isPlain(bill)) return ErrorCode.PEOPLE_NOT_PLAIN.defaultMessage();
        if (!PeopleLedger.isBill(bill)) return "Only money you paid can be split.";
        if (!loanEntries.findByUserIdAndTxnId(userId, bill.getId()).isEmpty()) return ErrorCode.PEOPLE_ALREADY_LENT.defaultMessage();
        return null;
    }

    private void requireSplittable(UUID userId, Transaction bill) {
        if (!PeopleLedger.isPlain(bill)) throw new ApiException(ErrorCode.PEOPLE_NOT_PLAIN);
        if (!PeopleLedger.isBill(bill)) throw new ApiException(ErrorCode.PEOPLE_WRONG_DIRECTION);
        if (!loanEntries.findByUserIdAndTxnId(userId, bill.getId()).isEmpty()) throw new ApiException(ErrorCode.PEOPLE_ALREADY_LENT);
    }

    /** Part 13: sets or (null) clears when one person's part is due. An office reimbursement's part takes none. */
    @Transactional
    public PeopleDtos.SplitDto setPartDueDate(UUID userId, UUID partId, java.time.LocalDate due) {
        people.oneWriteAtATime(userId);
        SplitPart part = ownedPart(userId, partId);
        BillSplit split = splits.findById(part.getSplitId()).orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
        if (split.isReimburse()) throw new ApiException(ErrorCode.PEOPLE_DUE_NOT_A_LOAN);
        Transaction bill = people.owned(userId, split.getBillTxnId());
        java.time.ZoneId zone = com.finora.util.UserZone.forUser(users, userId);
        PeopleService.checkDueDate(due, bill.getTxnDate(), java.time.LocalDate.now(zone), true);
        if (!java.util.Objects.equals(due, part.getDueDate())) {
            part.setDueDate(due);
            parts.save(part);
            audit.record(userId, due == null ? "SPLIT_PART_DUE_DATE_CLEARED" : "SPLIT_PART_DUE_DATE_SET", "Transaction",
                    split.getBillTxnId(), due == null ? Map.of() : Map.<String, Object>of("dueDate", due.toString()));
        }
        return split(userId, split.getBillTxnId());
    }

    private SplitPart ownedPart(UUID userId, UUID partId) {
        return parts.findById(partId).filter(p -> userId.equals(p.getUserId()))
                .orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
    }

    private static BigDecimal paidOf(SplitPart part, PeopleLedger ledger) {
        PeopleLedger.PartStatus status = ledger.partStatus().get(part.getId());
        return status == null ? BigDecimal.ZERO : status.paid();
    }

    private ApiException paidRefusal(UUID userId, SplitPart part, BigDecimal paid, String then) {
        String key = people.joins(userId).mainOf(part.getPersonKey());
        String label = people.labels(userId, Set.of(key)).getOrDefault(key, "Someone");
        return new ApiException(ErrorCode.PEOPLE_SPLIT_PAID_PART, label + " has already paid " + rupees(paid) + ", " + then);
    }

    /** ₹1,000 or ₹1,00,000.50: {@link com.finora.util.Rupees}' grouping, with the paise when there are any. */
    static String rupees(BigDecimal amount) {
        BigDecimal abs = amount.abs().setScale(2, RoundingMode.HALF_UP);
        BigDecimal whole = abs.setScale(0, RoundingMode.DOWN);
        String out = com.finora.util.Rupees.format(whole);
        BigDecimal paise = abs.subtract(whole);
        return paise.signum() == 0 ? out : out + "." + paise.movePointRight(2).setScale(0, RoundingMode.UNNECESSARY).toPlainString()
                .transform(p -> p.length() == 1 ? "0" + p : p);
    }

    private List<PeopleDtos.PartDto> partDtos(UUID userId, BillSplit split, PeopleLedger ledger) {
        List<SplitPart> list = parts.findBySplitIdOrderByPositionAsc(split.getId());
        if (list.isEmpty()) return List.of();
        Map<UUID, List<SplitPayment>> pays = new HashMap<>();
        payments.findByPartIdIn(list.stream().map(SplitPart::getId).toList())
                .forEach(p -> pays.computeIfAbsent(p.getPartId(), k -> new ArrayList<>()).add(p));
        Set<UUID> creditIds = new HashSet<>();
        pays.values().forEach(l -> l.forEach(p -> { if (p.getCreditTxnId() != null) creditIds.add(p.getCreditTxnId()); }));
        Map<UUID, Transaction> credits = new HashMap<>();
        transactions.findAllById(creditIds).forEach(t -> credits.put(t.getId(), t));
        // Each part under its person's main key: a payee join since the split moves it to the joined person.
        com.finora.util.PayeeJoins joins = people.joins(userId);
        Set<String> keys = new HashSet<>();
        list.forEach(p -> keys.add(joins.mainOf(p.getPersonKey())));
        Map<String, String> labels = people.labels(userId, keys);
        java.time.ZoneId zone = com.finora.util.UserZone.forUser(users, userId);
        return list.stream().map(p -> {
            PeopleLedger.PartStatus status = ledger.partStatus().get(p.getId());
            List<PeopleDtos.PartPaymentDto> paid = pays.getOrDefault(p.getId(), List.of()).stream()
                    .sorted(Comparator.comparing(SplitPayment::getCreatedAt))
                    .map(x -> {
                        Transaction c = x.getCreditTxnId() == null ? null : credits.get(x.getCreditTxnId());
                        LocalDate day = c != null ? c.getTxnDate() : x.getCreatedAt().atZone(zone).toLocalDate();
                        return new PeopleDtos.PartPaymentDto(x.getId(), x.getCreditTxnId(), day, x.getAmount());
                    }).toList();
            String key = joins.mainOf(p.getPersonKey());
            return new PeopleDtos.PartDto(p.getId(), key, labels.getOrDefault(key, "Unknown"), p.getAmount(),
                    p.getParts(), status == null ? BigDecimal.ZERO : status.counted(), status == null ? BigDecimal.ZERO : status.paid(),
                    status == null ? BigDecimal.ZERO : status.left(), p.getLetGoAt() != null, paid,
                    status == null ? BigDecimal.ZERO : status.cashOnPersonPage(),
                    status == null ? BigDecimal.ZERO : status.letGoOnPersonPage(),
                    status == null ? BigDecimal.ZERO : status.paidBackOnPersonPage(), p.getDueDate());
        }).toList();
    }
}
