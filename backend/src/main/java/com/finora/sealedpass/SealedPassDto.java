package com.finora.sealedpass;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.LocalDate;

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
     * {@code received} is the pass this person claimed from a friend, or null.
     */
    public record MyPassesDto(boolean enabled, boolean canSend, String blockedReason, int passesLeft,
                              LocalDate nextPassesOn, int sentThisMonth, int usedThisMonth, int rewardsThisYear,
                              int rewardLimit, int friendDays, int senderDays, ReceivedPassDto received) {}

    /** {@code senderFirstName} is null when the sender has deleted their account or gave no usable name. */
    public record ReceivedPassDto(SealedPassQuestion question, String senderFirstName, int friendDays,
                                  int senderDays, boolean used) {}

    /** What anyone holding the link may see. Closed for any reason: every other field is null. */
    public record PassPreviewDto(boolean open, String senderFirstName, SealedPassQuestion question,
                                 Integer friendDays, Integer senderDays, LocalDate lastDay) {

        static final PassPreviewDto CLOSED = new PassPreviewDto(false, null, null, null, null, null);
    }
}
