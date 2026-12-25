package com.finora.service;

import com.finora.entity.Transaction;
import com.finora.util.BankActivityCategory;
import com.finora.util.CounterpartyIdentity;
import com.finora.util.CounterpartyType;
import com.finora.util.MoneyBackWords;

import java.math.BigDecimal;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * What proves that a credit gives money back for one particular purchase
 * (docs/superpowers/specs/2026-12-25-refund-link-evidence-design.md).
 *
 * <p>A refund word alone proves nothing about WHICH purchase: it used to link a food refund to rent.
 * Something has to name the payment (the same reference) or the shop. Leaving a doubtful refund
 * unlinked is the safer error, because its wording still lowers spending in its own month.
 *
 * <p>Pure: reads rows, changes nothing.
 */
public final class RefundEvidence {

    private RefundEvidence() {}

    /** Strongest first: a purchase that qualifies in more than one way is recorded under the first. */
    public enum Kind { SAME_REFERENCE, SAME_SHOP, SHOP_IN_TEXT, REVERSAL_IN_DAYS, EMI_CONVERSION }

    /**
     * A purchase the credit could be for: on the same account, on or before the credit, inside the
     * refund window, and with enough left to cover it. The caller has checked all of that.
     *
     * @param left            what earlier refunds have not already given back
     * @param sharedReference the 12-digit reference both rows print, or null
     */
    public record Purchase(Transaction row, BigDecimal left, String sharedReference) {}

    /** The purchases {@code credit} may be linked to, each with what proves it. Choosing between
     *  several is the caller's job. */
    public static Map<UUID, Kind> qualifying(Transaction credit, boolean onCard, List<Purchase> purchases) {
        boolean reversalWord = MoneyBackWords.looksLikeReversal(credit.getDescription());
        boolean moneyBackWord = reversalWord || MoneyBackWords.looksLikeRefund(credit.getDescription());
        // With no such word, a shop's credit is money back only when an organisation sent it (a
        // person's is a repayment or their share) and it is not interest, which is earned.
        boolean shopAloneCounts = isFromAnOrganisation(credit)
                && !BankActivityCategory.isInterestEarned(credit.getDescription(), credit.getTxnType());
        boolean emiConversion = onCard && FlowClassifier.namesEmiConversion(credit.getDescription());

        List<Purchase> atShop = moneyBackWord || shopAloneCounts ? atSameShop(credit, purchases, true) : List.of();
        long reversible = reversalWord ? purchases.stream().filter(p -> isReversible(credit, p)).count() : 0;

        Map<UUID, Kind> found = new LinkedHashMap<>();
        for (Purchase p : purchases) {
            boolean exact = isExact(credit, p);
            Kind kind = null;
            if (p.sharedReference() != null) {
                kind = Kind.SAME_REFERENCE;
            } else if (atShop.contains(p) && (exact || (moneyBackWord && atShop.size() == 1))) {
                kind = hasSameShopLabel(credit, p.row()) ? Kind.SAME_SHOP : Kind.SHOP_IN_TEXT;
            } else if (reversible == 1 && isReversible(credit, p)) {
                kind = Kind.REVERSAL_IN_DAYS;
            } else if (emiConversion && exact) {
                kind = Kind.EMI_CONVERSION;
            }
            if (kind != null) found.put(p.row().getId(), kind);
        }
        return found;
    }

    /**
     * The purchases at the shop the credit came from, by its label or by its name in the credit's
     * text. When the text fits two different shops, neither is taken.
     *
     * @param needsMoneyBackWord whether a shop named in the text must have the refund or reversal
     *                           word joined to it ("EXAMPLESHOPREFUND"). False only for a question
     *                           the user answers, where a wrong guess changes nothing.
     */
    public static List<Purchase> atSameShop(Transaction credit, List<Purchase> purchases, boolean needsMoneyBackWord) {
        List<String> runs = runsThatCanName(credit, needsMoneyBackWord);
        long shopsNamed = purchases.stream().filter(p -> isNamedInText(runs, p.row(), needsMoneyBackWord))
                .map(p -> p.row().getMerchant().trim().toLowerCase(Locale.ROOT)).distinct().count();
        return purchases.stream()
                .filter(p -> hasSameShopLabel(credit, p.row())
                        || (shopsNamed == 1 && isNamedInText(runs, p.row(), needsMoneyBackWord)))
                .toList();
    }

