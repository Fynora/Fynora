package com.finora.transactions;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

/**
 * The totals over a filtered transaction list. {@code count} is how many payments the list holds, and
 * {@code spending} and {@code received} are what Reports would say for the same payments, so a payment
 * can be counted in the first and not in the others: see {@code notCounted}.
 *
 * <p>{@code spending} is the sum of {@code categories}. It is not always the sum of {@code buckets}: a
 * refund that matches no purchase lowers its own category, never below zero, and each bucket stops at zero
 * by itself, as each month on Reports does.
 *
 * @param categories  largest spending first; every category with a listed payment is here, at zero when
 *                    nothing was spent in it
 * @param buckets     oldest first, only the months or days with something in them
 * @param friendBills the person's part of bills friends paid, already in {@code spending}: no payment in
 *                    the list shows it
 */
public record TransactionSummaryDto(int count, BigDecimal spending, BigDecimal received,
                                    List<CategoryTotal> categories, List<Bucket> buckets,
                                    NotCounted notCounted, BigDecimal friendBills) {

    /** {@code categoryId} is null for payments with no category. */
    public record CategoryTotal(UUID categoryId, BigDecimal spending, int count) {}

    /** {@code period} is yyyy-MM for a month and yyyy-MM-dd for a day. */
    public record Bucket(String period, BigDecimal spending, BigDecimal received, int count,
                         List<CategoryTotal> categories) {}

    /** {@code count}: listed payments that are in no figure (transfers, duplicates, linked refunds, loans,
     *  money paid back, dates in the future), without the waiting ones. {@code waiting} and
     *  {@code waitingCount}: listed money in that nobody has said is income yet. */
    public record NotCounted(int count, BigDecimal waiting, int waitingCount) {}
}
