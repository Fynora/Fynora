package com.finora.people;

import com.finora.entity.LoanEntry;
import com.finora.entity.PeoplePreference;
import com.finora.repository.LoanEntryRepository;
import com.finora.repository.PeoplePreferenceRepository;
import com.finora.repository.PersonSettingRepository;
import com.finora.repository.ShareLinkRepository;
import com.finora.repository.SplitRuleRepository;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * The five shared-payments tables (V281) as one unit for the account purge and the data export, so
 * neither has to know them one by one. DataExportServiceTest's purge-to-export guard matches
 * {@code peopleData.deleteByUserId} by name, so this call is held to an export entry like a repository's.
 */
@Component
public class PeopleData {

    public record ShareExport(UUID creditTransactionId, UUID billTransactionId, BigDecimal amount, Instant createdAt) {}
    public record SplitRuleExport(String senderKey, UUID billCategoryId, String billPayeeKey, String billMerchant,
                                  Instant createdAt, Instant removedAt) {}
    /** {@code cashFromUser}: on a CASH_SETTLED entry, whether the user paid them (true) or they paid the
     *  user (false). */
    public record LoanEntryExport(String personKey, UUID transactionId, LoanEntry.Direction direction,
                                  BigDecimal amount, Instant createdAt, boolean cashFromUser) {}
    public record PersonExport(String personKey, boolean family, String displayName, String relationship) {}
    /** "{@code payeeKey} is the same payee as {@code mainKey}" (payee joins, V346). */
    public record JoinExport(String payeeKey, String mainKey, String whoType, Instant createdAt) {}
    /** "Whose payment is this?" (V351): the person the user said an unclear payment was. */
    public record PaymentPersonExport(UUID transactionId, String personKey, Instant createdAt) {}

    /** Money that paid a split part (V353): {@code creditTransactionId} null for cash. */
    public record SplitPaymentExport(UUID creditTransactionId, BigDecimal amount, Instant createdAt) {}
    /** One person's part of a split (V353). */
    public record SplitPartExport(String personKey, int position, BigDecimal amount, Integer parts, Instant letGoAt,
                                  List<SplitPaymentExport> payments) {}
    /** A bill split among people (V353, people spec Part 7). */
    public record SplitExport(UUID billTransactionId, String mode, Integer userParts, Instant createdAt,
                              List<SplitPartExport> parts, boolean reimburse) {
        int rows() {
            return 1 + parts.size() + parts.stream().mapToInt(p -> p.payments().size()).sum();
        }
    }

    /** A bill a repeat looked at (V356): SPLIT, HAND, DIDNT_FIT or REFUSED. */
    public record RepeatBillExport(UUID billTransactionId, String outcome, Instant createdAt) {}
    /** One person's part of a repeat (V356). */
    public record RepeatPartExport(String personKey, int position, BigDecimal amount, Integer parts) {}
    /** "Repeat every month" on a split (V356, people spec Part 7c). */
    public record RepeatExport(UUID sourceBillTransactionId, UUID billCategoryId, String billPayeeKey, String billMerchant,
                               java.time.LocalDate fromDate, String mode, Integer userParts, Instant createdAt, Instant removedAt,
                               List<RepeatPartExport> parts, List<RepeatBillExport> billsLookedAt, boolean reimburse) {
        int rows() { return 1 + parts.size() + billsLookedAt.size(); }
    }
    /** An event (V376, people spec Part 16) and the payments in it. */
    public record EventExport(String name, java.time.LocalDate startDate, java.time.LocalDate endDate, String status,
                              Instant createdAt, List<UUID> billTransactionIds, List<OtherBillExport> otherBills) {
        int rows() { return 1 + billTransactionIds.size() + otherBills.stream().mapToInt(OtherBillExport::rows).sum(); }
    }
    /** A bill someone else paid, in an event (V377). A part with no {@code personKey} is the user's own. */
    public record OtherBillExport(String payerKey, java.time.LocalDate date, BigDecimal total, String note, UUID categoryId,
                                  String mode, Integer payerParts, Instant createdAt, List<OtherPartExport> parts) {
        int rows() { return 1 + parts.size(); }
    }
    public record OtherPartExport(String personKey, BigDecimal amount, Integer parts) {}
    /** shared_payments.json. */
    public record PeopleExport(List<ShareExport> shares, List<SplitRuleExport> splitRules,
                               List<LoanEntryExport> loanEntries, List<PersonExport> people, String ownUpiId,
                               List<JoinExport> joins, List<PaymentPersonExport> paymentPeople, List<SplitExport> splits,
                               List<RepeatExport> repeats, List<EventExport> events) {
        public static final PeopleExport EMPTY = new PeopleExport(List.of(), List.of(), List.of(), List.of(), null, List.of(),
                List.of(), List.of(), List.of(), List.of());

        /** The manifest's row count. */
        public int size() {
            return shares.size() + splitRules.size() + loanEntries.size() + people.size() + (ownUpiId == null ? 0 : 1)
                    + joins.size() + paymentPeople.size() + splits.stream().mapToInt(SplitExport::rows).sum()
                    + repeats.stream().mapToInt(RepeatExport::rows).sum()
                    + events.stream().mapToInt(EventExport::rows).sum();
        }
    }

