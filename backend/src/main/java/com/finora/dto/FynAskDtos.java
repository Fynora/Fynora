package com.finora.dto;

import com.finora.service.FynCard;

import java.util.List;

/** Ask Fyn without AI: tapped questions, the opening screen and past chats (docs/superpowers/specs/
 *  2026-12-25-ask-fyn-redesign-design.md). The typed chat's own types are in {@link FynChatDtos}. */
public class FynAskDtos {

    /**
     * An answer as it was given, and as it is kept with the chat.
     *
     * @param note           what the statements behind it hold or lack. Always show it: an app leaves out a
     *                       card whose shape it does not know, and the sentence alone does not say what is
     *                       missing. Null when nothing is known, or when the sentence already says it
     * @param offerStatement whether adding a statement would fill what is missing
     * @param cards          empty when there is nothing to show under the sentence
     */
    public record FynAnswer(String sentence, String note, boolean offerStatement, List<FynCard> cards) {
        public FynAnswer {
            cards = cards == null ? List.of() : List.copyOf(cards);
        }
    }
}
