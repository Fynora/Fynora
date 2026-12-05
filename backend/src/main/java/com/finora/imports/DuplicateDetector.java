package com.finora.imports;

import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import com.finora.dto.ImportDto;
import java.util.Optional;

/**
 * Duplicate detection for the import pipeline. Two distinct checks live here:
 *  - staging-time: "does this row already look like something in the ledger" (flags a StagedRow
 *    for review, doesn't block anything)
 *  - confirm-time: "of what was just imported, how much did full reconciliation flag" (feeds the
 *    ConfirmResponse summary)
 *
 * Both are intentionally read-only from this class's point of view — actually marking a
 * transaction as a duplicate happens in ReconciliationService, which runs after import as its
 * own pass. This class only answers "does a duplicate-shaped row already exist," it never writes.
 */
@Component
public class DuplicateDetector {

    private final TransactionRepository transactionRepository;
    private final AccountRepository accountRepository;

    public DuplicateDetector(TransactionRepository transactionRepository, AccountRepository accountRepository) {
        this.transactionRepository = transactionRepository;
        this.accountRepository = accountRepository;
    }

    /**
     * An index for one staging pass, replacing the per-row query with one query per distinct date.
     *
     * <p>Recommendation 2 of the import pipeline profile: findMatch below cost 1.00 statements per
     * row, measured. A statement covers ~31 dates whatever its row count, so this is the difference
     * between 5,000 queries and 31 for a large statement.
     *
     * <p>Live account ids are derived once here, not once per date inside {@link DuplicateIndex} --
     * that class is already a cache scoped to the duration of one parse, so computing this once
     * per index is both correct and consistent with that design.
     */
    public DuplicateIndex indexFor(UUID userId) {
        List<UUID> liveAccountIds = accountRepository.findByUserId(userId).stream().map(Account::getId).toList();
        return new DuplicateIndex(transactionRepository, userId, liveAccountIds);
    }

    /**
     * Duplicate check at staging time can't be scoped to a target account yet — the account is
     * chosen/created after staging (see ImportDto.ConfirmRequest) — so this checks across every
     * LIVE account the user has, rather than one account. That's a feature, not a limitation: it
     * also catches "you already logged this under a different account by mistake." Excludes a
     * soft-deleted account's transactions, which the plain user-scoped query would otherwise keep
     * matching against forever (see {@code TransactionRepository.findByUserIdAndAccountIdIn}'s own
     * doc comment).
     */
    public boolean isLikelyDuplicate(UUID userId, LocalDate date, BigDecimal amount, String description) {
        return findMatch(userId, date, amount, description).isPresent();
    }

    /**
     * The same check, returning the EVIDENCE rather than a boolean (WI5).
     *
     * <p>A boolean is enough to filter and not enough to decide. Duplicate detection is decision
     * support now: the user is shown what the staged row appears to repeat -- the existing
     * transaction, its account, when it was imported -- and chooses. Returning only "yes it looks
     * like a duplicate" is what allowed a row to be dropped without anyone ever seeing what it was
     * supposedly a duplicate of.
     *
     * <p>Reports the FIRST match plus a count of how many there were. More than one is a
     * meaningful signal in itself: it usually means the user genuinely transacts this amount on
     * this date repeatedly (a daily commute fare, a split bill), which is precisely the case where
     * skipping is the wrong default.
     */
    public Optional<ImportDto.DuplicateMatch> findMatch(UUID userId, LocalDate date,
                                                          BigDecimal amount, String description) {
        List<UUID> liveAccountIds = accountRepository.findByUserId(userId).stream().map(Account::getId).toList();
        if (liveAccountIds.isEmpty()) return describe(List.of(), "EXACT");
        return describe(transactionRepository.findPotentialDuplicatesByUserAndAccountIdIn(
                userId, date, amount, description, liveAccountIds), "EXACT");
    }

