package com.finora.service;

import com.finora.observability.jobs.BackgroundJobReport;
import com.finora.entity.Category;
import com.finora.entity.CategoryRule;
import com.finora.entity.Transaction;
import com.finora.repository.TransactionRepository;
import com.finora.repository.TransactionRepository.CategorySuggestionRow;
import com.finora.repository.UserMerchantCategoryResolutionRepository;
import com.finora.util.BankActivityCategory;
import com.finora.util.CategoryRules;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Re-checks rows still waiting for review against the current suggestion rules.
 *
 * <h2>Why</h2>
 *
 * <p>A row's category is suggested once, when it is imported. A rule added later only helped the
 * next import: measured on a tester's account (2026-10-03), bank-interest credits and a card-bill
 * credit imported the day before #1876 added rules for them were still "Other" and waiting for the
 * user. Raising {@link CategorizationService#SUGGESTION_VERSION} makes this sweep re-run the
 * suggestion on every row that is still waiting.
 *
 * <h2>What it may change</h2>
 *
 * <p>Only a row that is waiting, not chosen by the user, and still carrying one of the two
 * unresolved guesses ("Other" or the structural person guess). The suggestion is the read-only
 * waterfall staging uses, with the same inputs ({@code accountType} null, the row's direction), so
 * a re-checked row gets exactly what a fresh import of it would. It never calls the AI model.
 * A row the rules still cannot place is only stamped.
 *
 * <h2>Second phase: what the loose issuer rule filed as "Transfer"</h2>
 *
 * <p>From #2570 (2026-11-15) to #2659 (2026-11-28) the card-bill issuer rule took any "&lt;issuer&gt;
 * Bank Cred..." for a card bill, even with another word after it: "ICICI Bank Credit Line ...
 * Repayment" (a credit line repaid) and "HDFC BANK CREDIT SHIELD PREMIUM" (an insurance premium)
 * were filed "Transfer". Such a row is not waiting, so the first phase never sees it, and its label
 * kept it out of Insights' spending. This phase re-checks a debit only when all of these hold: it
 * is filed "Transfer" by a keyword step or by an answer learned from one, the user never chose it,
 * it is not a linked own-account transfer, its narration matches the old rule exactly
 * ({@link #PRE_2659_ISSUER}), and the strict rule does not call it a card bill.
 *
 * <p>Confirming an import with the rule's answer untouched saves that answer for the payee as if the
 * user chose it, and teaches it to the merchant (ImportService), and both come before any rule. So
 * when the waterfall answers "Transfer" from such a learned answer and no rule says "Transfer" on
 * its own, those answers are withdrawn first (see forgetWhatTheLooseRuleTaught), unless the user
 * chose "Transfer" by hand on a row of that payee or merchant. Then: if the waterfall still says
 * "Transfer" (another keyword, a user's own rule, or a choice made by hand), the row is only
 * stamped; otherwise it gets what a fresh import of it would, normally "Other" and back in the
 * review queue. The payee's later rows, filed "Transfer" through what the first one taught, are
 * re-filed the same way.
 *
 * <p>The write goes through the entity, so a row linked to a card statement keeps the
 * link's hold on its review flag (Transaction.setNeedsCategoryReview) until reconciliation, run
 * afterwards, decides the link again. It needs no raise of the version: imports never stamp it,
 * so stored rows sit at 0, and a row the first phase itself moved to "Transfer" through the loose
 * rule carries 8 (version 9 shipped with the strict rule).
 *
 * <h2>Third phase: a person's money in filed by the learned step</h2>
 *
 * <p>Until PR #2726 the learned step had no direction: a category the user taught for money out to
 * a person (a cook's payments as "Dining") also filed that person's money in. The first phase
 * applied it to waiting money-in rows and took them out of the queue, so the user was never asked
 * (a read-only prod count on 2026-12-04 found such rows, all stamped 6 or 7). This phase re-checks a
 * money-in row typed PERSON, filed by the learned step, never chosen by the user, and stamped above 0,
 * which means the re-check wrote it rather than the import the user reviewed. The waterfall now
 * serves a person's money in only the user's saved money-in choice; if that gives the row's
 * category back it is only stamped, otherwise the row gets what a fresh import of it would, normally
 * the person guess and back in the review queue. Written through the entity, like the second phase.
 *
 * <h2>Shape</h2>
 *
 * <p>Same as {@link CounterpartyBackfillSweepService}: no job table, a discovery predicate a done
 * row no longer matches, one transaction per batch, a failing row left unstamped and logged without
 * its narration, and each user whose categories changed reconciled afterwards in their own
 * transaction.
 */
@Component
public class CategorySuggestionSweepService {

    private static final Logger log = LoggerFactory.getLogger(CategorySuggestionSweepService.class);

    @Value("${app.category-suggestion-sweep.enabled:true}")
    private boolean sweepEnabled;

    /** Per row: one read-only suggestion (a few indexed reads) and one single-row UPDATE. */
    @Value("${app.category-suggestion-sweep.batch-size:500}")
    private int batchSize;

    /**
     * Set once the second phase finds nothing left (and nothing failed), for the life of this
     * process. Its query has no index to ride, unlike the first phase's, so running it every pass
     * would scan the table forever for nothing. Nothing can add a row for it: the loose rule is gone,
     * so every later import is filed by the strict one. A restart scans once more.
     */
    private volatile boolean looseTransfersDrained;

    /** The third phase's counterpart of {@link #looseTransfersDrained}, for the same reason. */
    private volatile boolean personCreditsDrained;

    private final TransactionRepository transactionRepository;
    private final CategorizationService categorizationService;
    private final ReconciliationService reconciliationService;
    private final TransactionTemplate transactionTemplate;
    private final UserMerchantCategoryResolutionRepository resolutionRepository;
    private final MerchantLearningService merchantLearningService;
    private final NarrationCategoryMemory narrationCategoryMemory;

    public CategorySuggestionSweepService(TransactionRepository transactionRepository,
                                          CategorizationService categorizationService,
                                          ReconciliationService reconciliationService,
                                          TransactionTemplate transactionTemplate,
                                          UserMerchantCategoryResolutionRepository resolutionRepository,
                                          MerchantLearningService merchantLearningService,
                                          NarrationCategoryMemory narrationCategoryMemory) {
        this.transactionRepository = transactionRepository;
        this.categorizationService = categorizationService;
        this.reconciliationService = reconciliationService;
        this.transactionTemplate = transactionTemplate;
        this.resolutionRepository = resolutionRepository;
        this.merchantLearningService = merchantLearningService;
        this.narrationCategoryMemory = narrationCategoryMemory;
    }

    /** Flag-gated and fixedDelay for the reasons CounterpartyBackfillSweepService.scheduledSweep gives. */
    @Scheduled(fixedDelayString = "${app.category-suggestion-sweep.interval-ms:300000}",
            initialDelayString = "${app.category-suggestion-sweep.initial-delay-ms:180000}")
    public void scheduledSweep() {
        if (!sweepEnabled) {
            BackgroundJobReport.switchedOff();
            return;
        }
        Result result = sweep();
        if (result.changed() > 0 || result.stamped() > 0 || result.failed() > 0) {
            log.info("Category suggestion re-check at v{}: {} row(s) given a category, {} unchanged, {} skipped, {} failed.{}",
                    CategorizationService.SUGGESTION_VERSION, result.changed(), result.stamped(),
                    result.skipped(), result.failed(), result.drained() ? " Backlog drained." : "");
        }
    }

    public Result sweep() {
        short version = CategorizationService.SUGGESTION_VERSION;
        List<CategorySuggestionRow> candidates = transactionRepository
                .findWaitingRowsBelowSuggestionVersion(version, PageRequest.of(0, batchSize));
        List<UUID> looseTransfers = looseTransfersDrained ? List.of() : transactionRepository
                .findKeywordTransfersNamingABankCredBelowSuggestionVersion(version, PageRequest.of(0, batchSize));
        List<UUID> personCredits = personCreditsDrained ? List.of() : transactionRepository
                .findPersonCreditsTheLearnedStepFiledBelowSuggestionVersion(version, PageRequest.of(0, batchSize));
        if (candidates.isEmpty() && looseTransfers.isEmpty() && personCredits.isEmpty()) {
            looseTransfersDrained = true;
            personCreditsDrained = true;
            return new Result(0, 0, 0, 0, true);
        }

        int[] counts = new int[4]; // changed, stamped, skipped, failed
        Set<UUID> changedUsers = new LinkedHashSet<>();
        Map<UUID, List<CategoryRule>> rulesByUser = new HashMap<>();
        // One transaction per row, unlike the counterparty backfill's one per batch: a row here can
        // fail in the database (it may create a category, and it writes a foreign key), and in
        // Postgres one failed statement aborts the whole transaction -- every other row's write in
        // a shared batch would be rolled back with it.
        for (CategorySuggestionRow row : candidates) {
            try {
                transactionTemplate.executeWithoutResult(tx -> {
                    int outcome = recheck(row, version, rulesByUser);
                    counts[outcome]++;
                    if (outcome == CHANGED) changedUsers.add(row.getUserId());
                });
            } catch (RuntimeException e) {
                BackgroundJobReport.itemFailed(e);
                // Rolled back and left unstamped, so the next pass retries it; the narration is user
                // financial data and is not logged.
                counts[FAILED]++;
                log.error("Category suggestion re-check failed for transaction {}: {}", row.getId(), e.toString());
            }
        }
        int failedBeforeLoose = counts[FAILED];
        for (UUID id : looseTransfers) {
            try {
                transactionTemplate.executeWithoutResult(tx -> {
                    UUID[] changedUser = new UUID[1];
                    int outcome = recheckLooseTransfer(id, version, rulesByUser, changedUser);
                    counts[outcome]++;
                    if (outcome == CHANGED) changedUsers.add(changedUser[0]);
                });
            } catch (RuntimeException e) {
                BackgroundJobReport.itemFailed(e);
                counts[FAILED]++;
                log.error("Card-bill \"Transfer\" re-check failed for transaction {}: {}", id, e.toString());
            }
        }
        if (looseTransfers.size() < batchSize && counts[FAILED] == failedBeforeLoose) looseTransfersDrained = true;
        int failedBeforePersonCredits = counts[FAILED];
        for (UUID id : personCredits) {
            try {
                transactionTemplate.executeWithoutResult(tx -> {
                    UUID[] changedUser = new UUID[1];
                    int outcome = recheckPersonCredit(id, version, rulesByUser, changedUser);
                    counts[outcome]++;
                    if (outcome == CHANGED) changedUsers.add(changedUser[0]);
                });
            } catch (RuntimeException e) {
                BackgroundJobReport.itemFailed(e);
                counts[FAILED]++;
                log.error("Person money-in re-check failed for transaction {}: {}", id, e.toString());
            }
        }
        if (personCredits.size() < batchSize && counts[FAILED] == failedBeforePersonCredits) personCreditsDrained = true;

        // A new category can change what reconciliation concludes (an investment's exclusion, a card
        // bill), and nothing else re-runs it until the user next imports or edits. One transaction
        // per user, after the batch committed, for the reasons CounterpartyBackfillSweepService gives.
        for (UUID userId : changedUsers) {
            try {
                transactionTemplate.executeWithoutResult(tx -> reconciliationService.reconcileForUser(userId));
            } catch (RuntimeException e) {
                BackgroundJobReport.itemFailed(e);
                log.error("Reconciliation after category re-check failed for user {}: {}", userId, e.toString());
            }
        }

        boolean drained = candidates.size() < batchSize && looseTransfers.size() < batchSize
                && personCredits.size() < batchSize && counts[3] == 0;
        return new Result(counts[0], counts[1], counts[2], counts[3], drained);
    }

    private static final int CHANGED = 0;
    private static final int STAMPED = 1;
    private static final int SKIPPED = 2;
    private static final int FAILED = 3;

    /** Re-checks one row inside the caller's transaction; returns which of the counts it adds to. */
    private int recheck(CategorySuggestionRow row, short version, Map<UUID, List<CategoryRule>> rulesByUser) {
        List<CategoryRule> rules = rulesByUser.computeIfAbsent(row.getUserId(), categorizationService::ruleSetFor);
        CategorizationService.Suggestion s = categorizationService.suggestReadOnly(rules, row.getUserId(),
                row.getDescription(), row.getAmount(), null, null, row.getTxnType());
        if (isStillAGuess(s)) {
            return transactionRepository.stampSuggestionVersion(row.getId(), version) > 0 ? STAMPED : SKIPPED;
        }
        Category category = categorizationService.resolveOrCreateCategory(row.getUserId(), s.category());
        boolean needsReview = categorizationService.needsCategoryReview(row.getUserId(),
                CategorizationService.isUnconfirmedGuess(s.source(), s.category()), s.confidence());
        int written = transactionRepository.applyCategorySuggestion(row.getId(), category.getId(),
                s.decisionSource(), s.ruleId(), s.confidence(), needsReview, version);
        if (written == 0) return SKIPPED;
        categorizationService.recordRuleMatch(s.ruleId());
        return CHANGED;
    }

    /**
     * The issuer rule as #2570 shipped it, read on the normalized narration as it was: any word may
     * follow the cut name. Frozen here only to find what it filed; BankActivityCategory holds the
     * current rule. Copied from 2ddfaf55a.
     */
    static final Pattern PRE_2659_ISSUER = Pattern.compile(
            "\\b(?:icici|hdfc|sbi|axis|idfc|yes|kotak|indusind|rbl|federal|hsbc|citi|idbi|canara|pnb|union|bob)"
                    + " bank cred(?:i(?:t(?: c(?:a(?:r(?:d)?)?)?)?)?)?\\b");

    /** Re-checks one row the loose issuer rule may have filed "Transfer"; see the class comment. */
    private int recheckLooseTransfer(UUID id, short version, Map<UUID, List<CategoryRule>> rulesByUser,
                                     UUID[] changedUser) {
        Transaction t = transactionRepository.findById(id).orElse(null);
        // Re-read: the row may have been chosen, linked, answered or deleted since discovery.
        if (t == null || t.isCategoryManuallySet() || t.isTransfer()
                || (t.getDecisionSource() != Transaction.DecisionSource.KEYWORD_MATCH
                    && t.getDecisionSource() != Transaction.DecisionSource.LEARNED_PATTERN)
                || t.getDecisionRuleId() != null || t.getTxnType() != Transaction.Type.EXPENSE
                || t.getSuggestionVersion() >= version) {
            return SKIPPED;
        }
        String description = t.getDescription();
        // Not what the old rule read, or a card bill by the strict rule too: nothing to undo.
        if (description == null || !PRE_2659_ISSUER.matcher(CategoryRules.normalize(description)).find()
                || BankActivityCategory.paysCardBill(description)) {
            return transactionRepository.stampSuggestionVersion(id, version) > 0 ? STAMPED : SKIPPED;
        }
        UUID userId = t.getUserId();
        List<CategoryRule> rules = rulesByUser.computeIfAbsent(userId, categorizationService::ruleSetFor);
        CategorizationService.Suggestion s = categorizationService.suggestReadOnly(rules, userId,
                description, t.getAmount(), null, null, t.getTxnType());
        if (TRANSFER.equals(s.category()) && forgetWhatTheLooseRuleTaught(t, s)) {
            s = categorizationService.suggestReadOnly(rules, userId, description, t.getAmount(), null, null,
                    t.getTxnType());
        }
        if (TRANSFER.equals(s.category())) {
            return transactionRepository.stampSuggestionVersion(id, version) > 0 ? STAMPED : SKIPPED;
        }
        Category category = categorizationService.resolveOrCreateCategory(t.getUserId(), s.category());
        boolean needsReview = categorizationService.needsCategoryReview(t.getUserId(),
                CategorizationService.isUnconfirmedGuess(s.source(), s.category()), s.confidence());
        t.setCategoryId(category.getId());
        t.setDecisionSource(s.decisionSource());
        t.setDecisionRuleId(s.ruleId());
        t.setDecisionConfidence(s.confidence());
        t.setNeedsCategoryReview(needsReview);
        t.setSuggestionVersion(version);
        transactionRepository.save(t);
        categorizationService.recordRuleMatch(s.ruleId());
        changedUser[0] = t.getUserId();
        return CHANGED;
    }

    /** Re-checks one money-in row from a person that the learned step filed; see the class comment. */
    private int recheckPersonCredit(UUID id, short version, Map<UUID, List<CategoryRule>> rulesByUser,
                                    UUID[] changedUser) {
        Transaction t = transactionRepository.findById(id).orElse(null);
        // Re-read: the row may have been chosen, re-filed, re-typed or deleted since discovery.
        if (t == null || t.isCategoryManuallySet() || t.isTransfer()
                || t.getTxnType() == Transaction.Type.EXPENSE // money in only; matching, not a total
                || t.getCounterpartyType() != com.finora.util.CounterpartyType.PERSON
                || t.getDecisionSource() != Transaction.DecisionSource.LEARNED_PATTERN
                || t.getSuggestionVersion() <= 0 || t.getSuggestionVersion() >= version) {
            return SKIPPED;
        }
        UUID userId = t.getUserId();
        List<CategoryRule> rules = rulesByUser.computeIfAbsent(userId, categorizationService::ruleSetFor);
        CategorizationService.Suggestion s = categorizationService.suggestReadOnly(rules, userId,
                t.getDescription(), t.getAmount(), null, null, t.getTxnType());
        Category category = categorizationService.resolveOrCreateCategory(userId, s.category());
        if (category.getId().equals(t.getCategoryId())) {
            return transactionRepository.stampSuggestionVersion(id, version) > 0 ? STAMPED : SKIPPED;
        }
        boolean needsReview = categorizationService.needsCategoryReview(userId,
                CategorizationService.isUnconfirmedGuess(s.source(), s.category()), s.confidence());
        t.setCategoryId(category.getId());
        t.setDecisionSource(s.decisionSource());
        t.setDecisionRuleId(s.ruleId());
        t.setDecisionConfidence(s.confidence());
        t.setNeedsCategoryReview(needsReview);
        t.setSuggestionVersion(version);
        transactionRepository.save(t);
        categorizationService.recordRuleMatch(s.ruleId());
        changedUser[0] = userId;
        return CHANGED;
    }

    private com.finora.people.PayeeJoinReader joinReader;

    @org.springframework.beans.factory.annotation.Autowired
    void setJoinReader(com.finora.people.PayeeJoinReader joinReader) {
        this.joinReader = joinReader;
    }

    /**
     * When "Transfer" comes back from what a confirmed import taught -- the payee's saved answer, the
     * merchant's learned category, or the narration's remembered one, all served before any rule --
     * and no rule says "Transfer" on its own: withdraws those, unless the user chose "Transfer" by
     * hand on any row of this payee or merchant. Confirming a row with the rule's answer untouched
     * saves it exactly as a person's choice is saved (ImportService), so that hand-set row is the
     * only evidence the answer is theirs. The merchant's learning goes as a whole: merchants are
     * grouped loosely, and a card bill of the same bank can share one (measured locally,
     * 2026-11-28), but such a card bill is still a "Transfer" by the rule itself. Returns whether
     * anything was withdrawn, so the caller asks the waterfall again.
     */
    private boolean forgetWhatTheLooseRuleTaught(Transaction t, CategorizationService.Suggestion s) {
        if (s.decisionSource() != Transaction.DecisionSource.LEARNED_PATTERN) return false;
        if (TRANSFER.equals(CategoryRules.suggestCategory(t.getDescription()))) return false;
        UUID transferId = t.getCategoryId();
        // Every spelling joined to this payee: a hand-set "Transfer" on any of them is the user's, and
        // what the loose rule taught is withdrawn from all of them (payee joins design, section 8).
        java.util.Set<String> keys = t.getCounterpartyKey() == null ? java.util.Set.of()
                : com.finora.people.PayeeJoinReader.forUser(joinReader, t.getUserId()).keysOf(t.getCounterpartyKey());
        if (transactionRepository.anyChosenByHandForPayee(t.getUserId(), transferId, t.getCounterpartyKey(),
                t.getMerchantId())) {
            return false;
        }
        for (String other : keys) {
            if (!other.equals(t.getCounterpartyKey())
                    && transactionRepository.anyChosenByHandForPayee(t.getUserId(), transferId, other, null)) {
                return false;
            }
        }
        boolean forgot = false;
        for (String key : keys) {
            forgot |= resolutionRepository.deleteChosenAnswer(t.getUserId(), key, Transaction.Type.EXPENSE, transferId) > 0;
        }
        if (t.getMerchantId() != null) {
            forgot |= merchantLearningService.forgetCategory(t.getUserId(), t.getMerchantId(), transferId);
        }
        forgot |= narrationCategoryMemory.forget(t.getUserId(), t.getDescription(), transferId) > 0;
        return forgot;
    }

    private static final String TRANSFER = "Transfer";

    /** The waterfall still ends on one of the two unresolved guesses: nothing better to write. */
    private static boolean isStillAGuess(CategorizationService.Suggestion s) {
        return s.decisionSource() == Transaction.DecisionSource.MERCHANT_DEFAULT
                || s.decisionSource() == Transaction.DecisionSource.STRUCTURAL_P2P;
    }

    /**
     * @param changed rows given a new category
     * @param stamped rows the current rules examined and left as they were
     * @param skipped rows that stopped qualifying between discovery and write (chosen by the user,
     *                answered elsewhere, deleted)
     * @param failed  rows the suggestion threw on; left for the next pass
     * @param drained whether nothing is left to examine
     */
    public record Result(int changed, int stamped, int skipped, int failed, boolean drained) {
    }
}
