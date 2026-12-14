package com.finora.people;

import com.finora.entity.Event;
import com.finora.entity.EventBill;
import com.finora.entity.Transaction;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.EventBillRepository;
import com.finora.repository.EventRepository;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Events (people spec Part 16): a named group of the user's own payments, such as "Goa trip". An event
 * only groups and adds up -- tagging, moving, removing, archiving or deleting one changes no figure
 * anywhere else, because nothing else reads these tables.
 */
@Service
public class EventService {

    public static final int MAX_BILLS_AT_ONCE = 200;
    static final int MAX_NAME = 60;

    private final EventRepository events;
    private final EventBillRepository eventBills;
    private final PeopleService people;
    private final EventSummary summaries;

    public EventService(EventRepository events, EventBillRepository eventBills, PeopleService people, EventSummary summaries) {
        this.events = events;
        this.eventBills = eventBills;
        this.people = people;
        this.summaries = summaries;
    }

    /** Part 16 PR 3: an event holding a bill a friend paid is not deleted (the bill is the record of what is
     *  owed). */
    private com.finora.repository.EventOtherBillRepository otherBills;

    @org.springframework.beans.factory.annotation.Autowired
    void setOtherBills(com.finora.repository.EventOtherBillRepository otherBills) {
        this.otherBills = otherBills;
    }

    /** Active and finished first, newest first; archived last. */
    @Transactional(readOnly = true)
    public List<PeopleDtos.EventListItemDto> list(UUID userId) {
        List<Event> all = new ArrayList<>(events.findByUserIdOrderByCreatedAtDesc(userId));
        all.sort(Comparator.comparing((Event e) -> e.getStatus() == Event.Status.ARCHIVED));
        Map<UUID, List<UUID>> billsByEvent = billsByEvent(userId);
        Map<UUID, EventSummary.ListFigures> figures = summaries.totals(userId, billsByEvent);
        EventSummary.ListFigures none = new EventSummary.ListFigures(0, BigDecimal.ZERO);
        return all.stream().map(e -> {
            EventSummary.ListFigures f = figures.getOrDefault(e.getId(), none);
            return new PeopleDtos.EventListItemDto(e.getId(), e.getName(), e.getStartDate(), e.getEndDate(),
                    e.getStatus(), f.billCount(), f.total());
        }).toList();
    }

    @Transactional(readOnly = true)
    public PeopleDtos.EventDto summary(UUID userId, UUID eventId) {
        Event e = owned(userId, eventId);
        return summaries.of(userId, e, billIdsOf(userId, eventId));
    }

    @Transactional
    public PeopleDtos.EventDto create(UUID userId, PeopleDtos.EventRequest req) {
        people.oneWriteAtATime(userId);
        Event e = new Event(userId, nameOf(req.name()), req.startDate(), req.endDate());
        checkDates(req.startDate(), req.endDate());
        if (req.status() != null) e.setStatus(req.status());
        e = events.save(e);
        return summaries.of(userId, e, List.of());
    }

    /** Name and dates as sent (dates may be cleared); status only when sent. */
    @Transactional
    public PeopleDtos.EventDto edit(UUID userId, UUID eventId, PeopleDtos.EventRequest req) {
        people.oneWriteAtATime(userId);
        Event e = owned(userId, eventId);
        String name = nameOf(req.name());
        checkDates(req.startDate(), req.endDate());
        e.setName(name);
        e.setDates(req.startDate(), req.endDate());
        if (req.status() != null) e.setStatus(req.status());
        events.save(e);
        return summaries.of(userId, e, billIdsOf(userId, eventId));
    }

    /** Takes the grouping away; the payments, their splits and every figure stay as they are. Refused while
     *  the event holds a bill a friend paid (archive it instead). */
    @Transactional
    public void delete(UUID userId, UUID eventId) {
        people.oneWriteAtATime(userId);
        Event e = owned(userId, eventId);
        if (otherBills.existsByEventId(e.getId())) {
            throw new ApiException(ErrorCode.PEOPLE_EVENT_HAS_FRIEND_BILLS);
        }
        eventBills.deleteAll(eventBills.findByUserIdAndEventId(userId, eventId));
        events.delete(e);
    }

