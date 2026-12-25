package com.finora.service;

/**
 * An answer worked out without any AI.
 *
 * @param answered false when the question could not be looked up, an unknown category for example
 * @param sentence a full answer on its own
 * @param card     null when {@code answered} is false or there is nothing to show
 */
public record FynLookupResult(boolean answered, String sentence, FynCard card) {

    static FynLookupResult notAnswered(String sentence) {
        return new FynLookupResult(false, sentence, null);
    }
}
