package com.finora.service;

import io.swagger.v3.oas.annotations.media.Schema;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/**
 * What a Fyn answer shows under its sentence: figures the server worked out, never the AI. Kept with the
 * chat, so an old answer keeps the figures it was given.
 *
 * @param kind     which lookup made it: SPENDING, BUDGETS or BALANCE
 * @param period   the dates it is about, in words
 * @param rows     what the total is made of, in the order to show it
 * @param months   one entry a month, oldest first; empty unless the shape is MONTHS
 * @param total    the figure the answer is about, or null when there is none to give
 * @param notes    what a person needs to know to read the figures
 * @param coverage what the statements behind it hold
 * @param asOf     the day the answer was made, in the person's own time zone
 */
public record FynCard(String kind, String title, String period, Shape shape, List<Row> rows, List<Row> months,
                      Row total, List<String> notes, FynCoverage coverage, LocalDate asOf) {

    /** Plain rows, rows with bars, or a column for each month. An app that does not know a shape leaves the
     *  card out: the sentence is a full answer on its own. */
    @Schema(name = "FynCardShape")
    public enum Shape { ROWS, BARS, MONTHS }

    /**
     * @param amount   null only for a month with no payment and no statement: unknown, never ₹0
     * @param limit    a budget's limit; null for anything else
     * @param payments how many payments make the amount; null where that says nothing
     * @param detail   more about the row, in words; null for none
     * @param partial  for a month: its statements do not hold all of it
     */
    @Schema(name = "FynCardRow")
    public record Row(String label, BigDecimal amount, BigDecimal limit, Integer payments, String detail, boolean partial) {

        static Row of(String label, BigDecimal amount, Integer payments) {
            return new Row(label, amount, null, payments, null, false);
        }
    }
}
