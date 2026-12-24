package com.finora.sealedpass;

import java.security.SecureRandom;
import java.util.Locale;

/** Pass codes: 10 characters, none that can be mistaken for another (no 0/O, 1/I/L). */
public final class SealedPassCodes {

    private static final String ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    static final int LENGTH = 10;
    private static final SecureRandom RANDOM = new SecureRandom();

    private SealedPassCodes() {}

    public static String next() {
        StringBuilder code = new StringBuilder(LENGTH);
        for (int i = 0; i < LENGTH; i++) code.append(ALPHABET.charAt(RANDOM.nextInt(ALPHABET.length())));
        return code.toString();
    }

    /** The code as stored, from however it was typed; null when it cannot be a pass code. */
    public static String normalize(String typed) {
        if (typed == null) return null;
        String code = typed.replaceAll("[\\s-]", "").toUpperCase(Locale.ROOT);
        if (code.length() != LENGTH) return null;
        return code.chars().allMatch(c -> ALPHABET.indexOf(c) >= 0) ? code : null;
    }
}