    private final ShareLinkRepository shares;
    private final SplitRuleRepository splitRules;
    private final LoanEntryRepository loanEntries;
    private final PersonSettingRepository personSettings;
    private final PeoplePreferenceRepository preferences;
    private final com.finora.repository.PayeeJoinRepository joins;

    /** V351; setter-injected so the services and tests that build this by hand need no change. */
    private com.finora.repository.PaymentPersonRepository paymentPeople;

    @org.springframework.beans.factory.annotation.Autowired
    void setPaymentPeople(com.finora.repository.PaymentPersonRepository paymentPeople) {
        this.paymentPeople = paymentPeople;
    }

    /** V353; setter-injected for the same reason. */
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

    /** V356; setter-injected for the same reason. */
    private com.finora.repository.SplitRepeatRepository repeats;
    private com.finora.repository.SplitRepeatPartRepository repeatParts;
    private org.springframework.jdbc.core.JdbcTemplate jdbc;

    @org.springframework.beans.factory.annotation.Autowired
    void setRepeats(com.finora.repository.SplitRepeatRepository repeats, com.finora.repository.SplitRepeatPartRepository repeatParts,
                    org.springframework.jdbc.core.JdbcTemplate jdbc) {
        this.repeats = repeats;
        this.repeatParts = repeatParts;
        this.jdbc = jdbc;
    }

    /** V376; setter-injected for the same reason. */
    private com.finora.repository.EventRepository events;
    private com.finora.repository.EventBillRepository eventBills;
    private com.finora.repository.EventOtherBillRepository otherBills;
    private com.finora.repository.EventOtherBillPartRepository otherParts;

    @org.springframework.beans.factory.annotation.Autowired
    void setEvents(com.finora.repository.EventRepository events, com.finora.repository.EventBillRepository eventBills,
                   com.finora.repository.EventOtherBillRepository otherBills,
                   com.finora.repository.EventOtherBillPartRepository otherParts) {
        this.events = events;
        this.eventBills = eventBills;
        this.otherBills = otherBills;
        this.otherParts = otherParts;
    }

    public PeopleData(ShareLinkRepository shares, SplitRuleRepository splitRules, LoanEntryRepository loanEntries,
                            PersonSettingRepository personSettings, PeoplePreferenceRepository preferences,
                            com.finora.repository.PayeeJoinRepository joins) {
        this.joins = joins;
        this.shares = shares;
        this.splitRules = splitRules;
        this.loanEntries = loanEntries;
        this.personSettings = personSettings;
        this.preferences = preferences;
    }