    /**
     * The same check against a {@link DuplicateIndex} the caller built once for the whole
     * statement, instead of a query per row.
     *
     * <p>Both overloads end in {@link #describe}, deliberately. The evidence a review screen shows
     * -- which transaction, which account, when it was imported, how many matches -- must not
     * depend on which path found it, and the surest way to guarantee that is for there to be only
     * one place that builds it.
     */
    public Optional<ImportDto.DuplicateMatch> findMatch(DuplicateIndex index, LocalDate date,
                                                          BigDecimal amount, String description) {
        return describe(index.matches(date, amount, description), "EXACT");
    }

    /**
     * The index path with the two signals a statement row carries that a bare description does not:
     * direction and running balance. An exact description match is reported as before; otherwise a
     * row that leaves the same balance behind on the same day, amount and direction is the same
     * posting printed differently (composite vs classic layout, CSV vs PDF) and is reported as a
     * "BALANCE" match so the review screen can say why.
     */
    public Optional<ImportDto.DuplicateMatch> findMatch(DuplicateIndex index, LocalDate date, BigDecimal amount,
                                                          String description, Transaction.Type type,
                                                          BigDecimal balanceAfter) {
        List<Transaction> exact = index.matches(date, amount, description);
        if (!exact.isEmpty()) return describe(exact, "EXACT");
        return describe(index.matches(date, amount, description, type, balanceAfter), "BALANCE");
    }

    /** Turns matching rows into the evidence WI5 reports. One implementation for both paths. */
    private Optional<ImportDto.DuplicateMatch> describe(List<Transaction> matches, String level) {
        if (matches.isEmpty()) return Optional.empty();

        Transaction first = matches.get(0);
        return Optional.of(new ImportDto.DuplicateMatch(
                first.getId(),
                first.getAccountId(),
                first.getTxnDate(),
                first.getDescription(),
                first.getAmount(),
                first.getTxnType() == null ? null : first.getTxnType().name(),
                first.getCreatedAt(),
                matches.size(),
                // One level, honestly named. Date and amount must be identical and the description
                // must match once case and surrounding spaces are folded away (A2, 2026-09-01), so
                // there is still no weaker tier to report -- see DuplicateMatch's own doc.
                level,
                // Says "matching" rather than "same" deliberately: this sentence is rendered on the
                // review screen directly beside the existing transaction's description, which since
                // A2 can differ from the staged row's in case or surrounding spaces. Claiming they
                // are "the same" while showing the user two visibly different strings reads as a
                // bug in the detector rather than the match it actually is.
                "BALANCE".equals(level)
                        ? "Same date, amount, direction and running balance as a transaction already in "
                                + "your ledger; the narration is printed differently."
                        : "Same date and amount, and a matching description, as a transaction already in "
                                + "your ledger."));
    }

