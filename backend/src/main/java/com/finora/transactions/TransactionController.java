package com.finora.transactions;

import com.finora.dto.ApiResponse;
import com.finora.dto.PagedResponse;
import com.finora.security.CurrentUser;
import com.finora.service.TransactionGroupingService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/transactions")
public class TransactionController {

    private final TransactionService transactionService;
    private final TransactionExplanationService explanationService;
    private final TransactionSourceService sourceService;
    private final TransactionGroupingService transactionGroupingService;
    private final CurrentUser currentUser;
    private final CounterpartyAnswerService counterpartyAnswerService;
    private final TransactionSummaryService summaryService;

    public TransactionController(TransactionService transactionService,
                                  TransactionExplanationService explanationService,
                                  TransactionSourceService sourceService,
                                  TransactionGroupingService transactionGroupingService,
                                  CurrentUser currentUser,
                                  CounterpartyAnswerService counterpartyAnswerService,
                                  TransactionSummaryService summaryService) {
        this.transactionService = transactionService;
        this.explanationService = explanationService;
        this.sourceService = sourceService;
        this.transactionGroupingService = transactionGroupingService;
        this.currentUser = currentUser;
        this.counterpartyAnswerService = counterpartyAnswerService;
        this.summaryService = summaryService;
    }

    /** "Who is this?" from the transaction: sets who the payee is, or with a null type goes back to
     *  the automatic answer. See CounterpartyAnswerService for what one answer reaches. */
    @PutMapping("/{id}/counterparty")
    public ApiResponse<CounterpartyAnswerService.CounterpartyAnswerResult> setCounterparty(
            @PathVariable UUID id, @RequestBody TransactionDto.CounterpartyAnswerRequest body) {
        if (body == null || body.type() == null) {
            return ApiResponse.ok(counterpartyAnswerService.reset(currentUser.id(), id));
        }
        com.finora.util.CounterpartyType type = com.finora.util.EnumParsing.parse(
                com.finora.util.CounterpartyType.class, body.type(), "type");
        return ApiResponse.ok(counterpartyAnswerService.answer(currentUser.id(), id, type));
    }

