package com.finora.transactions;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * What the details of a payment say about a refund. Filled in for one of three payments: a purchase that
 * was refunded ({@code refunds}, {@code youPaid}, {@code splitBill}), a refund linked to its purchase
 * ({@code purchase}, {@code reason}), or money in that the user said is no refund of the purchase Fynora
 * found, or was not sure about ({@code unlinkedByYou}, {@code lowersSpending}).
 *
 * @param youPaid        the purchase less its refunds, never negative: what spending counts for it when nobody shared it
 * @param splitBill      the user's own share is shown too, so {@code youPaid} is the bill after refund
 * @param reason         one plain sentence: why this is a refund of {@code purchase}
 * @param lowersSpending with no purchase to come off, it still lowers spending in its own month
 */
public record RefundViewDto(Purchase purchase, List<Refund> refunds, BigDecimal youPaid, boolean splitBill,
                            String reason, boolean unlinkedByYou, boolean lowersSpending) {

    public record Purchase(UUID id, String label, LocalDate date, BigDecimal amount) {}

    public record Refund(UUID id, LocalDate date, BigDecimal amount) {}
}
