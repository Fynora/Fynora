package com.finora.people;

import com.finora.entity.BillSplit;
import com.finora.entity.Category;
import com.finora.entity.Event;
import com.finora.entity.EventBill;
import com.finora.entity.EventOtherBill;
import com.finora.entity.EventOtherBillPart;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.CategoryRepository;
import com.finora.repository.EventBillRepository;
import com.finora.repository.EventOtherBillPartRepository;
import com.finora.repository.EventOtherBillRepository;
import com.finora.repository.EventRepository;
import com.finora.repository.UserRepository;
import com.finora.service.AuditService;
import com.finora.util.PayeeJoins;
import com.finora.util.UserZone;
import com.finora.validation.MoneyLimits;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * A bill a friend paid, on an event (people spec Part 16, PR 3): the user's part of it is what they owe the
 * payer, until it is covered (paid back, paid in cash, or cancelled out by what the payer owed the user).
 *
 * <p>R1: only money blocks a change. Once any money went to the payer for this bill -- a repaid payment or cash
 * from the user -- it cannot be changed or removed. A cancel-out alone moved no money, so it can be: the ledger is
 * rebuilt on every read and the cancel-out follows the new amount.
 */
@Service
public class FriendBillService {

    private final EventRepository events;
    private final EventBillRepository eventBills;
    private final EventOtherBillRepository otherBills;
    private final EventOtherBillPartRepository otherParts;
    private final CategoryRepository categories;
    private final UserRepository users;
    private final PeopleService people;
    private final PeopleLedgerService ledgers;
    private final EventSummary summaries;
    private final AuditService audit;

    public FriendBillService(EventRepository events, EventBillRepository eventBills, EventOtherBillRepository otherBills,
                             EventOtherBillPartRepository otherParts, CategoryRepository categories, UserRepository users,
                             PeopleService people, PeopleLedgerService ledgers, EventSummary summaries, AuditService audit) {
        this.events = events;
        this.eventBills = eventBills;
        this.otherBills = otherBills;
        this.otherParts = otherParts;
        this.categories = categories;
        this.users = users;
        this.people = people;
        this.ledgers = ledgers;
        this.summaries = summaries;
        this.audit = audit;
    }

    @Transactional
    public PeopleDtos.EventDto add(UUID userId, UUID eventId, PeopleDtos.OtherBillRequest req) {
        people.oneWriteAtATime(userId);
        Event e = ownedEvent(userId, eventId);
        save(userId, e, null, req);
        return summaryOf(userId, e);
    }

    @Transactional
    public PeopleDtos.EventDto edit(UUID userId, UUID eventId, UUID otherBillId, PeopleDtos.OtherBillRequest req) {
        people.oneWriteAtATime(userId);
        Event e = ownedEvent(userId, eventId);
        EventOtherBill bill = ownedBill(userId, e, otherBillId);
        requireNoMoney(userId, bill);
        save(userId, e, bill, req);
        return summaryOf(userId, e);
    }

    /** Removes the bill and its parts; also the Undo right after adding one. */
    @Transactional
    public PeopleDtos.EventDto delete(UUID userId, UUID eventId, UUID otherBillId) {
        people.oneWriteAtATime(userId);
        Event e = ownedEvent(userId, eventId);
        EventOtherBill bill = ownedBill(userId, e, otherBillId);
        requireNoMoney(userId, bill);
        otherParts.deleteByOtherBillId(bill.getId());
        otherParts.flush();
        otherBills.delete(bill);
        otherBills.flush();
        audit.record(userId, "FRIEND_BILL_REMOVED", "EventOtherBill", bill.getId(), Map.<String, Object>of("eventId", e.getId()));
        return summaryOf(userId, e);
    }

