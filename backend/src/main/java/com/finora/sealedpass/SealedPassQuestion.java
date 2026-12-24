package com.finora.sealedpass;

/** The questions a pass can carry. Each is answered from the friend's own statement only. */
public enum SealedPassQuestion {
    SMALL_PAYMENTS("How much do small payments add up to?"),
    WHERE_IT_WENT("Where did most of the money go?"),
    EATING_OUT("What did eating out really cost?");

    private final String text;

    SealedPassQuestion(String text) { this.text = text; }

    /** The question as emails write it; the apps carry their own copy of these words. */
    public String text() { return text; }
}
