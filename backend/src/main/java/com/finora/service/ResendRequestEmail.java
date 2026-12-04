package com.finora.service;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * The words of the email that asks a customer stuck on an upload to send their statement again
 * (StuckCustomerResendService, NotificationType.IMPORT_RESEND_REQUESTED). One place, so the preview
 * an admin reads before sending and the email the customer gets cannot say different things.
 *
 * <p>Approved by Sid on 2026-12-04: the email sent by hand on 29 November, with the date and first
 * name filled in. Step 2 says "If it asks for a password" because the same steps reach a customer
 * whose file has none; the "Keep password and send for review" button is offered for a
 * password-protected PDF the reader could not read, and the paragraph after the steps covers the
 * case where it does not appear.
 */
public final class ResendRequestEmail {

    private ResendRequestEmail() {}

    public static final String SUBJECT = "Let's get your statement into Fynora";

    /** What the admin preview shows instead of the customer's name, which the page never shows. */
    public static final String NAME_PLACEHOLDER = "[first name]";

    private static final DateTimeFormatter DAY_MONTH = DateTimeFormatter.ofPattern("d MMMM", Locale.ENGLISH);

    /**
     * The email, as text. Plain strings: the HTML builder escapes each one.
     *
     * @param greeting   "Hi Asha," or "Hi there," -- see {@link #greeting}
     * @param intro      the paragraphs before the steps
     * @param steps      the numbered steps
     * @param after      the paragraphs after the steps
     * @param signOff    the last line
     */
    public record ResendEmailContent(String subject, String greeting, List<String> intro, List<String> steps,
                          List<String> after, String signOff) {}

    /**
     * @param firstName the customer's first name, or null when none is known
     * @param failedOn  the day (India time) of the customer's latest failed upload
     * @param webUrl    where the web app's Import page is
     */
    public static ResendEmailContent content(String firstName, LocalDate failedOn, String webUrl) {
        return new ResendEmailContent(
                SUBJECT,
                greeting(firstName),
                List.of(
                        "Thanks for trying Fynora! We saw that your statement upload on " + DAY_MONTH.format(failedOn)
                                + " didn't go through, and we'd love to get it working for you.",
                        "Our team gives statements like yours a personal check, so every transaction lands exactly"
                                + " right. Send it to us once and we'll take care of the rest. It takes about a minute:"),
                List.of(
                        "Open Fynora, go to Import, and choose the same statement.",
                        "If it asks for a password, enter it, then tap Upload statement.",
                        "When you see \"We'd like to take a closer look\", tap Keep password and send for review.",
                        "We'll check it within 48 hours and let you know as soon as it's ready."),
                List.of(
                        "Your password is stored encrypted and used only for this statement. You can remove it any"
                                + " time in Settings > Data.",
                        "Don't see that button? Make sure the app is up to date, or try it on the web at " + webUrl
                                + ". If it still doesn't appear, just reply to this email and we'll sort it out with you.",
                        "Thanks again for choosing Fynora. We're glad you're here."),
                "Team Fynora");
    }

    /** "Hi Asha," from the first word of the full name; "Hi there," when there is none. */
    static String greeting(String firstName) {
        return firstName == null || firstName.isBlank() ? "Hi there," : "Hi " + firstName.strip() + ",";
    }

    /** Titles a full name may start with; the greeting uses the name after them. "Sri" is left out
     *  on purpose: it is often part of a given name ("Sri Harsha"). */
    private static final Set<String> TITLES = Set.of("mr", "mrs", "ms", "miss", "mx", "dr", "prof", "shri", "smt");

    private static final String NAME_WORD = "[\\p{L}\\p{M}][\\p{L}\\p{M}'’.\\-]*";

    /**
     * The given name to greet, from the account's full name, or null for "Hi there,". Leading titles
     * ("Mr.", "Dr", "Smt") are skipped; an initial ("A", "A.", "A.K.") is not a name to greet by. Only
     * letters, marks, apostrophes, hyphens and dots count, so a name typed as an email address or a
     * number greets as "Hi there," rather than with the text itself. A name typed all in capitals or
     * all in small letters is written with a capital at the start of each part ("MARY-ANN" and
     * "mary-ann" both become "Mary-Ann"); a mixed-case name is kept exactly as typed.
     */
    public static String firstNameOf(String fullName) {
        if (fullName == null || fullName.isBlank()) return null;
        String[] words = fullName.strip().split("\\s+");
        int i = 0;
        while (i < words.length && TITLES.contains(words[i].replace(".", "").toLowerCase(Locale.ROOT))) i++;
        if (i == words.length) return null;
        String first = words[i];
        if (first.length() > 40 || !first.matches(NAME_WORD)) return null;
        // "A." and "A.K." are initials, and "A" alone is one too: none is a name to greet by.
        String letters = first.replaceAll("['’\\-]", "");
        if (first.contains(".") || letters.codePointCount(0, letters.length()) < 2) return null;
        return tidyCase(first);
    }

    /** "ASHA" and "asha" become "Asha", with a capital after each hyphen or apostrophe; mixed case
     *  is the person's own choice and is kept. A script without letter case is unchanged. */
    static String tidyCase(String word) {
        boolean allUpper = word.equals(word.toUpperCase(Locale.ROOT));
        boolean allLower = word.equals(word.toLowerCase(Locale.ROOT));
        if (!allUpper && !allLower) return word;
        StringBuilder out = new StringBuilder(word.length());
        boolean startOfPart = true;
        for (int at = 0; at < word.length(); ) {
            int cp = word.codePointAt(at);
            out.appendCodePoint(startOfPart ? Character.toTitleCase(cp) : Character.toLowerCase(cp));
            startOfPart = cp == '-' || cp == '\'' || cp == '’';
            at += Character.charCount(cp);
        }
        return out.toString();
    }
}
