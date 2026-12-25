package com.finora.transactions;

import com.finora.entity.Transaction;
import com.finora.people.PeopleLedgerService;
import com.finora.repository.AccountRepository;
import com.finora.repository.BillSplitRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.service.FlowTotals;
import com.finora.service.InflowChoiceService;
import com.finora.service.RefundNetting;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Reads what a refund was for and what a refunded purchase cost ({@link RefundViewDto}). Changes nothing. */
@Service
public class RefundViewService {

    private final TransactionRepository transactions;
    private final BillSplitRepository splits;
    private final PeopleLedgerService people;
    private final InflowChoiceService inflowChoices;
    private final AccountRepository accounts;
    private final CategoryRepository categories;

    public RefundViewService(TransactionRepository transactions, BillSplitRepository splits, PeopleLedgerService people,
                             InflowChoiceService inflowChoices, AccountRepository accounts, CategoryRepository categories) {
        this.transactions = transactions;
        this.splits = splits;
        this.people = people;
        this.inflowChoices = inflowChoices;
        this.accounts = accounts;
        this.categories = categories;
    }

    /**
     * @param t         a payment the caller has checked is the user's own
     * @param oldReason what a link stored before Fynora recorded its evidence says instead
     * @return null when there is nothing to say about a refund
     */
    public RefundViewDto viewOf(Transaction t, String oldReason) {
        if (t.getTxnType() == Transaction.Type.EXPENSE) return ofPurchase(t);
        if (isRefundLeg(t)) return ofRefund(t, oldReason);
        return t.getRefundRejectedAt() == null ? null
                : new RefundViewDto(null, List.of(), null, false, null, true, lowersSpending(t));
    }

    private RefundViewDto ofPurchase(Transaction purchase) {
        List<Transaction> refunds = transactions
                .findByUserIdAndRefundOfTransactionIdOrderByTxnDateAscIdAsc(purchase.getUserId(), purchase.getId())
                .stream().filter(RefundViewService::isRefundLeg).toList();
        if (refunds.isEmpty()) return null;
        // Less its refunds only, not the shares people paid: ReportRows takes those off as well, and the
        // user's own share has its own line on a split bill.
        BigDecimal refunded = refunds.stream().map(Transaction::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        return new RefundViewDto(null,
                refunds.stream().map(r -> new RefundViewDto.Refund(r.getId(), r.getTxnDate(), r.getAmount())).toList(),
                RefundNetting.floorAtZero(purchase.getAmount().subtract(refunded)), isShared(purchase), null, false, false);
    }

    private boolean isShared(Transaction bill) {
        return splits.findByUserIdAndBillTxnId(bill.getUserId(), bill.getId()).isPresent()
                || !people.forUser(bill.getUserId()).sharesOf(bill.getId()).isEmpty();
    }

    private RefundViewDto ofRefund(Transaction refund, String oldReason) {
        UUID purchaseId = refund.getRefundOfTransactionId();
        Transaction purchase = purchaseId == null ? null : transactions.findById(purchaseId).orElse(null);
        if (purchase == null || !refund.getUserId().equals(purchase.getUserId())) return null;
        String shop = purchase.getMerchant();
        return new RefundViewDto(new RefundViewDto.Purchase(purchaseId,
                shop == null || shop.isBlank() ? purchase.getDescription() : shop,
                purchase.getTxnDate(), purchase.getAmount()),
                List.of(), null, false, reasonOf(refund, oldReason), false, false);
    }

    private static String reasonOf(Transaction refund, String oldReason) {
        Map<String, Object> stored = refund.getReconciliationExplanation();
        Object evidence = stored != null && stored.get("reason") instanceof Map<?, ?> reason ? reason.get("evidence") : null;
        return switch (String.valueOf(evidence)) { // RefundEvidence.Kind, or USER_CONFIRMED
            case "SAME_REFERENCE" -> "Both payments have the same reference number.";
            case "SAME_SHOP" -> "It came from the same shop.";
            case "SHOP_IN_TEXT" -> "The shop name is in the payment text.";
            case "REVERSAL_IN_DAYS" -> "The same amount came back within 3 days.";
            case "EMI_CONVERSION" -> "Your card changed this purchase to EMI.";
            case "USER_CONFIRMED" -> "You told us this.";
            default -> oldReason;
        };
    }

    /** Asked of the spending totals' own rule and not of the wording: a tax refund, or a payment the user
     *  called income, says "refund" and lowers nothing. */
    private boolean lowersSpending(Transaction credit) {
        UUID userId = credit.getUserId();
        return !RefundNetting.reportable(List.of(credit)).isEmpty() && FlowTotals.offsetsSpend(credit,
                inflowChoices.contextFor(userId, accounts.findByUserId(userId), categories.findByUserId(userId)));
    }

    private static boolean isRefundLeg(Transaction t) {
        return t.getReconciliationStatus() == Transaction.ReconciliationStatus.REFUND
                || t.getReconciliationStatus() == Transaction.ReconciliationStatus.REVERSAL;
    }
}
