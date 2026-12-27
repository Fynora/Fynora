package com.finora.transactions;

import java.math.BigDecimal;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * The amounts a search keyword stands for, when it reads as one: "450" is every amount from 450.00 to
 * 450.99, since the list shows whole rupees, and "450.50" is exactly that. Both ends included.
 */
record KeywordAmount(BigDecimal from, BigDecimal to) {

    /** The most digits before the point an amount can have (TransactionService's own limit is
     *  999,999,999.99). Longer is a bank reference, not money. */
    private static final Pattern AMOUNT = Pattern.compile("[0-9]{1,9}(\\.[0-9]{1,2})?");
    private static final BigDecimal UP_TO_THE_NEXT_RUPEE = new BigDecimal("0.99");

    static Optional<KeywordAmount> of(String keyword) {
        if (keyword == null) return Optional.empty();
        String digits = keyword.trim();
        if (digits.startsWith("₹")) digits = digits.substring(1).trim();
        digits = digits.replace(",", "");
        if (!AMOUNT.matcher(digits).matches()) return Optional.empty();
        BigDecimal from = new BigDecimal(digits).setScale(2);
        return Optional.of(new KeywordAmount(from, digits.contains(".") ? from : from.add(UP_TO_THE_NEXT_RUPEE)));
    }
}
