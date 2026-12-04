package com.finora.payee;

import com.finora.util.CounterpartyType;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * Payee joins (design 2026-12-01). A payee is always named by one of its payments, never by its key:
 * a key is a guess from the narration, and the apps are never sent one.
 */
public final class PayeeJoinDtos {

    private PayeeJoinDtos() {}

    /** For one payment: whether joining is offered, whether this payee can be joined, and the spellings
     *  already joined to its person (each with the join that brought it, to undo). */
    public record JoinsView(boolean joinsOffered, boolean canJoin, List<JoinedPayee> joined) {}

    public record JoinedPayee(UUID id, String label, int payments) {}

    /** A payee the payment's payee could be joined to: its newest payment stands for it. A person typed in
     *  by name (people spec Part 5) has no payment of their own: {@code anchorTxnId} is null and
     *  {@code mainKey} names them. Older apps ignore {@code mainKey}. */
    public record JoinCandidate(UUID anchorTxnId, String label, int payments, LocalDate latest, String mainKey) {}

    /** The payee to join to: {@code mainTxnId}, one of its payments, or {@code mainKey}, a person typed in
     *  by name. Exactly one. */
    public record JoinPreviewRequest(@NotNull UUID txnId, UUID mainTxnId, @Size(max = 200) String mainKey) {}

    /** {@code whoType}: the answer to "Who is this?" when the preview asked it; null for "Not sure". */
    public record JoinRequest(@NotNull UUID txnId, UUID mainTxnId, CounterpartyType whoType, @Size(max = 200) String mainKey) {}

    /**
     * What a join would do. {@code askWho}: the two do not show the same type, so the confirm step asks
     * "Who is this?", with {@code suggestedType} (the main payee's) chosen. {@code balanceJoined} is read
     * from the ledger with the join in place: paid-back money is capped at zero per person, so it can
     * differ from the sum of {@code balancesNow}.
     */
    public record JoinPreview(int payments, boolean askWho, CounterpartyType suggestedType, List<String> notes,
                          List<JoinBalance> balancesNow, BigDecimal balanceJoined) {}

    public record JoinBalance(String label, BigDecimal owedToUser) {}

    /** {@code alreadyJoined}: the two were already one payee, and nothing changed. */
    public record JoinDto(UUID id, boolean alreadyJoined) {}

    /** What undoing a join would leave: each side's balance, and why it may differ from before. */
    public record JoinUndoPreview(List<JoinBalance> balancesAfter, BigDecimal balanceNow, List<String> notes) {}
}
