package com.finora.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * One Insights row to "Check later" (V388): the kind and key {@code LookAtRowDto.key} is made of. Every
 * kind that can be marked "Got it" on the list, plus a new repeating payment, which can wait but is
 * answered rather than dismissed.
 */
public record InsightSavedRowDto(
        @NotNull @Pattern(regexp = "CATEGORY_HIGH|AMOUNT_CHANGED|CARD_STATEMENT_MISSING"
                + "|SHARE_CHECK|LENT_CHECK|PAYBACK_CHECK|SETTLE|EVERY_MONTH|ALWAYS_PERSON|LEFTOVER_CHECK"
                + "|REPAY_CHECK|SETTLE_OWED|PART_CHECK|REPEAT_CHECK"
                + "|EQUAL_PAYMENTS|BANK_CHARGE|PRICE_CHANGE|NEW_RECURRING") String kind,
        @NotBlank @Size(max = 300) String itemKey) {}