    public void deleteByUserId(UUID userId) {
        shares.deleteByUserId(userId);
        splitRules.deleteByUserId(userId);
        loanEntries.deleteByUserId(userId);
        personSettings.deleteByUserId(userId);
        preferences.deleteByUserId(userId);
        joins.deleteByUserId(userId);
        if (paymentPeople != null) paymentPeople.deleteByUserId(userId);
        if (billSplits != null) {
            splitPayments.deleteByUserId(userId);
            splitParts.deleteByUserId(userId);
            billSplits.deleteByUserId(userId);
        }
        if (repeats != null) {
            repeats.deleteBillsByUserId(userId);
            repeatParts.deleteByUserId(userId);
            repeats.deleteByUserId(userId);
        }
        if (events != null) {
            otherParts.deleteByUserId(userId);
            otherBills.deleteByUserId(userId);
            eventBills.deleteByUserId(userId);
            events.deleteByUserId(userId);
        }
        // V368: which day a People push went out. Deleting an account anonymizes the user row instead
        // of deleting it, so the ON DELETE CASCADE on this table never fires; it has to be cleared here.
        if (jdbc != null) {
            jdbc.update("DELETE FROM people_push_days WHERE user_id = ?", userId);
        }
    }

    public PeopleExport exportFor(UUID userId) {
        return new PeopleExport(
                shares.findByUserId(userId).stream()
                        .map(s -> new ShareExport(s.getCreditTxnId(), s.getBillTxnId(), s.getAmount(), s.getCreatedAt())).toList(),
                splitRules.findByUserId(userId).stream()
                        .map(r -> new SplitRuleExport(r.getSenderKey(), r.getBillCategoryId(), r.getBillPayeeKey(),
                                r.getBillMerchant(), r.getCreatedAt(), r.getRemovedAt())).toList(),
                loanEntries.findByUserId(userId).stream()
                        .map(e -> new LoanEntryExport(e.getPersonKey(), e.getTxnId(), e.getDirection(), e.getAmount(),
                                e.getCreatedAt(), e.isCashFromUser())).toList(),
                personSettings.findByUserId(userId).stream()
                        .map(p -> new PersonExport(p.getPersonKey(), p.isFamily(), p.getDisplayName(), p.getRelationship())).toList(),
                preferences.findById(userId).map(PeoplePreference::getOwnUpiId).orElse(null),
                joins.findByUserId(userId).stream()
                        .map(j -> new JoinExport(j.getPayeeKey(), j.getMainKey(),
                                j.getWhoType() == null ? null : j.getWhoType().name(), j.getCreatedAt())).toList(),
                paymentPeople == null ? List.of() : paymentPeople.findByUserId(userId).stream()
                        .map(p -> new PaymentPersonExport(p.getTxnId(), p.getPersonKey(), p.getCreatedAt())).toList(),
                splitsOf(userId), repeatsOf(userId), eventsOf(userId));
    }

    private List<EventExport> eventsOf(UUID userId) {
        if (events == null) return List.of();
        java.util.Map<UUID, List<UUID>> billsByEvent = new java.util.HashMap<>();
        for (com.finora.entity.EventBill b : eventBills.findByUserId(userId)) {
            billsByEvent.computeIfAbsent(b.getEventId(), k -> new java.util.ArrayList<>()).add(b.getBillTxnId());
        }
        java.util.Map<UUID, List<OtherPartExport>> partsByBill = new java.util.HashMap<>();
        otherParts.findByUserId(userId).stream()
                .sorted(java.util.Comparator.comparingInt(com.finora.entity.EventOtherBillPart::getPosition))
                .forEach(p -> partsByBill.computeIfAbsent(p.getOtherBillId(), k -> new java.util.ArrayList<>())
                        .add(new OtherPartExport(p.getPersonKey(), p.getAmount(), p.getParts())));
        java.util.Map<UUID, List<OtherBillExport>> otherByEvent = new java.util.HashMap<>();
        for (com.finora.entity.EventOtherBill b : otherBills.findByUserId(userId)) {
            otherByEvent.computeIfAbsent(b.getEventId(), k -> new java.util.ArrayList<>()).add(new OtherBillExport(
                    b.getPayerKey(), b.getBillDate(), b.getTotal(), b.getNote(), b.getCategoryId(), b.getMode().name(),
                    b.getPayerParts(), b.getCreatedAt(), partsByBill.getOrDefault(b.getId(), List.of())));
        }
        return events.findByUserIdOrderByCreatedAtDesc(userId).stream().map(e -> new EventExport(e.getName(),
                e.getStartDate(), e.getEndDate(), e.getStatus().name(), e.getCreatedAt(),
                billsByEvent.getOrDefault(e.getId(), List.of()), otherByEvent.getOrDefault(e.getId(), List.of()))).toList();
    }