    /** Checks everything first (in {@link BillSplitService#save}'s order), makes a new person only once it all
     *  fits, then writes the bill and replaces its parts. */
    private void save(UUID userId, Event e, EventOtherBill existing, PeopleDtos.OtherBillRequest req) {
        PayeeJoins joins = people.joins(userId);

        // Payer: one of the user's people, or someone new by name.
        boolean byKey = req.payerKey() != null;
        if (byKey == (req.payerNewName() != null)) throw new ApiException(ErrorCode.VALIDATION_ERROR);
        String payerKey = null;
        if (byKey) {
            if (!PersonKeys.isOnePerson(req.payerKey())) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
            payerKey = joins.mainOf(req.payerKey());
            if (!people.knownPerson(userId, payerKey, joins)) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
        } else {
            requireName(req.payerNewName());
        }

        // The others on the bill: never the payer, never one person twice.
        List<String> keys = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (PeopleDtos.PartRequest p : req.parts()) {
            if (p.partId() != null || (p.personKey() == null) == (p.newName() == null)) {
                throw new ApiException(ErrorCode.VALIDATION_ERROR);
            }
            if (p.personKey() != null) {
                if (!PersonKeys.isOnePerson(p.personKey())) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
                String key = joins.mainOf(p.personKey());
                if (!people.knownPerson(userId, key, joins)) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);
                if (key.equals(payerKey) || !seen.add(key)) throw new ApiException(ErrorCode.VALIDATION_ERROR);
                keys.add(key);
            } else {
                requireName(p.newName());
                keys.add(null);
            }
        }
        boolean includeMe = !Boolean.FALSE.equals(req.includeMe());
        if (!includeMe && req.parts().isEmpty()) throw new ApiException(ErrorCode.VALIDATION_ERROR);

        String note = PersonNames.trimmed(req.note());
        if (note == null || note.length() > 60 || !PersonNames.allowed(note)) throw new ApiException(ErrorCode.VALIDATION_ERROR);
        LocalDate today = LocalDate.now(UserZone.forUser(users, userId));
        if (req.date() == null || req.date().isAfter(today)) throw new ApiException(ErrorCode.VALIDATION_ERROR);
        if (req.categoryId() != null) {
            Category c = categories.findById(req.categoryId()).orElse(null);
            if (c == null || !userId.equals(c.getUserId())) throw new ApiException(ErrorCode.VALIDATION_ERROR);
        }
        BigDecimal total = money(req.total());
        if (total == null || req.mode() == null) throw new ApiException(ErrorCode.VALIDATION_ERROR);

        // Amounts: the user's part first (when on the bill), then each part in order.
        List<BigDecimal> amounts = amounts(req, includeMe, total);
        BigDecimal sum = amounts.stream().reduce(BigDecimal.ZERO, BigDecimal::add);
        if (sum.compareTo(total) > 0) throw new ApiException(ErrorCode.PEOPLE_SPLIT_TOO_MUCH);
        if (amounts.stream().anyMatch(a -> a.signum() <= 0)) throw new ApiException(ErrorCode.VALIDATION_ERROR);

