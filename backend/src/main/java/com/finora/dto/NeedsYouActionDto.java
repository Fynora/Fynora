package com.finora.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

/**
 * One row of "Needs you": something waiting on the customer, with everything of its kind in one row.
 *
 * @param kind     what it is; a list holds each kind once at most, in this order. A client leaves out a kind it does
 *                 not know
 * @param count    how many there are
 * @param name     the account or category that leads the row, null when the kind names none
 * @param date     CARD_BILL: the day it is due. STATEMENT: the last day that account's statements cover. Null otherwise
 * @param amount   CARD_BILL: what is owed, null when nothing ever stated it. LOW_BALANCE: the balance.
 *                 BUDGET_REACHED: how far over the limit, zero at the limit. Null otherwise
 * @param targetId what to open: the account, or the category for BUDGET_REACHED. Null when there is no one thing
 */
public record NeedsYouActionDto(Kind kind, int count, String name, LocalDate date, BigDecimal amount, UUID targetId) {

    public enum Kind { CARD_BILL, LOW_BALANCE, BUDGET_REACHED, PAYMENTS_TO_SORT, DUPLICATES, STATEMENT }
}