    /** Puts payments in the event. One already in another event is refused unless {@code move}; then the
     *  whole request changes nothing. One already in this event is left as it is. */
    /** Which of these payments are in another event, and which: the screen names them so the user can
     *  leave one out instead of guessing. In the details of the refusal, never its message (a 4xx is not
     *  logged, and the name is the user's own words). */
    private List<Map<String, String>> takenElsewhere(UUID userId, UUID eventId, Set<UUID> ids, Map<UUID, EventBill> existing) {
        Map<UUID, String> names = new HashMap<>();
        Set<UUID> otherEvents = new LinkedHashSet<>();
        existing.values().stream().map(EventBill::getEventId).filter(id -> !id.equals(eventId)).forEach(otherEvents::add);
        for (Event other : events.findAllById(otherEvents)) {
            if (other.getUserId().equals(userId)) names.put(other.getId(), other.getName());
        }
        List<Map<String, String>> taken = new ArrayList<>();
        for (UUID id : ids) {
            EventBill b = existing.get(id);
            if (b == null || b.getEventId().equals(eventId)) continue;
            taken.add(Map.of("billId", id.toString(), "eventId", b.getEventId().toString(),
                    "eventName", names.getOrDefault(b.getEventId(), "")));
        }
        return taken;
    }

    @Transactional
    public PeopleDtos.EventDto addBills(UUID userId, UUID eventId, PeopleDtos.EventBillsRequest req) {
        people.oneWriteAtATime(userId);
        Event e = owned(userId, eventId);
        Set<UUID> ids = new LinkedHashSet<>(req.billIds());
        for (UUID id : ids) {
            Transaction t = people.owned(userId, id);
            if (!PeopleLedger.isBill(t)) throw new ApiException(ErrorCode.PEOPLE_EVENT_NOT_A_BILL);
        }
        Map<UUID, EventBill> existing = new HashMap<>();
        for (EventBill b : eventBills.findByUserIdAndBillTxnIdIn(userId, ids)) existing.put(b.getBillTxnId(), b);
        if (!req.move() && existing.values().stream().anyMatch(b -> !b.getEventId().equals(eventId))) {
            throw new ApiException(ErrorCode.PEOPLE_EVENT_BILL_TAKEN.defaultStatus(), ErrorCode.PEOPLE_EVENT_BILL_TAKEN,
                    ErrorCode.PEOPLE_EVENT_BILL_TAKEN.defaultMessage(), Map.of("taken", takenElsewhere(userId, eventId, ids, existing)));
        }
        try {
            for (UUID id : ids) {
                EventBill b = existing.get(id);
                if (b == null) {
                    eventBills.saveAndFlush(new EventBill(eventId, userId, id));
                } else if (!b.getEventId().equals(eventId)) {
                    b.setEventId(eventId);
                    eventBills.saveAndFlush(b);
                }
            }
        } catch (DataIntegrityViolationException taken) {
            // Another request put one of these in an event between the read above and this write.
            throw new ApiException(ErrorCode.PEOPLE_EVENT_BILL_TAKEN);
        }
        return summaries.of(userId, e, billIdsOf(userId, eventId));
    }

    @Transactional
    public PeopleDtos.EventDto removeBill(UUID userId, UUID eventId, UUID billId) {
        people.oneWriteAtATime(userId);
        Event e = owned(userId, eventId);
        EventBill b = eventBills.findByUserIdAndBillTxnId(userId, billId)
                .filter(x -> x.getEventId().equals(eventId))
                .orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
        eventBills.delete(b);
        return summaries.of(userId, e, billIdsOf(userId, eventId));
    }

    /** The event a payment is in; null when it is in none. */
    @Transactional(readOnly = true)
    public PeopleDtos.EventRefDto eventOfBill(UUID userId, UUID billId) {
        people.owned(userId, billId);
        return eventBills.findByUserIdAndBillTxnId(userId, billId)
                .flatMap(b -> events.findByIdAndUserId(b.getEventId(), userId))
                .map(e -> new PeopleDtos.EventRefDto(e.getId(), e.getName(), e.getStatus()))
                .orElse(null);
    }

    private Event owned(UUID userId, UUID eventId) {
        return events.findByIdAndUserId(eventId, userId).orElseThrow(() -> new ApiException(ErrorCode.TXN_NOT_FOUND));
    }

    private List<UUID> billIdsOf(UUID userId, UUID eventId) {
        return eventBills.findByUserIdAndEventId(userId, eventId).stream().map(EventBill::getBillTxnId).toList();
    }

    private Map<UUID, List<UUID>> billsByEvent(UUID userId) {
        Map<UUID, List<UUID>> out = new HashMap<>();
        for (EventBill b : eventBills.findByUserId(userId)) {
            out.computeIfAbsent(b.getEventId(), k -> new ArrayList<>()).add(b.getBillTxnId());
        }
        return out;
    }

    private static String nameOf(String raw) {
        // The rules a person's name follows: nothing that prints as nothing, no line breaks or
        // characters that turn text around.
        String name = PersonNames.trimmed(raw);
        if (name == null || name.length() > MAX_NAME || !PersonNames.allowed(name)) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR);
        }
        return name;
    }

    private static void checkDates(LocalDate start, LocalDate end) {
        if (start != null && end != null && end.isBefore(start)) throw new ApiException(ErrorCode.VALIDATION_ERROR);
    }
}
