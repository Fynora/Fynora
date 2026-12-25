package com.finora.inflow;

import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.people.ReportRows;
import com.finora.repository.TransactionRepository;
import com.finora.service.ReconciliationPolicy;
import com.finora.service.ReconciliationService;
import com.finora.service.RefundEvidence;
import com.finora.util.CounterpartyType;
import com.finora.util.MoneyBackWords;
import com.finora.util.PayeeLabel;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * The purchase a credit may be giving money back for, so "Money not counted yet" can ask one clear
 * question (docs/superpowers/specs/2026-12-25-refund-link-evidence-design.md). A guess is good enough
 * here, and only here: nothing changes until the user says yes.
 */
@Component
public class RefundSuggestions {

    /** Nearest first; on one day the closest amount, and then a fixed order, so a reload asks the same. */
    private static final Comparator<RefundEvidence.Purchase> NEAREST = Comparator
            .comparing((RefundEvidence.Purchase p) -> p.row().getTxnDate()).reversed()
            .thenComparing(RefundEvidence.Purchase::left)
            .thenComparing(p -> p.row().getId());

    private final TransactionRepository transactions;
    private final ReportRows reportRows;

    public RefundSuggestions(TransactionRepository transactions, ReportRows reportRows) {
        this.transactions = transactions;
        this.reportRows = reportRows;
    }

    /** By credit id; a credit with no likely purchase is not in it. Reads the ledger once for them all. */
    public Map<UUID, InflowDtos.RefundSuggestionDto> forCredits(UUID userId, Collection<Transaction> credits,
                                                                List<Account> accounts) {
        Set<UUID> cards = accounts.stream().filter(a -> a.getAccountType() == Account.Type.CREDIT_CARD)
                .map(Account::getId).collect(Collectors.toSet());
        List<Transaction> asked = credits.stream().filter(c -> mayBeARefund(c, cards.contains(c.getAccountId()))).toList();
        if (asked.isEmpty()) return Map.of();

        LocalDate first = asked.stream().map(Transaction::getTxnDate).min(Comparator.naturalOrder()).orElseThrow();
        LocalDate last = asked.stream().map(Transaction::getTxnDate).max(Comparator.naturalOrder()).orElseThrow();
        List<Transaction> rows = transactions.findByUserIdAndTxnDateBetweenAndAccountIdIn(userId,
                first.minusDays(ReconciliationPolicy.REFUND_WINDOW_DAYS), last,
                asked.stream().map(Transaction::getAccountId).collect(Collectors.toSet()));
        Map<UUID, BigDecimal> refunded = refundedByPurchase(userId, rows, last);

        // The spending totals' own rows, so a card bill or money lent is not asked about as a purchase.
        Map<UUID, List<RefundEvidence.Purchase>> byAccount = new HashMap<>();
        for (Transaction t : reportRows.reportable(userId, rows, ReportRows.Window.NONE)) {
            if (t.getTxnType() != Transaction.Type.EXPENSE || t.isTransfer()
                    || t.getReconciliationStatus() != Transaction.ReconciliationStatus.OK) continue;
            BigDecimal left = t.getAmount().subtract(refunded.getOrDefault(t.getId(), BigDecimal.ZERO));
            byAccount.computeIfAbsent(t.getAccountId(), a -> new ArrayList<>()).add(new RefundEvidence.Purchase(t, left, null));
        }

        Map<UUID, InflowDtos.RefundSuggestionDto> out = new HashMap<>();
        for (Transaction credit : asked) {
            List<RefundEvidence.Purchase> possible = byAccount.getOrDefault(credit.getAccountId(), List.of()).stream()
                    .filter(p -> !p.row().getTxnDate().isBefore(
                            credit.getTxnDate().minusDays(ReconciliationPolicy.REFUND_WINDOW_DAYS)))
                    .filter(p -> p.left().compareTo(credit.getAmount()) >= 0)
                    // What "Yes" would refuse is never asked.
                    .filter(p -> ReconciliationService.refundPairRefusal(credit, p.row()) == null)
                    .toList();
            RefundEvidence.atSameShop(credit, possible, false).stream().min(NEAREST).ifPresent(p ->
                    out.put(credit.getId(), new InflowDtos.RefundSuggestionDto(p.row().getId(),
                            PayeeLabel.of(p.row(), "Unknown payee"), p.row().getTxnDate(), p.row().getAmount(),
                            p.left().subtract(credit.getAmount()))));
        }
        return out;
    }

    /**
     * Not a credit whose text already says refund (it lowers spending as it is), nor one the user
     * answered "Not this purchase" or "Not sure", nor a person's. An unknown sender is asked about only
     * on a card, where a credit with no name is most often a shop's.
     */
    private static boolean mayBeARefund(Transaction credit, boolean onCard) {
        if (credit.getRefundRejectedAt() != null || MoneyBackWords.looksLikeRefund(credit.getDescription())
                || MoneyBackWords.looksLikeReversal(credit.getDescription())) return false;
        CounterpartyType from = credit.getCounterpartyType();
        if (from == null || from == CounterpartyType.UNKNOWN) return onCard;
        return from != CounterpartyType.PERSON;
    }

    private Map<UUID, BigDecimal> refundedByPurchase(UUID userId, List<Transaction> rows, LocalDate readUpTo) {
        Map<UUID, BigDecimal> refunded = new HashMap<>();
        List<Transaction> all = new ArrayList<>(rows);
        all.addAll(transactions.findByUserIdAndRefundOfTransactionIdIsNotNullAndTxnDateAfter(userId, readUpTo));
        for (Transaction t : all) {
            if (t.getRefundOfTransactionId() == null) continue;
            if (t.getReconciliationStatus() != Transaction.ReconciliationStatus.REFUND
                    && t.getReconciliationStatus() != Transaction.ReconciliationStatus.REVERSAL) continue;
            refunded.merge(t.getRefundOfTransactionId(), t.getAmount(), BigDecimal::add);
        }
        return refunded;
    }
}