    private List<RepeatExport> repeatsOf(UUID userId) {
        if (repeats == null) return List.of();
        java.util.Map<UUID, List<com.finora.entity.SplitRepeatPart>> partsByRepeat = new java.util.HashMap<>();
        for (com.finora.entity.SplitRepeatPart p : repeatParts.findByUserId(userId)) {
            partsByRepeat.computeIfAbsent(p.getRepeatId(), k -> new java.util.ArrayList<>()).add(p);
        }
        java.util.Map<UUID, List<RepeatBillExport>> billsByRepeat = new java.util.HashMap<>();
        jdbc.query("SELECT repeat_id, bill_txn_id, outcome, created_at FROM split_repeat_bills WHERE user_id = ? ORDER BY created_at",
                rs -> {
                    billsByRepeat.computeIfAbsent(rs.getObject("repeat_id", UUID.class), k -> new java.util.ArrayList<>())
                            .add(new RepeatBillExport(rs.getObject("bill_txn_id", UUID.class), rs.getString("outcome"),
                                    rs.getObject("created_at", java.time.OffsetDateTime.class).toInstant()));
                }, userId);
        return repeats.findByUserId(userId).stream().map(r -> new RepeatExport(r.getSourceBillTxnId(), r.getBillCategoryId(),
                r.getBillPayeeKey(), r.getBillMerchant(), r.getFromDate(), r.getMode().name(), r.getUserParts(), r.getCreatedAt(),
                r.getRemovedAt(), partsByRepeat.getOrDefault(r.getId(), List.of()).stream()
                        .sorted(java.util.Comparator.comparingInt(com.finora.entity.SplitRepeatPart::getPosition))
                        .map(p -> new RepeatPartExport(p.getPersonKey(), p.getPosition(), p.getAmount(), p.getParts())).toList(),
                billsByRepeat.getOrDefault(r.getId(), List.of()), r.isReimburse())).toList();
    }

    private List<SplitExport> splitsOf(UUID userId) {
        if (billSplits == null) return List.of();
        java.util.Map<UUID, List<com.finora.entity.SplitPayment>> paysByPart = new java.util.HashMap<>();
        for (com.finora.entity.SplitPayment p : splitPayments.findByUserId(userId)) {
            paysByPart.computeIfAbsent(p.getPartId(), k -> new java.util.ArrayList<>()).add(p);
        }
        java.util.Map<UUID, List<com.finora.entity.SplitPart>> partsBySplit = new java.util.HashMap<>();
        for (com.finora.entity.SplitPart p : splitParts.findByUserId(userId)) {
            partsBySplit.computeIfAbsent(p.getSplitId(), k -> new java.util.ArrayList<>()).add(p);
        }
        return billSplits.findByUserId(userId).stream().map(s -> new SplitExport(s.getBillTxnId(), s.getMode().name(),
                s.getUserParts(), s.getCreatedAt(), partsBySplit.getOrDefault(s.getId(), List.of()).stream()
                        .sorted(java.util.Comparator.comparingInt(com.finora.entity.SplitPart::getPosition))
                        .map(p -> new SplitPartExport(p.getPersonKey(), p.getPosition(), p.getAmount(), p.getParts(), p.getLetGoAt(),
                                paysByPart.getOrDefault(p.getId(), List.of()).stream()
                                        .map(x -> new SplitPaymentExport(x.getCreditTxnId(), x.getAmount(), x.getCreatedAt())).toList()))
                        .toList(), s.isReimburse())).toList();
    }
}
