package com.finora.people;

import com.finora.entity.BillSplit;
import com.finora.entity.SplitPart;
import com.finora.entity.SplitRepeat;
import com.finora.entity.SplitRepeatPart;
import com.finora.entity.Transaction;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.AccountRepository;
import com.finora.repository.BillSplitRepository;
import com.finora.repository.LoanEntryRepository;
import com.finora.repository.SplitPartRepository;
import com.finora.repository.SplitRepeatPartRepository;
import com.finora.repository.SplitRepeatRepository;
import com.finora.repository.TransactionRepository;
import com.finora.util.CounterpartyIdentity;
import com.finora.util.PayeeJoins;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Lazy;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * "Repeat every month" on a split (people spec Part 7c). A repeat is copied from one bill's split; every
 * later bill that matches it -- same category, and the same payee (through payee joins), or the same
 * merchant when the payee key names no one; never by amount -- is split the same way the next time the
 * owner makes a request ({@link SplitRepeatInterceptor} calls {@link #apply}). The split it makes is a real one
 * ({@link BillSplitService#save}), so paying, letting go and undoing a part work as on any split.
 *
 * <p>Sid's decisions (2026-12-05): Equally and By parts re-divide the new bill; By amount keeps each
 * person's rupees, and a bill they no longer fit is not split but asked about (REPEAT_CHECK). Only bills
 * dated after the one the repeat was set on. A bill the user split by hand is left alone. Stopping keeps
 * the splits already made.
 *
 * <p>Every bill a repeat looked at is recorded in {@code split_repeat_bills}, so it is never looked at
 * twice: an undone split is not made again.
 */
@Service
public class SplitRepeatService {

    private static final Logger log = LoggerFactory.getLogger(SplitRepeatService.class);

    enum Outcome { SPLIT, HAND, DIDNT_FIT, REFUSED }

    private final SplitRepeatRepository repeats;
    private final SplitRepeatPartRepository repeatParts;
    private final BillSplitRepository splits;
    private final SplitPartRepository parts;
    private final LoanEntryRepository loanEntries;
    private final TransactionRepository transactions;
    private final AccountRepository accounts;
    private final PeopleService people;
    private final BillSplitService billSplits;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate ownTx;
    private final TransactionTemplate readTx;

    public SplitRepeatService(SplitRepeatRepository repeats, SplitRepeatPartRepository repeatParts, BillSplitRepository splits,
                              SplitPartRepository parts, LoanEntryRepository loanEntries, TransactionRepository transactions,
                              AccountRepository accounts, PeopleService people, @Lazy BillSplitService billSplits,
                              JdbcTemplate jdbc, PlatformTransactionManager txManager) {
        this.repeats = repeats;
        this.repeatParts = repeatParts;
        this.splits = splits;
        this.parts = parts;
        this.loanEntries = loanEntries;
        this.transactions = transactions;
        this.accounts = accounts;
        this.people = people;
        this.billSplits = billSplits;
        this.jdbc = jdbc;
        this.ownTx = new TransactionTemplate(txManager);
        this.ownTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        this.readTx = new TransactionTemplate(txManager);
        this.readTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        this.readTx.setReadOnly(true);
    }

    // ---- applying ----

    /** Splits every later bill each active repeat has not looked at yet. Each bill in its own transaction. */
    public void apply(UUID userId) {
        // Runs on every one of the owner's requests (SplitRepeatInterceptor): most users have no repeat,
        // and pay this one query.
        List<SplitRepeat> active = repeats.findActive(userId);
        if (active.isEmpty()) return;
        record Todo(UUID repeatId, UUID billId) {}
        List<Todo> todo = readTx.execute(tx -> {
            PayeeJoins joins = people.joins(userId);
            Set<UUID> liveAccounts = new HashSet<>();
            accounts.findByUserId(userId).forEach(a -> liveAccounts.add(a.getId()));
            List<Todo> out = new ArrayList<>();
            for (SplitRepeat r : active) {
                // Only this repeat's own candidates, never the whole category (a repeat on one Food payee
                // must not read every Food payment on every request): later, same payee or merchant, not
                // looked at yet. matches() still decides; this only narrows what it is shown.
                for (Transaction b : transactions.findAllById(candidates(userId, r, joins)).stream()
                        .filter(t -> liveAccounts.contains(t.getAccountId()))
                        .sorted(Comparator.comparing(Transaction::getTxnDate).thenComparing(Transaction::getId)).toList()) {
                    if (b.getTxnDate().isAfter(r.getFromDate()) && matches(r, b, joins)) out.add(new Todo(r.getId(), b.getId()));
                }
            }
            return out;
        });
        if (todo == null) return;
        for (Todo t : todo) {
            try {
                ownTx.executeWithoutResult(tx -> splitOne(userId, t.repeatId(), t.billId()));
            } catch (ApiException e) {
                // A refusal: not split, asked about. DIDNT_FIT when By amount's rupees came to more than the
                // bill (the question gives their total); REFUSED for any other reason (a typed-in person
                // with no name now, the bill already covered by shares), where a total would mislead.
                log.info("Repeat {} could not split bill {}: {}", t.repeatId(), t.billId(), e.getCode());
                Outcome outcome = e.getCode() == ErrorCode.PEOPLE_SPLIT_TOO_MUCH ? Outcome.DIDNT_FIT : Outcome.REFUSED;
                ownTx.executeWithoutResult(tx -> {
                    people.oneWriteAtATime(userId);
                    mark(t.repeatId(), userId, t.billId(), outcome, false);
                });
            } catch (org.springframework.dao.DataIntegrityViolationException e) {
                // Another read split it first: nothing to do.
                log.debug("Repeat {} bill {} already handled", t.repeatId(), t.billId());
            }
        }
    }

    private void splitOne(UUID userId, UUID repeatId, UUID billId) {
        people.oneWriteAtATime(userId);
        SplitRepeat r = repeats.findById(repeatId).orElse(null);
        if (r == null || !r.isActive() || lookedAt(repeatId).contains(billId)) return;
        Transaction bill = transactions.findById(billId).orElse(null);
        if (bill == null || !userId.equals(bill.getUserId())) return;
        // A bill with a loan answer on it can't be split: looked at again once that answer is undone.
        if (!loanEntries.findByUserIdAndTxnId(userId, billId).isEmpty()) return;
        if (splits.findByUserIdAndBillTxnId(userId, billId).isPresent()) {
            mark(repeatId, userId, billId, Outcome.HAND, false);
            return;
        }
        PayeeJoins joins = people.joins(userId);
        List<PeopleDtos.PartRequest> req = new ArrayList<>();
        List<SplitRepeatPart> template = repeatParts.findByRepeatIdOrderByPositionAsc(repeatId);
        for (SplitRepeatPart p : template) {
            req.add(new PeopleDtos.PartRequest(null, joins.mainOf(p.getPersonKey()), null,
                    r.getMode() == BillSplit.Mode.AMOUNT ? p.getAmount() : null,
                    r.getMode() == BillSplit.Mode.PARTS ? p.getParts() : null));
        }
        if (req.isEmpty()) throw new ApiException(ErrorCode.VALIDATION_ERROR);
        billSplits.save(userId, billId, new PeopleDtos.SplitRequest(r.getMode(), r.getUserParts(), req, null, r.isReimburse()));
        BillSplit split = splits.findByUserIdAndBillTxnId(userId, billId).orElseThrow();
        // Part 13: each person's due date, the same days after this bill. The parts were saved in the
        // template's order, so a part's position is its template's index.
        for (SplitPart made : parts.findBySplitIdOrderByPositionAsc(split.getId())) {
            Integer days = made.getPosition() < template.size() ? template.get(made.getPosition()).getDueDays() : null;
            if (days != null) {
                made.setDueDate(bill.getTxnDate().plusDays(days));
                parts.save(made);
            }
        }
        split.setRepeatId(repeatId);
        splits.saveAndFlush(split);
        mark(repeatId, userId, billId, Outcome.SPLIT, false);
    }

    /** The ids of bills that may match {@code r} and it has not looked at: a superset of what matches() takes. */
    private List<UUID> candidates(UUID userId, SplitRepeat r, PayeeJoins joins) {
        String sql = """
                SELECT t.id FROM transactions t
                WHERE t.user_id = ? AND t.category_id = ? AND t.txn_date > ? AND t.deleted_at IS NULL
                  AND %s
                  AND NOT EXISTS (SELECT 1 FROM split_repeat_bills b WHERE b.repeat_id = ? AND b.bill_txn_id = t.id)""";
        if (r.getBillPayeeKey() != null) {
            String[] keys = joins.keysOf(r.getBillPayeeKey()).toArray(String[]::new);
            return jdbc.queryForList(sql.formatted("t.counterparty_key = ANY (?)"), UUID.class,
                    userId, r.getBillCategoryId(), r.getFromDate(), keys, r.getId());
        }
        // Both cases, as equalsIgnoreCase compares both: the filter must never drop what matches() takes.
        return jdbc.queryForList(sql.formatted("(lower(t.merchant) = lower(?) OR upper(t.merchant) = upper(?))"), UUID.class,
                userId, r.getBillCategoryId(), r.getFromDate(), r.getBillMerchant(), r.getBillMerchant(), r.getId());
    }

    /** Same category, and the same payee, or the same merchant when the repeat has no payee. Never by amount. */
    static boolean matches(SplitRepeat r, Transaction b, PayeeJoins joins) {
        if (!PeopleLedger.isBill(b) || b.getIsDuplicateOf() != null) return false;
        if (!r.getBillCategoryId().equals(b.getCategoryId())) return false;
        return r.getBillPayeeKey() != null
                ? joins.same(r.getBillPayeeKey(), b.getCounterpartyKey())
                : b.getMerchant() != null && b.getMerchant().equalsIgnoreCase(r.getBillMerchant());
    }

    // ---- saving and stopping (inside BillSplitService.save, which holds the user's lock) ----

    /** Makes the repeat from this bill's saved split, or replaces the parts of the one it already belongs to. */
    void fromSplit(UUID userId, Transaction bill, BillSplit split) {
        PayeeJoins joins = people.joins(userId);
        if (bill.getCategoryId() == null) throw new ApiException(ErrorCode.PEOPLE_BILL_HAS_NO_CATEGORY);
        String payee = CounterpartyIdentity.identifiesOnePayee(bill.getCounterpartyKey()) ? joins.mainOf(bill.getCounterpartyKey()) : null;
        String merchant = payee == null && bill.getMerchant() != null && !bill.getMerchant().isBlank() ? bill.getMerchant() : null;
        if (payee == null && merchant == null) throw new ApiException(ErrorCode.PEOPLE_NOT_ONE_PAYEE);

        SplitRepeat r = repeatOf(userId, bill.getId(), split)
                .or(() -> repeats.findActive(userId).stream().filter(x -> matches(x, bill, joins)).findFirst())
                .orElse(null);
        if (r == null) {
            r = new SplitRepeat(userId, bill.getId(), bill.getCategoryId(), payee, merchant, bill.getTxnDate(),
                    split.getMode(), split.getUserParts());
            r.setReimburse(split.isReimburse());
            r = repeats.save(r);
        } else {
            r.setMode(split.getMode());
            r.setUserParts(split.getUserParts());
            r.setReimburse(split.isReimburse());
            r.touch();
            r = repeats.save(r);
            repeatParts.deleteByRepeatId(r.getId());
        }
        for (SplitPart p : parts.findBySplitIdOrderByPositionAsc(split.getId())) {
            SplitRepeatPart rp = new SplitRepeatPart(r.getId(), userId, joins.mainOf(p.getPersonKey()), p.getPosition(), p.getAmount(),
                    p.getParts());
            // Part 13: their due date, as the days after this bill, for every bill the repeat splits.
            if (p.getDueDate() != null) {
                rp.setDueDays((int) Math.max(0, java.time.temporal.ChronoUnit.DAYS.between(bill.getTxnDate(), p.getDueDate())));
            }
            repeatParts.save(rp);
        }
        split.setRepeatId(r.getId());
        splits.save(split);
        // mark() writes through JDBC: the repeat must be in the database first.
        repeats.flush();
        repeatParts.flush();
        splits.flush();
        mark(r.getId(), userId, bill.getId(), Outcome.SPLIT, true);
    }

    /** Stops the repeat this bill was set on or split by. The splits it made stay. */
    void stop(UUID userId, UUID billId, BillSplit split) {
        repeatOf(userId, billId, split).ifPresent(r -> {
            r.setRemovedAt(Instant.now());
            repeats.save(r);
        });
    }

    /** The active repeat this bill was set on, or the one that made its split. */
    Optional<SplitRepeat> repeatOf(UUID userId, UUID billId, BillSplit split) {
        return repeats.findActive(userId).stream()
                .filter(r -> r.getSourceBillTxnId().equals(billId) || (split != null && r.getId().equals(split.getRepeatId())))
                .findFirst();
    }

    /** A bill a repeat could not split: {@code partsTotal}, what its By amount parts add up to, when that
     *  is why (DIDNT_FIT); null when it was refused for another reason (REFUSED). */
    public record DidntFit(UUID billId, java.math.BigDecimal partsTotal) {}

    /** Bills of active repeats it could not split, and that have no split now (REPEAT_CHECK), oldest first. */
    public List<DidntFit> didntFit(UUID userId) {
        return jdbc.query("""
                SELECT b.bill_txn_id,
                       CASE WHEN b.outcome = 'DIDNT_FIT'
                            THEN (SELECT coalesce(sum(p.amount), 0) FROM split_repeat_parts p WHERE p.repeat_id = r.id) END AS total
                FROM split_repeat_bills b JOIN split_repeats r ON r.id = b.repeat_id
                WHERE b.user_id = ? AND b.outcome IN ('DIDNT_FIT', 'REFUSED') AND r.removed_at IS NULL
                  AND NOT EXISTS (SELECT 1 FROM bill_splits s WHERE s.bill_txn_id = b.bill_txn_id)
                ORDER BY b.created_at""",
                (rs, i) -> new DidntFit(rs.getObject(1, UUID.class), rs.getBigDecimal(2)), userId);
    }

    /**
     * Coming up (Part 7c): for each active repeat, the parts of its latest split not paid yet and not let go.
     * A month the repeat looked at and the user split by hand (it didn't fit, or was split before the repeat
     * got there) is that repeat's month too, so it counts as the latest.
     * Late once {@link PeopleSuggestions#PART_LATE_DAYS} days have passed since the bill.
     */
    public List<PeopleSuggestions.ExpectedPart> expectedParts(UUID userId, java.time.LocalDate today,
                                                              java.util.Map<UUID, String> categoryNames) {
        List<SplitRepeat> active = repeats.findActive(userId);
        if (active.isEmpty()) return List.of();
        List<PeopleSuggestions.ExpectedPart> out = new ArrayList<>();
        for (SplitRepeat r : active) {
            // An office reimbursement is Coming up as waiting (Part 12), never as someone's part.
            if (r.isReimburse()) continue;
            List<UUID> latest = jdbc.queryForList("""
                    SELECT s.bill_txn_id FROM bill_splits s JOIN transactions t ON t.id = s.bill_txn_id
                    WHERE s.user_id = ? AND t.deleted_at IS NULL
                      AND (s.repeat_id = ? OR EXISTS (SELECT 1 FROM split_repeat_bills b
                                                     WHERE b.repeat_id = ? AND b.bill_txn_id = s.bill_txn_id))
                    ORDER BY t.txn_date DESC, t.id DESC LIMIT 1""", UUID.class, userId, r.getId(), r.getId());
            if (latest.isEmpty()) continue;
            Transaction bill = transactions.findById(latest.get(0)).orElse(null);
            if (bill == null) continue;
            String billLabel = categoryNames.getOrDefault(bill.getCategoryId(), bill.getMerchant());
            boolean late = today.isAfter(bill.getTxnDate().plusDays(PeopleSuggestions.PART_LATE_DAYS));
            for (PeopleDtos.PartDto p : billSplits.split(userId, bill.getId()).parts()) {
                if (p.letGo() || p.left().signum() <= 0) continue;
                out.add(new PeopleSuggestions.ExpectedPart(p.partId(), bill.getId(), p.personKey(), p.label(), billLabel,
                        p.left(), bill.getTxnDate(), late));
            }
        }
        out.sort(Comparator.comparing(PeopleSuggestions.ExpectedPart::billDate).thenComparing(PeopleSuggestions.ExpectedPart::label));
        return out;
    }

    private Set<UUID> lookedAt(UUID repeatId) {
        return new HashSet<>(jdbc.queryForList("SELECT bill_txn_id FROM split_repeat_bills WHERE repeat_id = ?", UUID.class, repeatId));
    }

    /** Records that the repeat looked at the bill; {@code overwrite} when the user split it with the repeat on. */
    private void mark(UUID repeatId, UUID userId, UUID billId, Outcome outcome, boolean overwrite) {
        jdbc.update("INSERT INTO split_repeat_bills (repeat_id, user_id, bill_txn_id, outcome) VALUES (?, ?, ?, ?) ON CONFLICT "
                + (overwrite ? "(repeat_id, bill_txn_id) DO UPDATE SET outcome = EXCLUDED.outcome" : "DO NOTHING"),
                repeatId, userId, billId, outcome.name());
    }
}
