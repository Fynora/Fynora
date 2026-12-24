package com.finora.sealedpass;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** The sealed pass API. An unknown question or step name fails deserialization and is refused with 400. */
public final class SealedPassDto {

    private SealedPassDto() {}

    public record CreatePassRequest(@NotNull SealedPassQuestion question) {}

    public record ClaimPassRequest(@NotBlank @Size(max = 40) String code) {}

    public enum PassSeenStep {
        OPENED,
        NOT_READY
    }

    public record PassSeenRequest(@NotNull PassSeenStep step) {}

    /** {@code lastDay}: the India date the link stops working. */
    public record CreatedPassDto(String code, SealedPassQuestion question, int friendDays, int senderDays,
                                 LocalDate lastDay, int passesLeft) {}

    /**
     * The Refer and earn screen. {@code blockedReason} is PHONE, STATEMENT, NONE_LEFT or null.
     * {@code friendDays} and {@code senderDays} are what a pass made now would give.
     * {@code received} is the pass this person claimed from a friend, or null. {@code links}, newest first.
     */
    public record MyPassesDto(boolean enabled, boolean canSend, String blockedReason, int passesLeft,
                              LocalDate nextPassesOn, int sentThisMonth, int usedThisMonth, int rewardsThisYear,
                              int rewardLimit, int friendDays, int senderDays, ReceivedPassDto received,
                              List<PassLinkDto> links) {}

    /** A link the sender made that has not reached its last day, so one never sent is not lost. Whether
     *  a friend has claimed it is not said. */
    public record PassLinkDto(String code, SealedPassQuestion question, LocalDate lastDay) {}

    /** {@code senderFirstName} is null when the sender has deleted their account or gave no usable name. */
    public record ReceivedPassDto(SealedPassQuestion question, String senderFirstName, int friendDays,
                                  int senderDays, boolean used) {}

    /**
     * {@code state}: NO_PASS; SEALED (no statement saved yet); READY; REMOVED (the statement or its
     * account was deleted, so there is nothing to answer from). {@code answer}, {@code from} and
     * {@code to} are given only when READY. {@code plusGiven} is false when the same file had already
     * earned Plus through another pass. {@code plusWaiting}: it starts when the Plus they have ends,
     * so {@code plusUntil} is not known yet.
     */
    public record PassAnswerDto(String state, SealedPassQuestion question, SealedPassAnswers.PassAnswer answer,
                                LocalDate from, LocalDate to, LocalDate plusUntil, boolean plusWaiting,
                                boolean plusGiven, List<UUID> statementImportIds) {}

    /** What anyone holding the link may see. Closed for any reason: every other field is null. */
    public record PassPreviewDto(boolean open, String senderFirstName, SealedPassQuestion question,
                                 Integer friendDays, Integer senderDays, LocalDate lastDay) {

        static final PassPreviewDto CLOSED = new PassPreviewDto(false, null, null, null, null, null);
    }
}
