package com.finora.people;

import com.finora.entity.Event;
import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import com.finora.repository.LoanEntryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.service.RefundNetting;
import com.finora.service.ReportableDates;
import com.finora.util.UserZone;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * An event's figures (people spec Part 16), worked out from the same ledger and netting the rest of the
 * app reads, so each number is one the user already sees elsewhere:
 * <ul>
 *   <li>a payment counts when Reports could count it: not deleted, on a live account, a plain payment
 *       out, not dated after the latest date Reports count, and not a card-bill payment;</li>
 *   <li>{@code total}: each payment net of refunds linked to it;</li>
 *   <li>{@code yourShare}: what Reports count as the user's spending for it (0 for money lent);</li>
 *   <li>people: their split parts and money lent on these payments, as the ledger reads them; an office
 *       reimbursement's part is the employer's, shown apart.</li>
 * </ul>
 */
@Component
public class EventSummary {

    private final TransactionRepository transactions;
    private final LoanEntryRepository loanEntries;
    private final ReportRows reportRows;
    private final PeopleLedgerService ledgers;
    private final PeopleService people;
    private final PersonNames personNames;

    public EventSummary(TransactionRepository transactions, LoanEntryRepository loanEntries, ReportRows reportRows,
                        PeopleLedgerService ledgers, PeopleService people, PersonNames personNames) {
        this.transactions = transactions;
        this.loanEntries = loanEntries;
        this.reportRows = reportRows;
        this.ledgers = ledgers;
        this.people = people;
        this.personNames = personNames;
    }

    /** One event's payments read the way Reports read them. */
    private final class Reading {
        final Map<UUID, Transaction> rows = new LinkedHashMap<>();
        final Set<UUID> counted = new HashSet<>();
        final Set<UUID> reportable = new HashSet<>();
        final RefundNetting plain;
        final RefundNetting netting;
        final PeopleLedger ledger;

        Reading(UUID userId, Collection<UUID> billIds) {
            Map<UUID, Transaction> found = new HashMap<>();
            if (!billIds.isEmpty()) {
                transactions.findByUserIdAndIdInIncludingDeleted(userId, billIds).forEach(t -> found.put(t.getId(), t));
            }
            // A deleted payment has left the event (spec §8); its tag stays, so undoing the delete brings it back.
            for (UUID id : billIds) {
                Transaction t = found.get(id);
                if (t != null && t.getDeletedAt() == null) rows.put(id, t);
            }
            Set<UUID> live = people.liveAccounts(userId);
            LocalDate latest = reportRows.latestDate(userId);
            List<Transaction> refunds = live.isEmpty() || rows.isEmpty() ? List.of()
                    : transactions.findByUserIdAndReconciliationStatusInAndAccountIdIn(userId,
                            List.of(Transaction.ReconciliationStatus.REFUND, Transaction.ReconciliationStatus.REVERSAL),
                            live);
            ReportRows.ForUser forUser = reportRows.forUser(userId);
            ledger = forUser.ledger();
            plain = forUser.refundsOnly(refunds);
            netting = forUser.netting(refunds);
            List<Transaction> candidates = rows.values().stream()
                    .filter(t -> t.getDeletedAt() == null && live.contains(t.getAccountId()) && PeopleLedger.isBill(t))
                    .toList();
            forUser.reportable(candidates, ReportRows.Window.NONE).forEach(t -> reportable.add(t.getId()));
            Set<UUID> dropped = ledger.droppedIds();
            for (Transaction t : candidates) {
                // Money lent is in no report but is still trip money; a card-bill payment or a future row is not.
                boolean lentOut = dropped.contains(t.getId()) && !ReportableDates.isAfter(t.getTxnDate(), latest);
                if (reportable.contains(t.getId()) || lentOut) counted.add(t.getId());
            }
        }

        BigDecimal amount(UUID id) { return counted.contains(id) ? plain.reportableAmount(rows.get(id)) : BigDecimal.ZERO; }

        BigDecimal yourShare(UUID id) {
            return reportable.contains(id) ? netting.reportableAmount(rows.get(id)) : BigDecimal.ZERO;
        }
    }

    /** An event on the list: its payments still there, and its trip total. */
    record ListFigures(int billCount, BigDecimal total) {}

    /** Each event's list figures; an event with no payment left has none here. */
    Map<UUID, ListFigures> totals(UUID userId, Map<UUID, List<UUID>> billsByEvent) {
        if (billsByEvent.isEmpty()) return Map.of();
        List<UUID> all = billsByEvent.values().stream().flatMap(List::stream).toList();
        Reading r = new Reading(userId, all);
        Map<UUID, ListFigures> out = new HashMap<>();
        billsByEvent.forEach((eventId, ids) -> out.put(eventId, new ListFigures(
                (int) ids.stream().filter(r.rows::containsKey).count(),
                ids.stream().map(r::amount).reduce(BigDecimal.ZERO, BigDecimal::add))));
        return out;
    }

