package com.finora.service;

import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.entity.TransactionRelationship;
import com.finora.observability.jobs.BackgroundJobReport;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRelationshipRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Collectors;

/**
 * One-time: judges again the refund links made before a link needed evidence ({@link RefundEvidence}).
 * The matching pass skips a credit that is already linked, so those links would otherwise stand for
 * good, including the ones that rest on the word "refund" alone.
 *
 * <p>For one customer at a time, in one transaction: the old links are taken away, the ordinary
 * matching pass runs, and what it concludes is compared with what was there. A link the pass makes
 * carries its evidence and an old one carries none, so a finished customer is never found again.
 *
 * <p>{@code REFUND_LINK_RECHECK} decides: {@code off} (the default), {@code trial}, which does all of
 * it and then rolls back, or {@code apply}. It runs once per start of the server, so changing the
 * setting, which restarts it, runs it again. Remove this class once the links are settled.
 */
@Component
public class RefundLinkRecheckJob {

    enum Mode { OFF, TRIAL, APPLY }

    /**
     * @param stayed               links the rule makes to the same purchase
     * @param newlyLinked          credits with no link before, for which an old link had left no room
     * @param biggestMonthPercent  the largest change in one month's spending, against that month before
     * @param biggestCategoryPercent the largest change in one category, against the whole month before
     * @param skippedBecause       why nothing is saved for this customer, or null
     */
    record Result(int stayed, int moved, int removed, int newlyLinked, int monthsChanged,
                  int biggestMonthPercent, int biggestCategoryPercent, String skippedBecause) {}

    private static final Logger log = LoggerFactory.getLogger(RefundLinkRecheckJob.class);

    private static final Set<Transaction.ReconciliationStatus> LINKED =
            Set.of(Transaction.ReconciliationStatus.REFUND, Transaction.ReconciliationStatus.REVERSAL);
    private static final Set<TransactionRelationship.RelationshipType> REFUND_EDGES = Set.of(
            TransactionRelationship.RelationshipType.REFUND, TransactionRelationship.RelationshipType.REVERSAL);

    /** The month's own total among its categories; no category name is blank. */
    private static final String WHOLE_MONTH = "";

    private final Mode mode;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactionTemplate;
    private final UserRepository users;
    private final AccountRepository accounts;
    private final StatementImportRepository statements;
    private final TransactionRepository transactions;
    private final TransactionRelationshipRepository edges;
    private final ReconciliationService reconciliation;
    private final ReportService reports;
    private final AuditService audit;
    private final AtomicBoolean ran = new AtomicBoolean();

    public RefundLinkRecheckJob(@Value("${app.refund-link-recheck.mode:off}") String mode, JdbcTemplate jdbc,
                                TransactionTemplate transactionTemplate, UserRepository users, AccountRepository accounts,
                                StatementImportRepository statements, TransactionRepository transactions,
                                TransactionRelationshipRepository edges, ReconciliationService reconciliation,
                                ReportService reports, AuditService audit) {
        this.mode = modeOf(mode);
        this.jdbc = jdbc;
        this.transactionTemplate = transactionTemplate;
        this.users = users;
        this.accounts = accounts;
        this.statements = statements;
        this.transactions = transactions;
        this.edges = edges;
        this.reconciliation = reconciliation;
        this.reports = reports;
        this.audit = audit;
    }

    /** Anything but the two exact words is off: a typing mistake must not change customers' figures. */
    private static Mode modeOf(String setting) {
        String word = setting == null ? "" : setting.trim().toLowerCase(Locale.ROOT);
        return switch (word) {
            case "trial" -> Mode.TRIAL;
            case "apply" -> Mode.APPLY;
            default -> Mode.OFF;
        };
    }