    private static boolean hasSameShopLabel(Transaction credit, Transaction purchase) {
        return isSameMerchant(purchase, credit) && !isGatewayName(credit.getMerchant())
                && !hasSharedSenderId(credit);
    }

    /** An id that is there but names no one payee: a gateway's own, or a masked or cut one. A row
     *  with no id at all says nothing about a gateway, so its label still counts. */
    private static boolean hasSharedSenderId(Transaction credit) {
        String key = credit.getCounterpartyKey();
        return key != null && !key.isBlank() && !CounterpartyIdentity.identifiesOnePayee(key);
    }

    private static boolean isGatewayName(String merchant) {
        return !CounterpartyIdentity.identifiesOnePayee("name:" + merchant.trim().toLowerCase(Locale.ROOT));
    }

    /** The runs of letters in the credit's text that could name a shop. Read once per credit, and
     *  none for most credits, so a long ledger costs nothing here. */
    private static List<String> runsThatCanName(Transaction credit, boolean needsMoneyBackWord) {
        if (credit.getDescription() == null) return List.of();
        return Arrays.stream(letterRuns(credit.getDescription()))
                .filter(run -> !needsMoneyBackWord || holdsMoneyBackWord(run)).toList();
    }

    private static boolean holdsMoneyBackWord(String letters) {
        return letters.contains("refund") || letters.contains("revers");
    }

    private static boolean isNamedInText(List<String> runs, Transaction purchase, boolean needsMoneyBackWord) {
        if (runs.isEmpty() || purchase.getCounterpartyType() != CounterpartyType.BUSINESS) return false;
        String shop = firstWord(purchase.getMerchant());
        if (shop.length() < ReconciliationPolicy.MIN_SHOP_WORD_LETTERS || isGatewayName(purchase.getMerchant())) return false;
        for (String run : runs) {
            if (!run.startsWith(shop)) continue;
            // After the shop's name, so a shop whose own name holds the word is not read as refunding.
            if (!needsMoneyBackWord || holdsMoneyBackWord(run.substring(shop.length()))) return true;
        }
        return false;
    }

    private static String firstWord(String merchant) {
        if (merchant == null) return "";
        for (String run : letterRuns(merchant)) if (!run.isEmpty()) return run;
        return "";
    }

    private static String[] letterRuns(String text) {
        return text.toLowerCase(Locale.ROOT).split("[^a-z]+");
    }

    private static boolean isExact(Transaction credit, Purchase p) {
        return p.row().getAmount().compareTo(credit.getAmount()) == 0;
    }

    private static boolean isReversible(Transaction credit, Purchase p) {
        return isExact(credit, p) && ChronoUnit.DAYS.between(p.row().getTxnDate(), credit.getTxnDate())
                <= ReconciliationPolicy.REVERSAL_ONLY_WINDOW_DAYS;
    }

    /** Null (a row never typed) reads as UNKNOWN, as the column's default does. */
    static boolean isFromAnOrganisation(Transaction t) {
        CounterpartyType type = t.getCounterpartyType();
        if (type == null) return false;
        return switch (type) {
            case BUSINESS, FINANCIAL_INSTITUTION, GOVERNMENT -> true;
            case PERSON, UNKNOWN -> false;
        };
    }

    static boolean isSameMerchant(Transaction expense, Transaction income) {
        return expense.getMerchant() != null && !expense.getMerchant().isBlank()
                && expense.getMerchant().equalsIgnoreCase(income.getMerchant());
    }
}
