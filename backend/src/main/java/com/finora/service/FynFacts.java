package com.finora.service;

import com.finora.service.FynCard.Row;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.UnaryOperator;

/**
 * What the AI may put in a sentence about one spending answer, each under the name it has to use for it.
 *
 * @param told       what the AI reads: a shop is {@link #UNSEEN}, a person's name is hidden
 * @param shown      what the person reads in its place; the same keys as {@code told}
 * @param chosen     whether the answer is about categories the person named
 * @param shops      whether the names are shops and people, rather than categories
 * @param oneLargest whether {@code name1} is larger than every other
 */
record FynFacts(Map<String, String> told, Map<String, String> shown, boolean chosen, boolean shops, boolean oneLargest) {

    /** Told in place of a name that is not sent. */
    static final String UNSEEN = "a name you cannot see";

    private static final int MAX_NAMES = 5;

    /**
     * Empty when there is no figure to write a sentence about.
     *
     * @param tellCategory what the AI is told a category is called: {@link #UNSEEN} for one it may not know of
     */
    static Optional<FynFacts> of(FynLookupResult result, List<String> chosen, UnaryOperator<String> tellCategory) {
        FynCard card = result.card();
        if (card == null || card.total() == null || card.total().amount().signum() < 0) return Optional.empty();
        Map<String, String> told = new LinkedHashMap<>();
        Map<String, String> shown = new LinkedHashMap<>();
        if (!chosen.isEmpty()) {
            shown.put("subject", FynSpendingLookup.joined(chosen));
            told.put("subject", FynSpendingLookup.joined(chosen.stream().map(tellCategory).toList()));
        }
        both(told, shown, "period", card.period());
        both(told, shown, "total", FynRupees.of(card.total().amount()));
        Integer payments = card.total().payments();
        if (payments != null && payments > 0) {
            both(told, shown, "payments", payments + (payments == 1 ? " payment" : " payments"));
        }
        change(card).ifPresent(c -> both(told, shown, "change", c));

        // A note says money was left out or came back: the rows then do not add up to the total, and a
        // sentence with both in it would not either.
        boolean shops = chosen.size() == 1;
        List<Row> rows = !card.notes().isEmpty() || card.rows().stream().anyMatch(r -> r.amount().signum() < 0) ? List.of()
                : card.rows().stream().filter(r -> r.amount().signum() > 0)
                        .sorted(Comparator.comparing(Row::amount, Comparator.reverseOrder())).limit(MAX_NAMES).toList();
        for (int i = 0; i < rows.size(); i++) {
            Row row = rows.get(i);
            shown.put("name" + (i + 1), row.label());
            told.put("name" + (i + 1), shops ? UNSEEN : tellCategory.apply(row.label()));
            both(told, shown, "amount" + (i + 1), FynRupees.of(row.amount()));
        }
        boolean oneLargest = !rows.isEmpty()
                && (rows.size() == 1 || rows.get(0).amount().compareTo(rows.get(1).amount()) > 0);
        return Optional.of(new FynFacts(told, shown, !chosen.isEmpty(), shops, oneLargest));
    }

    /** Whether there is more to say than the server's own sentence says. */
    boolean worthWording() {
        return told.containsKey("name1") || told.containsKey("change");
    }

    /** Against the month before, when the answer is about one month and the statements hold all of both. */
    private static Optional<String> change(FynCard card) {
        List<Row> months = card.months();
        if (months.size() < 2) return Optional.empty();
        Row now = months.get(months.size() - 1);
        Row before = months.get(months.size() - 2);
        if (!now.label().equals(card.period()) || now.partial() || before.partial()
                || now.amount() == null || before.amount() == null) {
            return Optional.empty();
        }
        // Between the figures as they are written, so that the three of them add up on the screen.
        BigDecimal difference = whole(now.amount()).subtract(whole(before.amount()));
        return Optional.of(difference.signum() == 0 ? "the same as " + before.label()
                : FynRupees.of(difference.abs()) + (difference.signum() > 0 ? " more than " : " less than ") + before.label());
    }

    private static BigDecimal whole(BigDecimal amount) {
        return amount.setScale(0, RoundingMode.HALF_UP);
    }

    private static void both(Map<String, String> told, Map<String, String> shown, String name, String value) {
        told.put(name, value);
        shown.put(name, value);
    }
}