    /**
     * Of the rows the user left unticked on review, the ones already held on {@code accountId}:
     * each matches a live transaction on that account with the same date, amount and direction,
     * and either a matching description or the same running balance after it.
     *
     * <p>This is what lets the closing-balance check tell a row that is missing from the ledger
     * from one that is only not being added twice. A statement that overlaps an earlier import
     * re-lists rows Finora already holds; unticking them leaves no gap, because the ledger
     * already contains them.
     *
     * <p>Decided here, against the target account, never from the client's
     * {@code likelyDuplicate} echo. Staging flags a row against every live account (see
     * {@link #findMatch}), so a flag can point at a transaction on a different account, which
     * says nothing about this one. A ledger row that is itself marked as a duplicate or
     * superseded is not counted: it no longer stands for the money. Each ledger row accounts for
     * one unticked row only, so a statement with two identical payments where Finora holds one
     * still has a gap.
     *
     * <p>Must run before the confirm's own rows are saved, or a row the user kept would be found
     * as the ledger copy of an identical row they unticked.
     *
     * @param replaceableStatementIds statements covering exactly this confirm's period, which the
     *        user may next supersede with it. Superseding marks their rows superseded, so a row
     *        held only by one of them is reported apart ({@link ExcludedRowsInLedger#heldOnlyByReplaceable}):
     *        it is in Fynora now, but cannot vouch for this statement's figures. Rows held anywhere
     *        else are matched first, so such a row lands there only when nothing else holds it.
     */
    public ExcludedRowsInLedger excludedRowsAlreadyOnAccount(UUID userId, UUID accountId,
                                                             List<ImportDto.ConfirmedRow> excluded,
                                                             java.util.Set<UUID> replaceableStatementIds) {
        if (accountId == null || excluded == null || excluded.isEmpty()) {
            return new ExcludedRowsInLedger(List.of(), List.of());
        }
        java.util.Set<UUID> replaceable = replaceableStatementIds == null ? java.util.Set.of() : replaceableStatementIds;
        // One query over the excluded rows' whole date range, not one per date: a year-long
        // statement uploaded again could otherwise cost a query per day inside the confirm.
        java.util.Map<LocalDate, List<Transaction>> byDate = new java.util.HashMap<>();
        LocalDate from = excluded.stream().map(ImportDto.ConfirmedRow::date).filter(java.util.Objects::nonNull)
                .min(LocalDate::compareTo).orElse(null);
        LocalDate to = excluded.stream().map(ImportDto.ConfirmedRow::date).filter(java.util.Objects::nonNull)
                .max(LocalDate::compareTo).orElse(null);
        if (from == null) return new ExcludedRowsInLedger(List.of(), List.of());
        for (Transaction t : transactionRepository.findByUserIdAndTxnDateBetweenAndAccountIdIn(
                userId, from, to, List.of(accountId))) {
            if (t.getTxnDate() == null || t.getIsDuplicateOf() != null
                    || t.getReconciliationStatus() == Transaction.ReconciliationStatus.DUPLICATE
                    || t.getReconciliationStatus() == Transaction.ReconciliationStatus.SUPERSEDED
                    || t.getAmount() == null || t.getTxnType() == null) continue;
            byDate.computeIfAbsent(t.getTxnDate(), d -> new java.util.ArrayList<>()).add(t);
        }
        java.util.Set<UUID> used = new java.util.HashSet<>();
        List<ImportDto.ConfirmedRow> held = new java.util.ArrayList<>();
        List<ImportDto.ConfirmedRow> heldOnlyByReplaceable = new java.util.ArrayList<>();
        for (ImportDto.ConfirmedRow row : excluded) {
            Transaction.Type type = typeOf(row.type());
            if (row.date() == null || row.amount() == null || type == null) continue;
            List<Transaction> candidates = byDate.getOrDefault(row.date(), List.of());
            List<Transaction> lasting = candidates.stream()
                    .filter(t -> t.getStatementImportId() == null || !replaceable.contains(t.getStatementImportId()))
                    .toList();
            List<Transaction> replaceableOnly = candidates.stream()
                    .filter(t -> t.getStatementImportId() != null && replaceable.contains(t.getStatementImportId()))
                    .toList();
            Optional<Transaction> match = firstMatch(lasting, row, type, used);
            if (match.isPresent()) {
                held.add(row);
            } else {
                match = firstMatch(replaceableOnly, row, type, used);
                if (match.isPresent()) heldOnlyByReplaceable.add(row);
            }
            match.ifPresent(t -> used.add(t.getId()));
        }
        return new ExcludedRowsInLedger(held, heldOnlyByReplaceable);
    }

    /**
     * @param held                  unticked rows a lasting ledger row holds: present for the
     *                              closing-balance arithmetic
     * @param heldOnlyByReplaceable unticked rows held only by a statement this one may supersede:
     *                              in Fynora now, so not "left out", but not counted as present
     */
    public record ExcludedRowsInLedger(List<ImportDto.ConfirmedRow> held,
                                       List<ImportDto.ConfirmedRow> heldOnlyByReplaceable) {
        public int total() {
            return held.size() + heldOnlyByReplaceable.size();
        }
    }

