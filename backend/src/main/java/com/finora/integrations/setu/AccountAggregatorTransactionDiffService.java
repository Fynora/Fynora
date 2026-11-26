package com.finora.integrations.setu;

import com.finora.entity.Transaction;
import com.finora.repository.TransactionRepository;
import com.finora.service.AuditService;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * The three-way diff -- {new, changed, missing} -- that replaces Plan 2's
 * AccountAggregatorTransactionMapper.mapNew (retired; this class absorbed its insert-only logic and
 * fingerprint computation, since sync() no longer had any other caller for the old class once the
 * diff replaced it) for the sliding-window re-fetch path (Plan 6, Track B). See that plan's own
 * "Global Constraints": a changed or missing row NEVER has its own amount/narration/etc. mutated --
 * only pendingBankCorrection is set and an AuditLog row written. Round 3's decision (scope doc,
 * 2026-09-13) is "preserve, don't overwrite," and this class is the one place that guarantee has to
 * actually hold.
 *
 * <p>The identity ceiling from the design spec applies throughout: a row can only be detected as
 * "changed" or "missing" if it has a non-null externalTxnId. transactionFingerprint itself changes
 * the moment amount or narration does (see {@link #fingerprint}'s own doc comment), so it cannot
 * serve as the "same real-world transaction" signal a correction needs -- a row with no reliable
 * txnId degrades to "looks like a new or already-seen row," exactly today's behavior, not a
 * regression (round 3's "design around the assumption, flag the risk").
 */
@Component
public class AccountAggregatorTransactionDiffService {

    private static final String CREDIT = "CREDIT";
    private static final String DEBIT = "DEBIT";

    private final TransactionRepository transactionRepository;
    private final AuditService auditService;

    public AccountAggregatorTransactionDiffService(TransactionRepository transactionRepository,
                                                     AuditService auditService) {
        this.transactionRepository = transactionRepository;
        this.auditService = auditService;
    }

    public record DiffResult(List<Transaction> newTransactions, int changed, int missing) {}

    public DiffResult diff(UUID userId, UUID accountId, LocalDate from, LocalDate to,
                            List<SetuFiDataTransaction> fetched) {
        requireUsableAmounts(fetched);
        requireKnownTypes(fetched);
        List<Transaction> existing = transactionRepository.findByAccountIdAndSourceAndTxnDateBetween(
                accountId, Transaction.Source.ACCOUNT_AGGREGATOR, from, to);
        Map<String, Transaction> existingByTxnId = new HashMap<>();
        for (Transaction t : existing) {
            if (t.getExternalTxnId() != null) {
                existingByTxnId.put(t.getExternalTxnId(), t);
            }
        }

        List<Transaction> newTransactions = new ArrayList<>();
        Set<String> seenTxnIds = new HashSet<>();
        int changed = 0;

        for (SetuFiDataTransaction source : fetched) {
            if (source.txnId() != null) {
                seenTxnIds.add(source.txnId());
            }
            String fingerprint = fingerprint(accountId, source);

            Transaction matched = source.txnId() != null ? existingByTxnId.get(source.txnId()) : null;
            if (matched != null) {
                if (!fingerprint.equals(matched.getTransactionFingerprint())) {
                    matched.setPendingBankCorrection(true);
                    transactionRepository.save(matched);
                    auditService.record(userId, "ACCOUNT_AGGREGATOR_TRANSACTION_CORRECTED", "Transaction",
                            matched.getId(), Map.of(
                                    "previousAmount", matched.getAmount(),
                                    "newAmount", source.amount(),
                                    "previousNarration", matched.getDescription() == null ? "" : matched.getDescription(),
                                    "newNarration", source.narration() == null ? "" : source.narration()));
                    changed++;
                }
                // Identical values -- already seen, nothing to do. Matches mapNew's old skip.
                continue;
            }

            if (source.txnId() != null
                    && transactionRepository.existsByAccountIdAndExternalTxnId(accountId, source.txnId())) {
                continue; // Seen outside this window (e.g. re-fetch overlap) -- not this window's concern.
            }
            if (transactionRepository.existsByAccountIdAndTransactionFingerprint(accountId, fingerprint)) {
                continue; // No reliable txnId to detect a correction against -- the identity ceiling.
            }

            Transaction txn = new Transaction();
            txn.setUserId(userId);
            txn.setAccountId(accountId);
            txn.setSource(Transaction.Source.ACCOUNT_AGGREGATOR);
            txn.setExternalTxnId(source.txnId());
            txn.setTransactionFingerprint(fingerprint);
            txn.setTxnDate(source.transactionDate() != null ? source.transactionDate() : source.valueDate());
            txn.setAmount(source.amount());
            // requireKnownTypes has already refused anything but CREDIT or DEBIT.
            txn.setTxnType(CREDIT.equalsIgnoreCase(source.type())
                    ? Transaction.Type.INCOME : Transaction.Type.EXPENSE);
            txn.setDescription(source.narration());
            txn.setBalanceAfter(source.currentBalance());
            txn.setReferenceNumber(source.reference());
            newTransactions.add(txn);
        }

        int missing = 0;
        for (Transaction t : existing) {
            if (t.getExternalTxnId() == null) {
                continue; // No stable identity -- never flagged as missing, see the identity ceiling above.
            }
            // Known, accepted gap (flagged, not fixed): !isPendingBankCorrection() exists to avoid
            // re-auditing "still missing" on every subsequent sync while the row sits unacknowledged
            // -- but it also means a row already flagged for a CHANGED event that then separately
            // goes missing before the user reviews it never gets its own MISSING audit entry; the
            // boolean can't distinguish "pending for reason A" from "pending for reason B." Narrow
            // (both events have to land before one acknowledgment) and not silent to the user (the
            // badge still shows, just without the second event in its history) -- not fixed
            // speculatively here; would need tracking pending reason(s) plural, not a single flag.
            if (!seenTxnIds.contains(t.getExternalTxnId()) && !t.isPendingBankCorrection()) {
                t.setPendingBankCorrection(true);
                transactionRepository.save(t);
                auditService.record(userId, "ACCOUNT_AGGREGATOR_TRANSACTION_MISSING", "Transaction",
                        t.getId(), Map.of(
                                "amount", t.getAmount(),
                                "narration", t.getDescription() == null ? "" : t.getDescription(),
                                "txnDate", t.getTxnDate().toString()));
                missing++;
            }
        }

        return new DiffResult(newTransactions, changed, missing);
    }

    /**
     * Audit DB-02. Every amount in the fetch has to be a size: present and not negative. Direction
     * is {@code type}'s job, and the whole balance convention assumes it (see
     * TransactionService.requireAmountWithinBounds) -- an EXPENSE of -500 would add 500. What a bank
     * means by a negative figure is not ours to guess, so the fetch is refused as a whole and the
     * caller marks the sync FAILED, instead of importing the rows around the bad one.
     *
     * <p>Checked for every row before {@link #diff} touches anything: a bad row late in the list
     * must not leave earlier rows flagged and audited. Zero is allowed, as statement import allows
     * it (a waived fee). V336 holds the same line in the database.
     *
     * <p>The message names how many rows, never a figure -- it reaches logs.
     */
    private static void requireUsableAmounts(List<SetuFiDataTransaction> fetched) {
        long missing = fetched.stream().filter(t -> t.amount() == null).count();
        long negative = fetched.stream().filter(t -> t.amount() != null && t.amount().signum() < 0).count();
        if (missing > 0 || negative > 0) {
            throw new IllegalStateException("Bank-sync fetch refused: " + missing + " of " + fetched.size()
                    + " transactions have no amount and " + negative + " have a negative one.");
        }
    }

    /**
     * Every row's {@code type} has to be CREDIT or DEBIT, in any letter case -- the two values the
     * sync design expects Setu to send (docs/superpowers/plans/2026-09-13-account-aggregator-
     * transaction-sync.md, Task 2). Anything else (missing, blank, a value we have never seen)
     * used to fall through to EXPENSE, putting a debit the bank never reported into the customer's
     * records and moving their balance the wrong way. Which values real banks send through Setu is
     * not established (see SetuFiDataTransaction), so a type we don't know is not guessed at: the
     * fetch is refused as a whole, the same way and for the same reasons as
     * {@link #requireUsableAmounts}, and checked before anything is touched so an unknown row can't
     * flag an existing transaction as corrected either.
     *
     * <p>The message names how many rows, never the values -- they reach logs.
     */
    private static void requireKnownTypes(List<SetuFiDataTransaction> fetched) {
        long unknown = fetched.stream()
                .filter(t -> !CREDIT.equalsIgnoreCase(t.type()) && !DEBIT.equalsIgnoreCase(t.type()))
                .count();
        if (unknown > 0) {
            throw new IllegalStateException("Bank-sync fetch refused: " + unknown + " of " + fetched.size()
                    + " transactions have a type that is neither CREDIT nor DEBIT.");
        }
    }

    /** hash(accountId, amount, direction, valueDate, normalize(narration)) -- carried over verbatim
     *  from the retired AccountAggregatorTransactionMapper (Plan 2) when this class absorbed its
     *  insert-only logic; this is a live production dedup/identity key, not free to change.
     *  Deliberately excludes txnId and reference: both are the least reliable fields across FIPs
     *  per the design spec, and including an unreliable field in the fallback that exists
     *  specifically to cover for that field's unreliability would defeat the point. */
    private static String fingerprint(UUID accountId, SetuFiDataTransaction source) {
        String normalizedNarration = source.narration() == null ? "" :
                source.narration().toLowerCase(Locale.ROOT).replaceAll("\\s+", " ").trim();
        String raw = String.join("|",
                accountId.toString(),
                source.amount().stripTrailingZeros().toPlainString(),
                source.type() == null ? "" : source.type().toUpperCase(Locale.ROOT),
                String.valueOf(source.valueDate()),
                normalizedNarration);
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(raw.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 must be available on every supported JVM", e);
        }
    }
}
