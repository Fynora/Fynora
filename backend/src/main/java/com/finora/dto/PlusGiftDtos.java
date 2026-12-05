package com.finora.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.UUID;

/** Admin "Gift Plus" (PlusGiftService). */
public final class PlusGiftDtos {

    private PlusGiftDtos() {}

    /** POST /api/v1/admin/users/{id}/plus-gift. */
    public record GrantPlusGiftRequest(
            @Min(value = 1, message = "A gift runs for 1 to 12 months")
            @Max(value = 12, message = "A gift runs for 1 to 12 months")
            int months,
            @NotBlank(message = "Reason is required")
            @Size(max = 200, message = "Reason must be at most 200 characters")
            String reason
    ) {}

    /**
     * The customer's most recent gift, and whether a new one can be given. Every gift field is null
     * when the customer has never had one. {@code running} is false once the end date has passed.
     * {@code blockedReason} is null exactly when a new gift can be given now.
     */
    public record PlusGiftStateDto(
            UUID giftId,
            boolean running,
            Instant startedAt,
            Instant endsAt,
            Instant emailSentAt,
            String blockedReason
    ) {}
}
