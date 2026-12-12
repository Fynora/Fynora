package com.finora.dto;

import io.swagger.v3.oas.annotations.media.Schema;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * How much of a month the customer's statements cover, read from the periods printed on them. A customer can
 * also have an account they never added, so nothing here says a month is complete.
 *
 * @param from            the first day of the month the figures cover; null when nothing covers any of it
 * @param through         the newest day of the month any account covers; null as above
 * @param trackedAccounts how many accounts the month was judged on
 * @param behind          accounts whose statements stop before the month ends, earliest first. While the month is
 *                        still going, only those that stop before another account does
 * @param unchecked       accounts with payments in the month but no printed period (a CSV, a cash wallet)
 */
public record MonthReachDto(Code code, LocalDate from, LocalDate through, int trackedAccounts,
                            List<BehindAccount> behind, List<String> unchecked) {

    public enum Code {
        /** The printed periods of every account reach the end of the month. */
        REACHES_END,
        /** Some account has no printed period, so whether every payment is here cannot be told. */
        UNKNOWN,
        /** The month is not over yet, where the customer lives. */
        ONGOING,
        /** A hole between statements, an account that stops short, or a first month that starts late. */
        STATEMENTS_MISSING
    }

    /** @param through the last day that account's statements cover */
    @Schema(name = "MonthReachBehindAccount")
    public record BehindAccount(UUID accountId, String name, LocalDate through) {}
}
