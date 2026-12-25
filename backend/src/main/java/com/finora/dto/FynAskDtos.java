package com.finora.dto;

import com.finora.service.FynCard;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.util.List;
import java.util.UUID;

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

    /** What a tapped question can look up. */
    public enum Lookup { SPENDING, BUDGETS, BALANCE }

    /**
     * A question to tap. The app draws {@code text} and sends the rest back as it is.
     *
     * @param categories empty for every category; only {@code SPENDING} uses it
     * @param from       {@code yyyy-MM}; null for a lookup that is not about a month
     */
    public record FynQuestion(String text, Lookup lookup, List<String> categories, String from, String to) {}

    /** @param conversationId the chat to add to, or null for a new one */
    public record FynAskRequest(@NotNull(message = "lookup is required") Lookup lookup,
                                @Size(max = 20, message = "Too many categories")
                                List<@NotBlank(message = "A category needs a name")
                                @Size(max = 100, message = "Category name is too long") String> categories,
                                String from, String to, UUID conversationId) {}

    /**
     * @param question the question as it was kept, in the server's words
     * @param reply    a full answer on its own: the sentence, and what is missing behind it
     * @param next     up to two questions to offer under the answer
     */
    public record FynAskResponse(UUID conversationId, UUID messageId, String question, String reply, FynAnswer answer,
                                 List<FynQuestion> next) {}
}