    /** The description match first, then the running-balance match -- see {@link #findMatch}. */
    private static Optional<Transaction> firstMatch(List<Transaction> candidates, ImportDto.ConfirmedRow row,
                                                    Transaction.Type type, java.util.Set<UUID> used) {
        return candidates.stream()
                .filter(t -> !used.contains(t.getId()) && sameMoney(t, row, type)
                        && row.description() != null && t.getDescription() != null
                        && com.finora.util.DuplicateMatching.normalizeDescription(t.getDescription())
                                .equals(com.finora.util.DuplicateMatching.normalizeDescription(row.description())))
                .findFirst()
                .or(() -> candidates.stream()
                        .filter(t -> !used.contains(t.getId()) && sameMoney(t, row, type)
                                && row.balanceAfter() != null && t.getBalanceAfter() != null
                                && t.getBalanceAfter().compareTo(row.balanceAfter()) == 0)
                        .findFirst());
    }

    private static boolean sameMoney(Transaction t, ImportDto.ConfirmedRow row, Transaction.Type type) {
        return t.getTxnType() == type && t.getAmount().compareTo(row.amount()) == 0;
    }

    /** Null for a type that is not a transaction direction, which then matches nothing. */
    private static Transaction.Type typeOf(String type) {
        if (type == null) return null;
        try {
            return Transaction.Type.valueOf(type.trim().toUpperCase(java.util.Locale.ROOT));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** Counts, among a just-imported batch, how many rows reconciliation flagged as duplicates
     *  vs. internal transfers. Re-fetches by ID rather than trusting in-memory copies, since
     *  reconciliation mutates rows via its own repository calls. */
    public ReconciliationTally tally(List<Transaction> savedBatch) {
        if (savedBatch.isEmpty()) return new ReconciliationTally(0, 0, List.of());
        // BH-055. This built one IN clause per imported row -- 5,000 UUIDs for a large statement --
        // to re-read a set the database can identify by one indexed column. Every row in the batch
        // belongs to the statement import that was just created, which is what makes the narrower
        // query equivalent rather than merely similar.
        //
        // The re-read itself stays: reconciliation mutates these rows through its own repository
        // calls, so the in-memory copies this was handed are not what to count.
        UUID statementImportId = savedBatch.get(0).getStatementImportId();
        List<Transaction> reconciled = statementImportId == null
                // No statement import to scope by -- only reachable from a caller that inserted
                // rows without one. Falls back to the id list rather than silently counting
                // nothing, which would report a clean import for one that flagged duplicates.
                ? transactionRepository.findAllById(savedBatch.stream().map(Transaction::getId).toList())
                : transactionRepository.findByStatementImportId(statementImportId);
        List<Transaction> duplicates = reconciled.stream()
                .filter(t -> t.getIsDuplicateOf() != null).toList();
        int transfersIdentified = (int) reconciled.stream().filter(Transaction::isTransfer).count();
        return new ReconciliationTally(duplicates.size(), transfersIdentified, duplicates);
    }

    /**
     * @param duplicates the rows themselves, not just how many. BH-003: {@code ImportService}
     *        moves {@code Account.balance} by the net effect of everything it inserted, and
     *        reconciliation then flags the duplicates and excludes them from every reported total
     *        -- for a long time nothing reversed the balance movement they had already caused, so
     *        re-importing a statement left the balance permanently wrong by its net while the ledger
     *        view showed nothing amiss. The reversal now happens inside reconciliation itself
     *        ({@code ReconciliationService.reverseBalanceContribution}, for every run); the rows are
     *        still handed back here so the summary can name them, not just count them.
     *
     *        <p>Deliberately NOT the transfers. A transfer-flagged row is excluded from income and
     *        expense totals because it is not spending -- but the money genuinely moved out of this
     *        account and into another, and both balances must reflect it.
     */
    public record ReconciliationTally(int duplicatesDetected, int transfersIdentified,
                                       List<Transaction> duplicates) {}
}
