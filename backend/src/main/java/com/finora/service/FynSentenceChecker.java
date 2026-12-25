package com.finora.service;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Lets a sentence the AI wrote through only when the server can prove it. The AI writes {@code {total}} and
 * {@code {name1}}; this fills them in.
 *
 * <p>The words it may use are a short list, not everything but a list of bad ones: advice, forecasts, praise,
 * "not", "only", "per" and a number written as a word are all refused because nobody put them there. What the
 * words cannot settle, the order of the figures does: a name has its own amount beside it, and never shares a
 * sentence with the total. A refused sentence costs nothing, since the server has one of its own.
 */
final class FynSentenceChecker {

    private static final int MAX_LENGTH = 400;
    private static final Pattern PLACEHOLDER = Pattern.compile("\\{([a-z]+[1-5]?)}");
    /** What may stand between placeholders once they are taken out. */
    private static final Pattern PLAIN = Pattern.compile("[A-Za-z, ]*");
    private static final Pattern ROW_FACT = Pattern.compile("(name|amount)([1-5])");
    private static final Set<String> WORDS = Set.of("a", "an", "the", "and", "at", "by", "for", "in", "of", "on", "to", "with",
            "was", "were", "is", "are", "that", "this", "it", "which", "you", "your", "went", "spent", "took", "spending",
            "total", "altogether", "category", "largest", "biggest", "followed", "then", "also");
    /** A category can hold investments, which are not spending. */
    private static final Set<String> SPENDING_WORDS = Set.of("spent", "spending");
    private static final Set<String> LARGEST_WORDS = Set.of("largest", "biggest");

    private FynSentenceChecker() {}

    /** The text with its figures filled in, or empty when any part of it cannot be proved. */
    static Optional<String> render(String text, FynFacts facts) {
        if (text == null) return Optional.empty();
        String written = text.strip();
        if (written.length() > MAX_LENGTH || !written.endsWith(".")) return Optional.empty();
        List<String> sentences = List.of(written.split("\\.", -1));
        // The last piece is what follows the last full stop: nothing.
        sentences = sentences.subList(0, sentences.size() - 1);
        if (sentences.size() > 2) return Optional.empty();

        Set<String> used = new HashSet<>();
        for (int i = 0; i < sentences.size(); i++) {
            List<String> names = placeholders(sentences.get(i), facts);
            if (names == null || !names.stream().allMatch(used::add)) return Optional.empty();
            boolean aboutRows = names.stream().anyMatch(n -> ROW_FACT.matcher(n).matches());
            boolean ok = aboutRows ? i == 1 && rowsAreInOrder(names) && largestIsTheFirst(sentences.get(i), facts)
                    : words(sentences.get(i)).stream().noneMatch(LARGEST_WORDS::contains);
            if (!ok) return Optional.empty();
            if (i == 0 && !(names.contains("total") && names.contains("period")
                    && (!facts.chosen() || names.contains("subject")))) {
                return Optional.empty();
            }
        }
        Matcher m = PLACEHOLDER.matcher(written);
        return Optional.of(m.replaceAll(p -> Matcher.quoteReplacement(facts.shown().get(p.group(1)))));
    }

    /** The placeholders in the order written; null when the sentence has none, one that is not a fact, two with
     *  nothing between them, or a word or sign that is not allowed. */
    private static List<String> placeholders(String sentence, FynFacts facts) {
        List<String> names = new ArrayList<>();
        Matcher m = PLACEHOLDER.matcher(sentence);
        int after = 0;
        while (m.find()) {
            if (!facts.shown().containsKey(m.group(1))) return null;
            if (!names.isEmpty() && sentence.substring(after, m.start()).isBlank()) return null;
            names.add(m.group(1));
            after = m.end();
        }
        if (names.isEmpty() || !PLAIN.matcher(PLACEHOLDER.matcher(sentence).replaceAll(" ")).matches()) return null;
        for (String word : words(sentence)) {
            if (!WORDS.contains(word)) return null;
            if (facts.chosen() && SPENDING_WORDS.contains(word)) return null;
            if (facts.shops() && word.equals("category")) return null;
        }
        return names;
    }

    /** Names and amounts only, in pairs, the first row first, every pair the same way round. */
    private static boolean rowsAreInOrder(List<String> names) {
        if (names.size() % 2 != 0) return false;
        String first = names.get(0).startsWith("name") ? "name" : "amount";
        String second = first.equals("name") ? "amount" : "name";
        for (int i = 0; i < names.size(); i += 2) {
            int row = i / 2 + 1;
            if (!names.get(i).equals(first + row) || !names.get(i + 1).equals(second + row)) return false;
        }
        return true;
    }

    /** With several rows the word has to come before the first one is finished: after that it reads as being
     *  about the next. */
    private static boolean largestIsTheFirst(String sentence, FynFacts facts) {
        if (words(sentence).stream().noneMatch(LARGEST_WORDS::contains)) return true;
        if (!facts.oneLargest()) return false;
        List<Integer> ends = PLACEHOLDER.matcher(sentence).results().map(java.util.regex.MatchResult::end).toList();
        return ends.size() == 2 || words(sentence.substring(ends.get(1))).stream().noneMatch(LARGEST_WORDS::contains);
    }

    private static List<String> words(String sentence) {
        return List.of(PLACEHOLDER.matcher(sentence).replaceAll(" ").toLowerCase(Locale.ROOT).split("[^a-z]+")).stream()
                .filter(w -> !w.isEmpty()).toList();
    }
}
