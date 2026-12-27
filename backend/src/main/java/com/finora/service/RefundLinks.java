package com.finora.service;

import com.finora.entity.Transaction;
import com.finora.util.CounterpartyType;
import com.finora.util.MoneyBackWords;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.BooleanSupplier;

/**
 * The refund links that already exist when a reconciliation starts: which of them still can be true, and
 * which of their payments the transfer pass may take. {@link RefundEvidence} decides new links.
 *
 * <p>Built once per run, before the transfer pass, over the rows that run reads.
 */
public final class RefundLinks {

    private final Map<UUID, List<Transaction>> creditsByPurchase = new HashMap<>();

    RefundLinks(Collection<Transaction> rows) {
        for (Transaction t : rows) {
            if (isLinked(t)) creditsByPurchase.computeIfAbsent(t.getRefundOfTransactionId(), id -> new ArrayList<>()).add(t);
        }
    }

    /** The status decides, not the pointer alone: a row can still name a purchase it was once linked to. */
    public static boolean isLinked(Transaction credit) {
        return credit.getRefundOfTransactionId() != null
                && (credit.getReconciliationStatus() == Transaction.ReconciliationStatus.REFUND
                || credit.getReconciliationStatus() == Transaction.ReconciliationStatus.REVERSAL);
    }

    /**
     * Takes the link off the credit. What it had answered about the payment is open again, so a row that
     * was waiting for a category before the link waits again, unless something else explains it.
     *
     * @param explainedByUser asked only when it matters: whether the user answered for this credit's sender
     */
    public static void clear(Transaction credit, BooleanSupplier explainedByUser) {
        credit.setRefundOfTransactionId(null);
        if (credit.getReconciliationStatus() == Transaction.ReconciliationStatus.REFUND
                || credit.getReconciliationStatus() == Transaction.ReconciliationStatus.REVERSAL) {
            credit.setReconciliationStatus(Transaction.ReconciliationStatus.OK);
        }
        credit.setReconciliationExplanation(null);
        if (credit.isReviewClearedByInflowAnswer() && !credit.isCategoryManuallySet() && !explainedByUser.getAsBoolean()) {
            credit.setNeedsCategoryReview(true);
            credit.setReviewClearedByInflowAnswer(false);
        }
    }

    /** The refunds linked to this purchase. */
    List<Transaction> creditsOf(Transaction purchase) {
        return creditsByPurchase.getOrDefault(purchase.getId(), List.of());
    }

    void forget(Transaction credit) {
        creditsByPurchase.values().forEach(credits -> credits.remove(credit));
    }

    /**
     * The credits whose link can no longer be true, whoever made it: an edit put the refund before its
     * purchase, made it more than the purchase, or turned one of them the other way; or the purchase is a
     * transfer or is gone. Left linked, their money is in no total. When several refunds no longer fit in
     * one purchase, the user's own come first, then the earliest.
     *
     * @param everyRowRead false for a run that read only some dates: a purchase it does not have is not gone
     */
    List<Transaction> impossible(Map<UUID, Transaction> rowsById, boolean everyRowRead) {
        List<Transaction> out = new ArrayList<>();
        creditsByPurchase.forEach((purchaseId, credits) -> {
            Transaction purchase = rowsById.get(purchaseId);
            if (purchase == null) {
                if (everyRowRead) out.addAll(credits);
                return;
            }
            BigDecimal left = purchase.getAmount();
            for (Transaction credit : credits.stream().sorted(USERS_OWN_THEN_EARLIEST).toList()) {
                boolean fits = purchase.getTxnType() == Transaction.Type.EXPENSE && !purchase.isTransfer()
                        && credit.getTxnType() == Transaction.Type.INCOME
                        && !credit.getTxnDate().isBefore(purchase.getTxnDate())
                        && credit.getAmount().compareTo(left) <= 0;
                if (fits) left = left.subtract(credit.getAmount());
                else out.add(credit);
            }
        });
        return out;
    }

    private static final Comparator<Transaction> USERS_OWN_THEN_EARLIEST = Comparator
            .comparing((Transaction t) -> !isTheUsersWord(t)).thenComparing(Transaction::getTxnDate).thenComparing(Transaction::getId);

    /**
     * Whether the transfer pass may take this payment. An equal amount and the word "payment" are not
     * enough against money that came back for a purchase: a refund paired with an unrelated bill took the
     * bill out of spending and put the purchase back in.
     *
     * @param proven the pair rests on more than that: the same bank reference on both sides, an account the
     *               user named as theirs, or a card's own "payment received" line
     */
    boolean mayBecomeTransfer(Transaction t, boolean proven) {
        List<Transaction> links = isLinked(t) ? List.of(t) : creditsOf(t);
        if (links.stream().anyMatch(RefundLinks::isTheUsersWord)) return false;
        if (proven) return true;
        if (t.getTxnType() == Transaction.Type.INCOME && saysMoneyBack(t)) return false;
        return links.stream().allMatch(RefundLinks::isOnlyTheSameBank);
    }

    private static boolean isTheUsersWord(Transaction credit) {
        return ReconciliationExplanation.USER_CONFIRMED.equals(evidenceOf(credit));
    }

    /** Money sent to a bank and back reads the same as money moved to the user's account there: only the
     *  bank's name joins the two, and the other account's statement knows better. */
    private static boolean isOnlyTheSameBank(Transaction credit) {
        return RefundEvidence.Kind.SAME_SHOP.name().equals(evidenceOf(credit))
                && credit.getCounterpartyType() == CounterpartyType.FINANCIAL_INSTITUTION && !saysMoneyBack(credit);
    }

    private static boolean saysMoneyBack(Transaction t) {
        return MoneyBackWords.looksLikeRefund(t.getDescription()) || MoneyBackWords.looksLikeReversal(t.getDescription());
    }

    private static Object evidenceOf(Transaction credit) {
        Map<String, Object> explanation = credit.getReconciliationExplanation();
        return explanation != null && explanation.get("reason") instanceof Map<?, ?> reason ? reason.get("evidence") : null;
    }
}
