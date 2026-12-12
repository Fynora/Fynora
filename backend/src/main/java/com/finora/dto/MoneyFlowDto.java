package com.finora.dto;

import com.finora.service.MoneyFlowMath;
import io.swagger.v3.oas.annotations.media.Schema;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

/**
 * One month as a flow: what came in, what it was spent on, what was kept. The dashboard and Reports both send
 * this, so a client picks its sentence from {@code result} and {@code reach.code} and never compares amounts.
 *
 * @param month           "yyyy-MM"
 * @param reach           how much of the month the statements cover
 * @param kept            income less expense; negative when more went out than came in
 * @param uncounted       money in that is not yet known to be income, in neither income nor expense
 * @param uncountedReason the FlowReason carrying most of it, null when there is none
 * @param invested        money moved into investments this month; not spending, so it sits inside what was kept
 * @param shown           the whole rupees to show; the exact amounts beside it are for opening and comparing
 * @param categories      what expense is made of, largest first, then by name. The exact amounts add up to
 *                        expense and the shown ones to shown.expense. No investments.
 */
public record MoneyFlowDto(String month, MoneyFlowMath.MoneyFlowResult result, MonthReachDto reach, BigDecimal income,
                           BigDecimal expense, BigDecimal kept, BigDecimal uncounted, int uncountedCount,
                           String uncountedReason, BigDecimal invested, MoneyFlowMath.Shown shown, List<Category> categories) {

    /**
     * @param id        null for payments with no category, or one since deleted ("Uncategorized")
     * @param givenBack refunds and shares of bills already taken off {@code amount}: the category's payments
     *                  add up to the two together
     */
    @Schema(name = "MoneyFlowCategory")
    public record Category(UUID id, String name, BigDecimal amount, long shown, BigDecimal givenBack, long givenBackShown) {}
}