    @Scheduled(fixedDelayString = "${app.refund-link-recheck.interval-ms:3600000}",
            initialDelayString = "${app.refund-link-recheck.initial-delay-ms:240000}")
    public void scheduledRun() {
        if (mode == Mode.OFF) {
            BackgroundJobReport.switchedOff();
            return;
        }
        if (!ran.compareAndSet(false, true)) return;
        int customer = 0;
        for (UUID userId : customersWithOldLinks()) {
            customer++;
            try {
                Optional<Result> result = recheck(userId, mode);
                if (result.isPresent()) report(customer, result.get());
            } catch (RuntimeException e) {
                BackgroundJobReport.itemFailed(e);
                // The kind of failure only: a database message can quote the row it refused.
                log.error("Refund link recheck ({}): customer {} failed and is unchanged: {}", mode, customer,
                        e.getClass().getSimpleName());
            }
        }
        log.info("Refund link recheck ({}): finished, {} customer(s) looked at.", mode, customer);
    }

    /** Counts and percentages only, and no id: these are customers' figures. */
    private void report(int customer, Result r) {
        log.info("Refund link recheck ({}): customer {}: {} stay, {} move, {} removed, {} newly linked; {} month(s) change, "
                        + "largest month change {}%, largest category change {}% of its month. {}",
                mode, customer, r.stayed(), r.moved(), r.removed(), r.newlyLinked(), r.monthsChanged(),
                r.biggestMonthPercent(), r.biggestCategoryPercent(),
                r.skippedBecause() != null ? "Skipped: " + r.skippedBecause() + "."
                        : mode == Mode.TRIAL ? "Nothing saved." : "Saved.");
    }

    List<UUID> customersWithOldLinks() {
        return jdbc.queryForList("""
                SELECT DISTINCT t.user_id
                FROM transactions t
                JOIN accounts a ON a.id = t.account_id AND a.deleted_at IS NULL
                JOIN users u ON u.id = t.user_id AND u.deleted_at IS NULL
                WHERE t.deleted_at IS NULL
                  AND t.refund_of_transaction_id IS NOT NULL
                  AND t.reconciliation_status IN ('REFUND', 'REVERSAL')
                  AND t.reconciliation_explanation -> 'reason' ->> 'evidence' IS NULL
                ORDER BY t.user_id
                """, UUID.class);
    }

    /** Empty when this customer has no old link that may be judged again. */
    Optional<Result> recheck(UUID userId, Mode mode) {
        return Optional.ofNullable(transactionTemplate.execute(tx -> {
            // First, so no import, edit or refund answer of this customer runs between the two readings.
            users.lockAgainstReconciliation(userId);
            List<Transaction> rows = liveRows(userId);
            List<Transaction> old = oldLinks(userId, rows);
            if (old.isEmpty()) return null;

            Map<UUID, State> before = statesOf(rows);
            Set<String> otherLinksBefore = linksThatAreNotRefunds(userId);
            Map<YearMonth, Map<String, BigDecimal>> spendingBefore = spending(userId, rows);

            release(old);
            reconciliation.reconcileForUser(userId);
            transactions.flush();

            List<Transaction> rowsAfter = liveRows(userId);
            Map<UUID, State> after = statesOf(rowsAfter);
            boolean onlyRefundLinksChanged = onlyRefundLinksChanged(before, after)
                    && otherLinksBefore.equals(linksThatAreNotRefunds(userId));
            Result result = compare(before, after, old, spendingBefore, spending(userId, rowsAfter),
                    onlyRefundLinksChanged ? null : "other payments would change");

            if (mode == Mode.APPLY && onlyRefundLinksChanged) {
                recordChanges(userId, before, after);
            } else {
                tx.setRollbackOnly();
            }
            return result;
        }));
    }

    /** The rows the matching pass reads: a deleted account's are not among them. */
    private List<Transaction> liveRows(UUID userId) {
        List<UUID> accountIds = accounts.findByUserId(userId).stream().map(Account::getId).toList();
        return accountIds.isEmpty() ? List.of() : transactions.findByUserIdAndAccountIdIn(userId, accountIds);
    }