        // All fits: make the new people, then write.
        if (payerKey == null) payerKey = people.newTypedPerson(userId, req.payerNewName());
        for (int i = 0; i < keys.size(); i++) {
            if (keys.get(i) == null) keys.set(i, people.newTypedPerson(userId, req.parts().get(i).newName()));
        }
        Integer payerParts = req.mode() == BillSplit.Mode.PARTS ? req.payerParts() : null;
        boolean edited = existing != null;
        EventOtherBill bill = existing != null ? existing
                : new EventOtherBill(e.getId(), userId, payerKey, req.date(), total, note, req.categoryId(), req.mode(), payerParts);
        bill.setPayerKey(payerKey);
        bill.setBillDate(req.date());
        bill.setTotal(total);
        bill.setNote(note);
        bill.setCategoryId(req.categoryId());
        bill.setMode(req.mode());
        bill.setPayerParts(payerParts);
        bill = otherBills.save(bill);
        if (edited) {
            otherParts.deleteByOtherBillId(bill.getId());
            otherParts.flush();
        }
        int position = 0;
        int a = 0;
        if (includeMe) {
            otherParts.save(new EventOtherBillPart(bill.getId(), userId, null, position++, amounts.get(a++),
                    req.mode() == BillSplit.Mode.PARTS ? req.myParts() : null));
        }
        for (int i = 0; i < keys.size(); i++) {
            otherParts.save(new EventOtherBillPart(bill.getId(), userId, keys.get(i), position++, amounts.get(a++),
                    req.mode() == BillSplit.Mode.PARTS ? req.parts().get(i).parts() : null));
        }
        otherBills.flush();
        otherParts.flush();
        audit.record(userId, "FRIEND_BILL_SAVED", "EventOtherBill", bill.getId(), Map.<String, Object>of(
                "eventId", e.getId(), "mode", req.mode().name(), "people", keys.size(), "includeMe", includeMe, "edited", edited));
    }

    /** EQUAL: one part each, the payer's included. PARTS: the parts as sent, the payer's beside them. AMOUNT: as
     *  typed. By parts, each person's rupees round down to the paisa; what is left over is the payer's. */
    private static List<BigDecimal> amounts(PeopleDtos.OtherBillRequest req, boolean includeMe, BigDecimal total) {
        List<PeopleDtos.PartRequest> parts = req.parts();
        return switch (req.mode()) {
            case EQUAL -> {
                List<Integer> each = new ArrayList<>();
                if (includeMe) each.add(1);
                parts.forEach(p -> each.add(1));
                yield BillSplitService.divide(total, each, 1);
            }
            case PARTS -> {
                if (req.payerParts() == null || (includeMe && req.myParts() == null)
                        || parts.stream().anyMatch(p -> p.parts() == null)) {
                    throw new ApiException(ErrorCode.VALIDATION_ERROR);
                }
                List<Integer> each = new ArrayList<>();
                if (includeMe) each.add(req.myParts());
                parts.forEach(p -> each.add(p.parts()));
                yield BillSplitService.divide(total, each, req.payerParts());
            }
            case AMOUNT -> {
                List<BigDecimal> out = new ArrayList<>();
                if (includeMe) out.add(required(money(req.myAmount())));
                parts.forEach(p -> out.add(required(money(p.amount()))));
                yield out;
            }
        };
    }

    private static BigDecimal required(BigDecimal amount) {
        if (amount == null) throw new ApiException(ErrorCode.VALIDATION_ERROR);
        return amount;
    }

    /** A positive amount in whole paise within the money limit, at scale 2; null when none was sent. */
    private static BigDecimal money(BigDecimal amount) {
        if (amount == null) return null;
        if (amount.signum() <= 0 || amount.compareTo(MoneyLimits.MAX_AMOUNT) > 0
                || amount.stripTrailingZeros().scale() > 2) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR);
        }
        return amount.setScale(2, RoundingMode.UNNECESSARY);
    }

    private static void requireName(String raw) {
        String name = PersonNames.trimmed(raw);
        if (name == null || name.length() > 60 || !PersonNames.allowed(name)) throw new ApiException(ErrorCode.PEOPLE_NAME_NOT_ALLOWED);
    }

    /** R1: refused once money went to the payer for this bill; the message names who and how much. */
    private void requireNoMoney(UUID userId, EventOtherBill bill) {
        BigDecimal paid = ledgers.forUser(userId).otherBillPaidWithMoney().getOrDefault(bill.getId(), BigDecimal.ZERO);
        if (paid.signum() <= 0) return;
        String key = people.joins(userId).mainOf(bill.getPayerKey());
        String label = people.labels(userId, Set.of(key)).getOrDefault(key, "them");
        throw new ApiException(ErrorCode.PEOPLE_FRIEND_BILL_PAID,
                "You've already paid " + label + " " + BillSplitService.rupees(paid) + " of this, so it can't be changed or deleted.");
    }

    private Event ownedEvent(UUID userId, UUID eventId) {
        return events.findByIdAndUserId(eventId, userId).orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
    }

    private EventOtherBill ownedBill(UUID userId, Event e, UUID otherBillId) {
        return otherBills.findById(otherBillId)
                .filter(b -> b.getUserId().equals(userId) && b.getEventId().equals(e.getId()))
                .orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
    }

    private PeopleDtos.EventDto summaryOf(UUID userId, Event e) {
        List<UUID> billIds = eventBills.findByUserIdAndEventId(userId, e.getId()).stream().map(EventBill::getBillTxnId).toList();
        return summaries.of(userId, e, billIds);
    }
}
