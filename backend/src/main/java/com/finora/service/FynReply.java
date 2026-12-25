package com.finora.service;

import com.finora.dto.FynAskDtos.FynAnswer;
import com.finora.service.FynCoverage.CoverageStatus;

import java.util.List;
import java.util.Objects;
import java.util.stream.Collectors;

/**
 * What came of one or more lookups, as an answer to give.
 *
 * @param answer for an app that shows cards
 * @param text   a full answer on its own, for one that does not. That a month is complete needs no saying there;
 *               what is missing does
 */
record FynReply(FynAnswer answer, String text) {

    static FynReply of(FynLookupResult result) {
        return of(List.of(result), result.sentence());
    }

    /** @param sentence what to say about them all, in place of their own sentences */
    static FynReply of(List<FynLookupResult> results, String sentence) {
        List<FynCard> cards = results.stream().map(FynLookupResult::card).filter(Objects::nonNull).toList();
        String note = notes(cards.stream().map(FynCard::coverage).toList(), sentence);
        String missing = notes(cards.stream().map(FynCard::coverage).filter(c -> c.status() != CoverageStatus.COMPLETE).toList(),
                sentence);
        return new FynReply(new FynAnswer(sentence, note, cards.stream().anyMatch(c -> c.coverage().offerStatement()), cards),
                missing == null ? sentence : sentence + " " + missing);
    }

    /** Each once, and none that the sentence already is. */
    private static String notes(List<FynCoverage> coverages, String sentence) {
        String notes = coverages.stream().map(FynCoverage::note).filter(Objects::nonNull).distinct()
                .filter(n -> !sentence.contains(n)).collect(Collectors.joining(" "));
        return notes.isEmpty() ? null : notes;
    }
}