    /** Backs the Ledger page's filter bar — every query param is optional. */
    @GetMapping
    public ApiResponse<PagedResponse<TransactionDto>> search(
            @RequestParam(required = false) UUID accountId,
            @RequestParam(required = false) UUID categoryId,
            @RequestParam(required = false) String type,
            // Ledger's Status column (reconciliationBadge, frontend Ledger.tsx) surfaces exactly
            // these values already -- see Transaction.ReconciliationStatus for the full set.
            @RequestParam(required = false) String status,
            @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) LocalDate dateTo,
            @RequestParam(required = false) BigDecimal amountMin,
            @RequestParam(required = false) BigDecimal amountMax,
            @RequestParam(required = false) String keyword,
            // The statement's own domestic/international split -- see Transaction.international.
            @RequestParam(required = false) Boolean international,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(defaultValue = "date") String sortField,
            @RequestParam(defaultValue = "desc") String sortDir,
            // The last transaction a scrolling client already holds: continue the list from there
            // rather than from a page number. See TransactionDto.FilterRequest.
            @RequestParam(required = false) UUID after,
            // Only the payments to this transaction's payee that Quick sort's "See all N" counts.
            // See TransactionDto.FilterRequest.
            @RequestParam(required = false) UUID payeeOf,
            // Every payment with this transaction's person, both ways. See TransactionDto.FilterRequest.
            @RequestParam(required = false) UUID personOf,
            // Only the payments whose category is still to be checked.
            @RequestParam(required = false) Boolean needsReview
    ) {
        var filter = new TransactionDto.FilterRequest(accountId, categoryId, type, status, dateFrom, dateTo,
                amountMin, amountMax, keyword, page, size, sortField, sortDir, international, after, payeeOf, personOf, needsReview);
        return ApiResponse.ok(transactionService.search(currentUser.id(), filter));
    }

    /** The totals over the list {@link #search} gives for the same filters: what was spent and received,
     *  by category, and by month or day ({@code by}). */
    @GetMapping("/summary")
    public ApiResponse<TransactionSummaryDto> transactionTotals(
            @RequestParam(required = false) UUID accountId,
            @RequestParam(required = false) UUID categoryId,
            @RequestParam(required = false) String type,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) LocalDate dateTo,
            @RequestParam(required = false) BigDecimal amountMin,
            @RequestParam(required = false) BigDecimal amountMax,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) Boolean international,
            @RequestParam(required = false) UUID payeeOf,
            @RequestParam(required = false) UUID personOf,
            @RequestParam(required = false) Boolean needsReview,
            @RequestParam(defaultValue = "month") String by
    ) {
        var filter = new TransactionDto.FilterRequest(accountId, categoryId, type, status, dateFrom, dateTo,
                amountMin, amountMax, keyword, 0, 0, null, null, international, null, payeeOf, personOf, needsReview);
        return ApiResponse.ok(summaryService.summary(currentUser.id(), filter, by));
    }

    /** Backs the "Ask Once, Learn Forever" review queue — see Dashboard's review card.
     *  {@code withoutPersonGroups=true} also leaves out the rows the by-counterparty groups below
     *  already offer; off by default for app builds already installed (see
     *  TransactionService.needsReview). */
    @GetMapping("/needs-review")
    public ApiResponse<List<TransactionDto>> needsReview(
            @RequestParam(defaultValue = "false") boolean withoutPersonGroups) {
        return ApiResponse.ok(transactionService.needsReview(currentUser.id(), withoutPersonGroups));
    }

    /** Backs the Ledger's bulk "N similar transactions found" review card (Phase A). */
    @GetMapping("/groups/needs-review")
    public ApiResponse<List<TransactionGroupingService.MerchantGroup>> needsReviewGroups() {
        return ApiResponse.ok(transactionGroupingService.groupNeedsReviewByMerchant(currentUser.id()));
    }

    /** Backs the Ledger's "N transactions with this person/business" review card -- the rows the
     *  merchant grouping above cannot reach at all, see TransactionGroupingService's own doc. */
    @GetMapping("/groups/needs-review/by-counterparty")
    public ApiResponse<List<TransactionGroupingService.CounterpartyGroup>> needsReviewGroupsByCounterparty() {
        return ApiResponse.ok(transactionGroupingService.groupNeedsReviewByCounterparty(currentUser.id()));
    }

    /** "Why this category?" — fetched on demand, not on every row of the Ledger's list. */
    @GetMapping("/{id}/explanation")
    public ApiResponse<TransactionExplanationDto> explanation(@PathVariable UUID id) {
        return ApiResponse.ok(explanationService.explain(currentUser.id(), id));
    }

    /** "Where did this number come from?" (Track C/C7) — fetched on demand, same as explanation() above. */
    @GetMapping("/{id}/source")
    public ApiResponse<TransactionSourceDto> source(@PathVariable UUID id) {
        return ApiResponse.ok(sourceService.explainSource(currentUser.id(), id));
    }

    @PostMapping
    public ResponseEntity<ApiResponse<TransactionDto>> create(@Valid @RequestBody TransactionDto.CreateRequest request) {
        return ResponseEntity.ok(ApiResponse.ok(transactionService.create(currentUser.id(), request), "Transaction created"));
    }

    /** Body: {@code category}, and optionally {@code applyTo} -- see {@link TransactionDto.CategoryScope}. */
    @PatchMapping("/{id}/category")
    public ResponseEntity<ApiResponse<TransactionDto>> updateCategory(@PathVariable UUID id, @RequestBody Map<String, String> body) {
        TransactionDto.CategoryScope scope = com.finora.util.EnumParsing.parseIfPresent(
                TransactionDto.CategoryScope.class, body.get("applyTo"), "applyTo");
        return ResponseEntity.ok(ApiResponse.ok(
                transactionService.updateCategory(currentUser.id(), id, body.get("category"), scope), "Category updated"));
    }

    /** Undo of the last "Only this one" category change, for ten minutes. See CategoryUndoStore. */
    @PostMapping("/{id}/category/undo")
    public ResponseEntity<ApiResponse<TransactionDto>> undoCategory(@PathVariable UUID id) {
        return ResponseEntity.ok(ApiResponse.ok(
                transactionService.undoCategory(currentUser.id(), id), "Category change undone"));
    }

    /** What "apply to all similar" would reach from this transaction, asked before the user chooses. */
    @GetMapping("/{id}/similar")
    public ApiResponse<TransactionDto.SimilarSummary> similar(@PathVariable UUID id) {
        return ApiResponse.ok(transactionService.similarSummary(currentUser.id(), id));
    }

    /** Full edit — the Transactions page's Edit action. See TransactionDto.UpdateRequest for
     *  exactly which fields this covers (everything except which account it belongs to). */
    /**
     * BH-027. "No, these really are two separate transactions."
     *
     * <p>POST rather than PATCH: this records a decision the user made, it does not edit a field
     * they chose the value of. The response carries the transaction as it now stands so the row
     * can be re-rendered without a refetch.
     */
    @PostMapping("/{id}/not-duplicate")
    public ResponseEntity<ApiResponse<TransactionDto>> confirmNotDuplicate(@PathVariable UUID id) {
        return ResponseEntity.ok(ApiResponse.ok(
                transactionService.confirmNotDuplicate(currentUser.id(), id),
                "Kept as a separate transaction"));
    }

    // Plan 6, Track B. POST, same reasoning as not-duplicate above: this records a decision (the
    // user has seen the correction and dismisses it), not a field edit.
    @PostMapping("/{id}/acknowledge-bank-correction")
    public ResponseEntity<ApiResponse<TransactionDto>> acknowledgeBankCorrection(@PathVariable UUID id) {
        return ResponseEntity.ok(ApiResponse.ok(
                transactionService.acknowledgeBankCorrection(currentUser.id(), id),
                "Correction acknowledged"));
    }

    // Plan 6, Track B. The old-vs-new detail a pendingBankCorrection badge links to.
    @GetMapping("/{id}/correction-history")
    public ResponseEntity<ApiResponse<List<TransactionDto.BankCorrectionHistoryEntry>>> correctionHistory(
            @PathVariable UUID id) {
        return ResponseEntity.ok(ApiResponse.ok(
                transactionService.correctionHistory(currentUser.id(), id), "Correction history"));
    }

    // POST, same reasoning as not-duplicate above: this records a decision, not a field edit.
    @PostMapping("/{id}/mark-transfer")
    public ResponseEntity<ApiResponse<TransactionDto>> markTransfer(
            @PathVariable UUID id, @Valid @RequestBody TransactionDto.MarkTransferRequest request) {
        return ResponseEntity.ok(ApiResponse.ok(
                transactionService.markTransfer(currentUser.id(), id, request.pairedTransactionId()),
                "Marked as a transfer"));
    }

    @PostMapping("/{id}/unmark-transfer")
    public ResponseEntity<ApiResponse<TransactionDto>> unmarkTransfer(@PathVariable UUID id) {
        return ResponseEntity.ok(ApiResponse.ok(
                transactionService.unmarkTransfer(currentUser.id(), id),
                "No longer marked as a transfer"));
    }

    /** "Yes": this money came back for that purchase. */
    @PostMapping("/{id}/link-refund")
    public ResponseEntity<ApiResponse<TransactionDto>> linkRefund(
            @PathVariable UUID id, @Valid @RequestBody TransactionDto.LinkRefundRequest request) {
        return ResponseEntity.ok(ApiResponse.ok(
                transactionService.linkRefund(currentUser.id(), id, request.purchaseTransactionId()),
                "Linked to the purchase"));
    }

    /** "Not this purchase", and "Not sure" on a credit with no link. {@code askAgain} is their Undo:
     *  it leaves no mark, so the credit can be asked about again. */
    @PostMapping("/{id}/unlink-refund")
    public ResponseEntity<ApiResponse<TransactionDto>> unlinkRefund(
            @PathVariable UUID id, @RequestParam(defaultValue = "false") boolean askAgain) {
        return ResponseEntity.ok(ApiResponse.ok(
                transactionService.unlinkRefund(currentUser.id(), id, askAgain),
                "Not linked to a purchase"));
    }

    @PutMapping("/{id}")
    public ResponseEntity<ApiResponse<TransactionDto>> update(
            @PathVariable UUID id, @Valid @RequestBody TransactionDto.UpdateRequest request) {
        return ResponseEntity.ok(ApiResponse.ok(transactionService.update(currentUser.id(), id, request), "Transaction updated"));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<ApiResponse<Void>> delete(@PathVariable UUID id) {
        transactionService.delete(currentUser.id(), id, currentUser.id());
        return ResponseEntity.ok(ApiResponse.ok(null, "Transaction deleted"));
    }

    @PostMapping("/bulk-delete")
    public ResponseEntity<ApiResponse<Void>> bulkDelete(@Valid @RequestBody TransactionDto.BulkDeleteRequest request) {
        transactionService.bulkDelete(currentUser.id(), request.ids(), currentUser.id());
        return ResponseEntity.ok(ApiResponse.ok(null, new java.util.LinkedHashSet<>(request.ids()).size() + " transaction(s) deleted"));
    }

    @PostMapping("/bulk-category")
    public ResponseEntity<ApiResponse<Void>> bulkRecategorize(
            @Valid @RequestBody TransactionDto.BulkRecategorizeRequest request) {
        transactionService.bulkRecategorize(currentUser.id(), request.ids(), request.category(), currentUser.id());
        return ResponseEntity.ok(ApiResponse.ok(null, new java.util.LinkedHashSet<>(request.ids()).size() + " transaction(s) recategorized"));
    }
}