    PeopleDtos.EventDto of(UUID userId, Event e, Collection<UUID> billIds) {
        BigDecimal zero = BigDecimal.ZERO;
        if (billIds.isEmpty()) {
            return new PeopleDtos.EventDto(e.getId(), e.getName(), e.getStartDate(), e.getEndDate(), e.getStatus(),
                    new PeopleDtos.EventFigures(zero, zero, zero, zero, zero, zero, null), List.of(), List.of());
        }
        Reading r = new Reading(userId, billIds);
        PeopleLedger ledger = r.ledger;

        Map<String, BigDecimal[]> byPerson = new LinkedHashMap<>(); // theirPart, paid, letGo, owedToYou
        BigDecimal[] office = null;
        Set<UUID> splitBills = new HashSet<>();
        Set<UUID> officeBills = new HashSet<>();
        Map<UUID, PeopleLedger.PartStatus> status = ledger.partStatus();
        for (PeopleLedger.SplitView s : ledgers.splitsOf(userId, UserZone.DEFAULT)) {
            if (!r.rows.containsKey(s.billId())) continue;
            splitBills.add(s.billId());
            if (s.reimburse()) officeBills.add(s.billId());
            if (!r.counted.contains(s.billId())) continue;
            for (PeopleLedger.PartView p : s.parts()) {
                PeopleLedger.PartStatus st = status.get(p.partId());
                if (st == null) continue;
                if (s.reimburse()) {
                    if (office == null) office = new BigDecimal[]{zero, zero, zero};
                    office[0] = office[0].add(st.counted());
                    office[1] = office[1].add(st.paid());
                    office[2] = office[2].add(st.left());
                    continue;
                }
                BigDecimal letGo = (p.letGo() ? p.amount().subtract(st.counted()).max(zero) : zero).add(st.letGoOnPersonPage());
                add(byPerson, ledger.personOf(p.personKey()), st.counted(), st.paid(), letGo, st.left());
            }
        }

        // Money lent on these payments: what is still open of each is its open item on the person's side.
        Map<UUID, BigDecimal> lent = new HashMap<>();
        Map<UUID, String> lentTo = new HashMap<>();
        if (!r.counted.isEmpty()) {
            for (LoanEntry le : loanEntries.findByUserIdAndTxnIdIn(userId, r.counted)) {
                if (le.getDirection() == LoanEntry.Direction.LENT) {
                    lent.put(le.getTxnId(), PeopleLedger.entryAmount(le, r.rows.get(le.getTxnId()), BigDecimal.ZERO));
                    lentTo.put(le.getTxnId(), ledger.personOf(le.getPersonKey()));
                }
            }
        }
        lent.forEach((txnId, amount) -> {
            String key = lentTo.get(txnId);
            BigDecimal left = ledger.openItems(key).stream().filter(i -> txnId.equals(i.txnId()) && "LENT".equals(i.kind()))
                    .map(PeopleLedger.OpenItem::left).reduce(zero, BigDecimal::add);
            // What the ledger counts as let go: less any money that came back after it was let go.
            BigDecimal letGo = ledger.letGoSpent().getOrDefault(txnId, zero).min(amount);
            BigDecimal paid = amount.subtract(letGo).subtract(left).max(zero);
            add(byPerson, key, amount, paid, letGo, left);
        });

        Map<String, String> labels = byPerson.isEmpty() ? Map.of() : people.labels(userId, byPerson.keySet());
        Set<String> family = byPerson.isEmpty() ? Set.of() : people.familyKeys(userId);
        List<PeopleDtos.EventPersonDto> persons = new ArrayList<>();
        byPerson.forEach((key, v) -> persons.add(new PeopleDtos.EventPersonDto(key, labels.getOrDefault(key, "Unknown"),
                v[0], v[1], v[2], v[3], zero, family.contains(key))));
        persons.sort(Comparator.comparing(PeopleDtos.EventPersonDto::owedToYou).reversed()
                .thenComparing(PeopleDtos.EventPersonDto::name));

        Map<String, String> names = PersonNames.namesOrNone(personNames, userId);
        List<PeopleDtos.EventBillDto> bills = new ArrayList<>();
        for (Transaction t : r.rows.values()) {
            UUID id = t.getId();
            boolean isCounted = r.counted.contains(id);
            bills.add(new PeopleDtos.EventBillDto(id, t.getTxnDate(), PersonNames.label(t, names),
                    isCounted ? r.amount(id) : t.getAmount(), r.yourShare(id), splitBills.contains(id),
                    officeBills.contains(id), isCounted, t.getAmount(), lent.containsKey(id)));
        }
        bills.sort(Comparator.comparing(PeopleDtos.EventBillDto::date, Comparator.nullsLast(Comparator.reverseOrder())));

        BigDecimal total = r.counted.stream().map(r::amount).reduce(zero, BigDecimal::add);
        BigDecimal yourShare = r.counted.stream().map(r::yourShare).reduce(zero, BigDecimal::add);
        BigDecimal owedToYou = persons.stream().map(PeopleDtos.EventPersonDto::owedToYou).reduce(zero, BigDecimal::add);
        BigDecimal youOwe = zero;
        PeopleDtos.EventOffice officeDto = office == null ? null : new PeopleDtos.EventOffice(office[0], office[1], office[2]);
        return new PeopleDtos.EventDto(e.getId(), e.getName(), e.getStartDate(), e.getEndDate(), e.getStatus(),
                new PeopleDtos.EventFigures(total, total, yourShare, owedToYou, youOwe, owedToYou.subtract(youOwe), officeDto),
                persons, bills);
    }

    private static void add(Map<String, BigDecimal[]> byPerson, String key, BigDecimal theirPart, BigDecimal paid,
                            BigDecimal letGo, BigDecimal owed) {
        BigDecimal[] v = byPerson.computeIfAbsent(key, k -> new BigDecimal[]{BigDecimal.ZERO, BigDecimal.ZERO,
                BigDecimal.ZERO, BigDecimal.ZERO});
        v[0] = v[0].add(theirPart);
        v[1] = v[1].add(paid);
        v[2] = v[2].add(letGo);
        v[3] = v[3].add(owed);
    }
}