    /** Links the pass made with no evidence. Not one the customer confirmed, nor one on a statement that
     *  was replaced: the pass leaves those rows out, so the link would go and never be judged. */
    private List<Transaction> oldLinks(UUID userId, List<Transaction> rows) {
        Set<UUID> replaced = new HashSet<>(statements.findSupersededIdsByUserId(userId));
        List<Transaction> old = rows.stream()
                .filter(t -> t.getRefundOfTransactionId() != null && LINKED.contains(t.getReconciliationStatus()))
                .filter(t -> !hasEvidence(t))
                .filter(t -> t.getStatementImportId() == null || !replaced.contains(t.getStatementImportId()))
                .toList();
        if (old.isEmpty()) return old;
        Set<UUID> confirmed = refundEdgesFrom(old).stream()
                .filter(e -> e.getStatus() == TransactionRelationship.Status.USER_CONFIRMED)
                .map(TransactionRelationship::getFromTransactionId).collect(Collectors.toSet());
        return old.stream().filter(t -> !confirmed.contains(t.getId())).toList();
    }

    private static boolean hasEvidence(Transaction t) {
        return t.getReconciliationExplanation() != null
                && t.getReconciliationExplanation().get("reason") instanceof Map<?, ?> reason
                && reason.get("evidence") != null;
    }

    private List<TransactionRelationship> refundEdgesFrom(List<Transaction> credits) {
        Set<UUID> ids = credits.stream().map(Transaction::getId).collect(Collectors.toSet());
        return edges.findByEitherSideIn(List.copyOf(ids)).stream()
                .filter(e -> ids.contains(e.getFromTransactionId()) && REFUND_EDGES.contains(e.getRelationshipType()))
                .toList();
    }

    /** The recorded links go too, not only the pointers: the pass writes no new record for a pair that
     *  still has one. A pair the customer turned down keeps its record. */
    private void release(List<Transaction> old) {
        edges.deleteAll(refundEdgesFrom(old).stream()
                .filter(e -> e.getStatus() != TransactionRelationship.Status.REJECTED).toList());
        for (Transaction credit : old) {
            credit.setRefundOfTransactionId(null);
            credit.setReconciliationStatus(Transaction.ReconciliationStatus.OK);
            credit.setReconciliationExplanation(null);
        }
        transactions.saveAll(old);
        transactions.flush();
    }

    /** What of a row the matching pass can change, copied: the entities themselves are changed in place. */
    private record State(Transaction.ReconciliationStatus status, UUID purchaseId, boolean transfer, UUID transferPairId,
                         UUID duplicateOf, UUID categoryId, boolean needsReview, YearMonth month) {

        /** Everything a refund link does not touch. */
        State withoutRefundLink() {
            return new State(LINKED.contains(status) ? Transaction.ReconciliationStatus.OK : status, null, transfer,
                    transferPairId, duplicateOf, categoryId, needsReview, month);
        }
    }

    private static Map<UUID, State> statesOf(List<Transaction> rows) {
        Map<UUID, State> states = new LinkedHashMap<>();
        for (Transaction t : rows) {
            states.put(t.getId(), new State(t.getReconciliationStatus(), t.getRefundOfTransactionId(), t.isTransfer(),
                    t.getTransferPairId(), t.getIsDuplicateOf(), t.getCategoryId(), t.isNeedsCategoryReview(),
                    YearMonth.from(t.getTxnDate())));
        }
        return states;
    }

    private static boolean onlyRefundLinksChanged(Map<UUID, State> before, Map<UUID, State> after) {
        return before.keySet().equals(after.keySet()) && before.entrySet().stream()
                .allMatch(e -> e.getValue().withoutRefundLink().equals(after.get(e.getKey()).withoutRefundLink()));
    }

    private Set<String> linksThatAreNotRefunds(UUID userId) {
        return edges.findByUserIdOrderByCreatedAtAsc(userId).stream()
                .filter(e -> !REFUND_EDGES.contains(e.getRelationshipType()))
                .map(e -> e.getFromTransactionId() + " " + e.getToTransactionId() + " " + e.getRelationshipType() + " " + e.getStatus())
                .collect(Collectors.toSet());
    }

