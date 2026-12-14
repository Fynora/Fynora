package com.finora.people;

import com.finora.entity.Transaction;
import com.finora.service.RefundNetting;
import com.finora.service.ReportableDates;
import com.finora.service.TransactionGraphService;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * The one place a report gets its rows and its netting, so a share or a loan the user confirmed
 * (PeopleLedger) reaches every figure the same way: Dashboard, Reports, Analytics, Insights and
 * Budgets. ReportRowsGuardTest fails the build for a caller that goes around it.
 *
 * <p>It is also where a row dated in the future is left out (see {@link ReportableDates}), and
 * {@link #latestDate} is the same date for the newest-date queries a screen makes alongside it.
 */
@Component
public class ReportRows {

    private final TransactionGraphService transactionGraphService;
    private final PeopleLedgerService peopleLedgerService;
    private final ReportableDates reportableDates;

    public ReportRows(TransactionGraphService transactionGraphService, PeopleLedgerService peopleLedgerService,
                      ReportableDates reportableDates) {
        this.transactionGraphService = transactionGraphService;
        this.peopleLedgerService = peopleLedgerService;
        this.reportableDates = reportableDates;
    }

    /** Whose payment each chosen one is (Part 5), to name it in "With people"; setter-injected so the
     *  tests that build this by hand need no change. Unset names every payment by its bank line. */
    private com.finora.repository.PaymentPersonRepository paymentPeople;

    @org.springframework.beans.factory.annotation.Autowired
    public void setPaymentPeople(com.finora.repository.PaymentPersonRepository paymentPeople) {
        this.paymentPeople = paymentPeople;
    }

    /** The rows and netting as before shares and loans existed -- the default a service built by hand
     *  in a unit test holds until Spring injects the real one. */
    public static ReportRows withoutPeople(TransactionGraphService transactionGraphService) {
        return new ReportRows(transactionGraphService, null, ReportableDates.withDefaultZone());
    }

    private PeopleLedger ledger(UUID userId) {
        return peopleLedgerService == null ? PeopleLedger.EMPTY : peopleLedgerService.forUser(userId);
    }

    /** The latest transaction date any figure counts for this user: see {@link ReportableDates}. */
    public LocalDate latestDate(UUID userId) {
        return reportableDates.latestFor(userId);
    }

    /**
     * The dates a caller's rows cover, so the spending the People ledger makes (Part 16, D5: the user's part
     * of a bill a friend paid, once covered) is added for the same dates. Every caller says which: a row a
     * query did not fetch for a date range must not be added past it. {@link #ALL}: every date (the caller
     * read every row). {@link #NONE}: add nothing (a reader that is not a spending figure, as a trip).
     */
    public record Window(LocalDate from, LocalDate to, boolean ledgerRows) {
        public static final Window ALL = new Window(null, null, true);
        public static final Window NONE = new Window(null, null, false);

        /** {@code from} to {@code to}, both included. */
        public static Window of(LocalDate from, LocalDate to) { return new Window(from, to, true); }

        boolean holds(LocalDate d) {
            return ledgerRows && d != null && (from == null || !d.isBefore(from)) && (to == null || !d.isAfter(to));
        }
    }

    /** {@link RefundNetting#reportable(Collection, Set)}, also leaving out every credit linked as a
     *  share, every lent or repaid-a-borrowing payment not let go, and every row dated after
     *  {@link #latestDate} -- plus, for {@code window}, the spending the People ledger makes, which no
     *  bank row carries (see {@link Transaction#madeByLedger}). */
    public List<Transaction> reportable(UUID userId, Collection<Transaction> rows, Window window) {
        return reportable(userId, ledger(userId), rows, window);
    }

    private List<Transaction> reportable(UUID userId, PeopleLedger ledger, Collection<Transaction> rows, Window window) {
        LocalDate latest = latestDate(userId);
        // Rows already through here keep only their bank rows: the ledger's are added once, below.
        List<Transaction> dated = rows.stream()
                .filter(t -> !t.isMadeByLedger() && !ReportableDates.isAfter(t.getTxnDate(), latest)).toList();
        Set<UUID> excluded = new HashSet<>(transactionGraphService.ccPaymentFromTransactionIds(dated));
        excluded.addAll(ledger.droppedIds());
        List<Transaction> out = RefundNetting.reportable(dated, excluded);
        List<Transaction> made = ledgerRows(userId, ledger, window, latest);
        if (made.isEmpty()) return out;
        List<Transaction> all = new java.util.ArrayList<>(out);
        all.addAll(made);
        return all;
    }

    /** Part 16 (D5): each covered part of a friend-paid bill in {@code window}, as a report row. Its id is
     *  the same on every read, so a screen that keys on it stays steady. */
    private static List<Transaction> ledgerRows(UUID userId, PeopleLedger ledger, Window window, LocalDate latest) {
        if (!window.ledgerRows() || ledger.friendSpending().isEmpty()) return List.of();
        List<Transaction> out = new java.util.ArrayList<>();
        for (PeopleLedger.FriendSpend s : ledger.friendSpending()) {
            if (!window.holds(s.date()) || ReportableDates.isAfter(s.date(), latest)) continue;
            PeopleLedger.OtherBillView bill = ledger.otherBill(s.otherBillId());
            UUID id = UUID.nameUUIDFromBytes(("friend-spend:" + s.otherBillId() + ":" + s.via() + ":" + s.sourceId()
                    + ":" + s.date()).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            out.add(Transaction.madeByLedger(id, userId, s.date(), s.amount(), s.categoryId(),
                    bill == null ? null : bill.payerKey(), bill == null ? null : bill.note()));
        }
        return out;
    }

    /** The months ({@code yyyy-MM}) holding spending the People ledger made (Part 16), none in the future:
     *  a month with only that still has a report. */
    public Set<String> monthsWithLedgerSpending(UUID userId) {
        PeopleLedger ledger = ledger(userId);
        if (ledger.friendSpending().isEmpty()) return Set.of();
        LocalDate latest = latestDate(userId);
        Set<String> out = new java.util.TreeSet<>();
        for (PeopleLedger.FriendSpend s : ledger.friendSpending()) {
            if (!ReportableDates.isAfter(s.date(), latest)) out.add(java.time.YearMonth.from(s.date()).toString());
        }
        return out;
    }

    /** The newest month ({@code yyyy-MM}) holding a payment out that the user answered as money with
     *  people (lent, or paying back what they borrowed), so it is in no figure; {@code null} if none.
     *  A user whose every expense is such an answer still has a month to show, a quiet one. */
    public String latestMonthWithPeopleAnswers(UUID userId, Collection<Transaction> rows) {
        Set<UUID> dropped = ledger(userId).droppedIds();
        if (dropped.isEmpty()) return null;
        return notInTheFuture(userId, rows).stream()
                .filter(t -> t.getTxnType() == Transaction.Type.EXPENSE && dropped.contains(t.getId()))
                .map(t -> java.time.YearMonth.from(t.getTxnDate()).toString())
                .max(String::compareTo).orElse(null);
    }

    /** {@link RefundNetting#from} over {@code refundSource}, with the shares netted off their bills and
     *  what credits paid of office reimbursements off those credits (people spec Part 12). A
     *  refund dated in the future offsets nothing yet: it is left out like any other such row. */
    public RefundNetting netting(UUID userId, Collection<Transaction> refundSource) {
        return netting(userId, ledger(userId), refundSource);
    }

    private RefundNetting netting(UUID userId, PeopleLedger ledger, Collection<Transaction> refundSource) {
        return RefundNetting.from(notInTheFuture(userId, refundSource)).withShares(ledger.sharedByBillId())
                .withIncomeTaken(ledger.incomeTakenByCredit());
    }

    /**
     * "With people" for {@code month} (people spec Part 14) over the month's rows, or null when nothing
     * in it involves people. Rows dated after {@link #latestDate} are left out, as from every figure.
     *
     * @param rowsOfKeys every row of the given payee keys, to name a person cash was settled with
     */
    public com.finora.dto.ReportDto.WithPeople withPeople(UUID userId, Collection<Transaction> monthRows,
                                                          java.time.YearMonth month, java.util.Map<String, String> names,
                                                          java.util.function.Function<Collection<String>, List<Transaction>> rowsOfKeys) {
        return withPeople(userId, ledger(userId), monthRows, month, names, rowsOfKeys);
    }

    private com.finora.dto.ReportDto.WithPeople withPeople(UUID userId, PeopleLedger ledger, Collection<Transaction> monthRows,
                                                           java.time.YearMonth month, java.util.Map<String, String> names,
                                                           java.util.function.Function<Collection<String>, List<Transaction>> rowsOfKeys) {
        if (peopleLedgerService == null) return null;
        // A card-bill payment is in no figure (see reportable), so it is in no line either.
        List<Transaction> dated = notInTheFuture(userId, monthRows);
        Set<UUID> cardBills = transactionGraphService.ccPaymentFromTransactionIds(dated);
        List<Transaction> counted = dated.stream().filter(t -> !cardBills.contains(t.getId())).toList();
        Map<UUID, String> chosen = new java.util.HashMap<>();
        // Read as the joined person, as every People reader reads a key.
        com.finora.util.PayeeJoins joins = ledger.joins();
        if (paymentPeople != null) paymentPeople.findByUserId(userId).forEach(p -> chosen.put(p.getTxnId(), joins.mainOf(p.getPersonKey())));
        return WithPeopleSection.of(ledger, counted, month, names, rowsOfKeys, chosen);
    }

    /** One user's rows and netting read from one ledger, built once: for a screen that asks for several. */
    public ForUser forUser(UUID userId) {
        return new ForUser(userId, ledger(userId));
    }

    /** {@link #reportable}, {@link #netting} and {@link #withPeople} for one user, sharing one ledger. */
    public final class ForUser {
        private final UUID userId;
        private final PeopleLedger ledger;

        private ForUser(UUID userId, PeopleLedger ledger) {
            this.userId = userId;
            this.ledger = ledger;
        }

        public List<Transaction> reportable(Collection<Transaction> rows, Window window) {
            return ReportRows.this.reportable(userId, ledger, rows, window);
        }

        /** The ledger these rows and this netting read (events, people spec Part 16). */
        public PeopleLedger ledger() { return ledger; }

        public RefundNetting netting(Collection<Transaction> refundSource) { return ReportRows.this.netting(userId, ledger, refundSource); }

        /** Refunds only, shares left on their bills: a trip's total is what was spent on it, friends' parts
         *  included (people spec Part 16). Never a spending figure -- {@link #netting} is that. */
        public RefundNetting refundsOnly(Collection<Transaction> refundSource) {
            return RefundNetting.from(notInTheFuture(userId, refundSource));
        }

        public com.finora.dto.ReportDto.WithPeople withPeople(Collection<Transaction> monthRows, java.time.YearMonth month,
                                                              java.util.Map<String, String> names,
                                                              java.util.function.Function<Collection<String>, List<Transaction>> rowsOfKeys) {
            return ReportRows.this.withPeople(userId, ledger, monthRows, month, names, rowsOfKeys);
        }
    }

    private List<Transaction> notInTheFuture(UUID userId, Collection<Transaction> rows) {
        LocalDate latest = latestDate(userId);
        return rows.stream().filter(t -> !ReportableDates.isAfter(t.getTxnDate(), latest)).toList();
    }
}
