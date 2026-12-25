package com.finora.service;

import java.math.BigDecimal;
import java.math.RoundingMode;

/** Money as a Fyn sentence writes it: whole rupees, grouped as the apps group them, with a minus sign
 *  that {@link AiInsightFacts#displayFor} leaves off. */
final class FynRupees {

    private FynRupees() {}

    static String of(BigDecimal amount) {
        String shown = AiInsightFacts.displayFor(AiInsightFacts.Unit.RUPEES, null, amount, null);
        return amount.setScale(0, RoundingMode.HALF_UP).signum() < 0 ? "-" + shown : shown;
    }
}