    private Map<YearMonth, Map<String, BigDecimal>> spending(UUID userId, List<Transaction> rows) {
        LocalDate first = rows.stream().map(Transaction::getTxnDate).min(Comparator.naturalOrder()).orElseThrow();
        LocalDate last = rows.stream().map(Transaction::getTxnDate).max(Comparator.naturalOrder()).orElseThrow();
        Map<YearMonth, Map<String, BigDecimal>> months = new LinkedHashMap<>();
        for (ReportService.MonthSpend m : reports.spendByMonth(userId, YearMonth.from(first), YearMonth.from(last))) {
            Map<String, BigDecimal> month = new HashMap<>();
            for (ReportService.CategoryLine c : m.categories()) month.merge(c.category(), c.amount(), BigDecimal::add);
            month.put(WHOLE_MONTH, m.spending());
            months.put(m.month(), month);
        }
        return months;
    }

    private static Result compare(Map<UUID, State> before, Map<UUID, State> after, List<Transaction> old,
                                  Map<YearMonth, Map<String, BigDecimal>> spendingBefore,
                                  Map<YearMonth, Map<String, BigDecimal>> spendingAfter, String skippedBecause) {
        Set<UUID> oldIds = old.stream().map(Transaction::getId).collect(Collectors.toSet());
        int stayed = 0, moved = 0, removed = 0, newlyLinked = 0;
        for (Map.Entry<UUID, State> e : before.entrySet()) {
            UUID was = e.getValue().purchaseId();
            UUID is = after.containsKey(e.getKey()) ? after.get(e.getKey()).purchaseId() : null;
            if (oldIds.contains(e.getKey())) {
                if (is == null) removed++;
                else if (is.equals(was)) stayed++;
                else moved++;
            } else if (was == null && is != null) {
                newlyLinked++;
            }
        }
        int months = 0, biggestMonth = 0, biggestCategory = 0;
        for (Map.Entry<YearMonth, Map<String, BigDecimal>> e : spendingBefore.entrySet()) {
            Map<String, BigDecimal> was = e.getValue();
            Map<String, BigDecimal> is = spendingAfter.getOrDefault(e.getKey(), Map.of());
            BigDecimal monthWas = was.get(WHOLE_MONTH);
            Set<String> names = new HashSet<>(was.keySet());
            names.addAll(is.keySet());
            boolean changed = false;
            for (String name : names) {
                BigDecimal change = is.getOrDefault(name, BigDecimal.ZERO).subtract(was.getOrDefault(name, BigDecimal.ZERO)).abs();
                if (change.signum() == 0) continue;
                changed = true;
                int percent = percent(change, monthWas);
                if (name.equals(WHOLE_MONTH)) biggestMonth = Math.max(biggestMonth, percent);
                else biggestCategory = Math.max(biggestCategory, percent);
            }
            if (changed) months++;
        }
        return new Result(stayed, moved, removed, newlyLinked, months, biggestMonth, biggestCategory, skippedBecause);
    }

    /** One row per credit whose link changed, with enough in it to put the old link back. */
    private void recordChanges(UUID userId, Map<UUID, State> before, Map<UUID, State> after) {
        before.forEach((creditId, was) -> {
            State is = after.get(creditId);
            if (Objects.equals(was.purchaseId(), is.purchaseId())) return;
            Map<String, Object> change = new HashMap<>();
            change.put("previousPurchaseId", was.purchaseId() == null ? null : was.purchaseId().toString());
            change.put("previousStatus", was.status().name());
            change.put("purchaseId", is.purchaseId() == null ? null : is.purchaseId().toString());
            audit.record(userId, "REFUND_LINK_RECHECKED", "Transaction", creditId, change);
        });
    }

    /** Rounded up, so a change too small for a whole percent does not read as none. */
    static int percent(BigDecimal change, BigDecimal of) {
        if (change.signum() == 0) return 0;
        if (of.signum() <= 0) return 100;
        return change.multiply(BigDecimal.valueOf(100)).divide(of, 0, RoundingMode.CEILING).intValue();
    }
}
