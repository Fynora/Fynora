package com.finora.service;

import com.finora.service.AiInsightChecker.Token;
import com.finora.service.AiInsightFacts.Fact;
import com.finora.service.AiInsightFacts.FactSheet;
import com.finora.service.AiInsightFacts.Period;
import com.finora.service.AiInsightFacts.Subject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

import static com.finora.service.AiInsightChecker.containsAny;
import static com.finora.service.AiInsightChecker.tokens;
import static com.finora.service.AiInsightChecker.words;

/**
 * What an AI answer on the Insights page must pass on top of {@link AiInsightChecker}
 * (docs/superpowers/specs/2026-12-24-insights-redesign-design.md, section 12). The rules answer is already on
 * screen and is always right, so this leans towards rejecting: a rejected reply costs the reader nothing.
 *
 * <p>Two things beyond the shared checks. The answer is whole: every name the rules answer has, with its
 * figure. And each figure is used for what it is: a change as a change, one payment's size as one payment's
 * size, and "more often" or "the most" only where the figures say so.
 *
 * <p>Kept apart from the shared checker so that changing it never regenerates the stories and "Why?" texts.
 */
final class AiInsightAnswerChecker {

    private AiInsightAnswerChecker() {}

    /** Bump the last part when a rule or list here changes. v2 (2026-12-25): the reason for a rise must be said. */
    static final String POLICY_VERSION = AiInsightChecker.POLICY_VERSION + "-answer-v2";

    private static final List<String> SIZE_UP = List.of("larger", "bigger", "more expensive", "costlier", "dearer", "pricier", "cost more");
    private static final List<String> SIZE_DOWN = List.of("smaller", "cheaper", "less expensive", "cost less");
    private static final List<String> OFTEN_UP = List.of("more often", "more payments", "more frequent", "more frequently", "extra payments");
    private static final List<String> OFTEN_DOWN = List.of("less often", "fewer", "less frequent", "less frequently");
    private static final List<String> AS_OFTEN = List.of("as often", "same number");
    private static final String MADE_THE_DIFFERENCE = "made the difference";
    private static final List<String> SUPERLATIVES = List.of("most", "largest", "biggest", "highest", "top", "greatest");
    /** Claims of a share no fact gives. */
    private static final List<String> SHARES = List.of("most of", "mostly", "mainly", "main", "nearly", "almost", "majority", "largely");
    private static final List<String> TOTALITY = List.of("all", "only", "everything", "entire", "entirely", "whole", "every", "nobody", "nowhere");
    private static final List<String> NEGATIONS = List.of("not", "never", "without", "nor", "neither", "isn't", "wasn't", "weren't",
            "didn't", "don't", "doesn't", "hasn't", "haven't", "hadn't", "nothing", "none");
    private static final List<String> FULLY = List.of("full", "fully", "completely", "complete");
    private static final List<String> BACK = List.of("back", "refund", "refunds", "refunded", "returned");
    private static final Set<String> COMPARED_BY = Set.of("from", "than", "against");
    /** Said of these figures nowhere: a cause, a habit over months the page does not read, how big a change is, a judgement. */
    private static final List<String> UNFOUNDED = List.of(
            "because", "due", "caused", "cause", "reason", "driven", "thanks", "led", "drove", "behind",
            "again", "still", "always", "continued", "continues", "keeps", "trend", "habit", "regular", "regularly",
            "slightly", "sharply", "significantly", "considerably", "hugely", "huge", "massive", "a little", "a lot",
            "overspent", "overspending", "too much", "good", "great", "bad", "worrying", "unusual", "unusually", "unfortunately",
            "smallest", "lowest", "least", "duplicate", "mistake", "error", "wrong", "fraud");
    /** Who moved most, and nothing wider: "took the most" would be about the amount, which these answers do not rank. */
    private static final Pattern MOVED_MOST = Pattern.compile(
            "\\b(rose|grew|increased|climbed|up|fell|dropped|down|decreased) (by )?the most\\b|\\b(biggest|largest) (rise|increase|fall|drop|decrease)\\b");
    /** The rules call a tenth more or less "about the same" (InsightsPageMath's reasons), so words must not say otherwise. */
    private static final double CLEARLY_MORE = 1.1, CLEARLY_LESS = 0.9;

    static AiInsightReason check(AiInsightTemplate t, FactSheet sheet, InsightsQuestion question) {
        AiInsightReason shared = AiInsightChecker.check(t, sheet, false);
        if (shared != AiInsightReason.OK) return shared;
        Set<String> used = new HashSet<>();
        for (AiInsightTemplate.Sentence s : t.sentences()) {
            AiInsightReason reason = sentence(s.template(), sheet, question, used);
            if (reason != AiInsightReason.OK) return reason;
        }
        if (question == InsightsQuestion.MOST_GO && !inOrder(t, sheet)) return AiInsightReason.UNSUPPORTED_CLAIM;
        return isWhole(sheet, used) && saysWhy(t, sheet, used) ? AiInsightReason.OK : AiInsightReason.INCOMPLETE;
    }

    private static AiInsightReason sentence(String template, FactSheet sheet, InsightsQuestion question, Set<String> used) {
        List<Token> tokens = tokens(template);
        // A name or figure stands as "{}", so "took the most, {food.this_month} of" is never read as "most of".
        List<String> prose = tokens.stream().map(k -> k.word() == null ? "{}" : k.word()).toList();
        List<Fact> facts = new ArrayList<>();
        List<String> named = new ArrayList<>();
        for (Token k : tokens) {
            if (k.placeholder() == null) continue;
            used.add(k.placeholder());
            if (k.placeholder().contains(".")) facts.add(sheet.fact(k.placeholder()));
            else named.add(k.placeholder());
        }
        if (template.contains("[payee")) return AiInsightReason.UNKNOWN_FACT;
        // "a purchase sent back ...": a name that starts small cannot open a sentence.
        if (template.strip().startsWith("{") && !startsWell(shown(tokens.get(0), sheet))) {
            return AiInsightReason.SCHEMA_MISMATCH;
        }

        // What it is compared with is a named month or an average of named months, never "usual".
        if (containsAny(prose, AiInsightChecker.USUAL_WORDS)) return AiInsightReason.PERIOD_MISMATCH;
        for (int i = 0; i < tokens.size(); i++) {
            String id = tokens.get(i).placeholder();
            if (id == null) continue;
            String next = i + 1 < tokens.size() ? tokens.get(i + 1).word() : null;
            String display = shown(tokens.get(i), sheet).toLowerCase(Locale.ROOT);
            if (next != null && display.endsWith(" " + next)) return AiInsightReason.REPEATED_WORDS;
            AiInsightReason reason = figure(tokens, i, sheet, question);
            if (reason != AiInsightReason.OK) return reason;
        }

        boolean up = containsAny(prose, AiInsightChecker.UP_WORDS), down = containsAny(prose, AiInsightChecker.DOWN_WORDS);
        if (up || down) {
            Set<Integer> signs = signs(sheet, named, facts);
            if (signs.size() != 1 || up == down || !signs.contains(up ? 1 : -1)) return AiInsightReason.DIRECTION_MISMATCH;
        }

        String category = firstCategory(sheet);
        int size = clearly(sheet, category, InsightAnswerFacts.EACH, InsightAnswerFacts.EACH_BEFORE);
        int often = clearly(sheet, category, InsightAnswerFacts.PAYMENTS, InsightAnswerFacts.PAYMENTS_BEFORE);
        // One large payment lifts the average on its own: the others did not get bigger.
        if (sheet.fact(category + "." + InsightAnswerFacts.LARGEST) != null) size = 0;
        if ((containsAny(prose, SIZE_UP) && size != 1) || (containsAny(prose, SIZE_DOWN) && size != -1)
                || (containsAny(prose, OFTEN_UP) && often != 1) || (containsAny(prose, OFTEN_DOWN) && often != -1)) {
            return AiInsightReason.UNSUPPORTED_CLAIM;
        }
        boolean largest = facts.stream().anyMatch(f -> f.metric().equals(InsightAnswerFacts.LARGEST));
        boolean madeIt = containsAny(prose, List.of(MADE_THE_DIFFERENCE));
        // "Food had a single payment of 6,000" would say there were no others.
        if (madeIt && !largest || !madeIt && prose.contains("single")) return AiInsightReason.UNSUPPORTED_CLAIM;
        if (containsAny(prose, AS_OFTEN) && !(sheet.fact(category + "." + InsightAnswerFacts.PAYMENTS) != null && often == 0)) {
            return AiInsightReason.UNSUPPORTED_CLAIM;
        }
        // "about the same, at {food.each}": the figure after it says what stayed the same.
        int same = prose.indexOf("same");
        if (same >= 0 && !containsAny(prose, AS_OFTEN)) {
            String next = tokens.subList(same, tokens.size()).stream().map(Token::placeholder).filter(p -> p != null && p.contains("."))
                    .findFirst().orElse("");
            boolean sizeKnown = sheet.fact(category + "." + InsightAnswerFacts.LARGEST) == null;
            if (!(next.endsWith("." + InsightAnswerFacts.EACH) && sizeKnown && size == 0)) return AiInsightReason.UNSUPPORTED_CLAIM;
        }
        if (containsAny(prose, UNFOUNDED) || (prose.contains("new") && question != InsightsQuestion.NEW)) return AiInsightReason.UNSUPPORTED_CLAIM;
        if (containsAny(prose, List.of("most often")) && question != InsightsQuestion.MOST_OFTEN) return AiInsightReason.UNSUPPORTED_CLAIM;

        if (largest && !containsAny(prose, List.of("largest", "biggest", "single"))) return AiInsightReason.UNSUPPORTED_CLAIM;
        if (containsAny(prose, SHARES)) return AiInsightReason.UNSUPPORTED_CLAIM;
        if (containsAny(prose, SUPERLATIVES) && !largest) {
            // The lists are sent largest first. The category behind "Why was Food higher?" need not be the month's biggest rise.
            String about = named.stream().filter(n -> !n.equals(AiInsightFacts.MONTH.id()) && !n.equals(InsightAnswerFacts.EARLIER_ID))
                    .findFirst().orElse(null);
            boolean first = (InsightAnswerFacts.PAYEE_PREFIX + 1).equals(about)
                    || (question != InsightsQuestion.HIGHER && about != null && about.equals(category));
            String said = String.join(" ", prose);
            boolean rank = switch (question) {
                case HIGHER, LOWER -> MOVED_MOST.matcher(said).find();
                // The rules count payments here; who got the most money may be someone else.
                case MOST_OFTEN -> !containsAny(words(said.replace("most often", " ").replace("most frequently", " ")), SUPERLATIVES);
                // "Most went to Food" is a claim of more than half.
                default -> !prose.contains("most") || said.contains("the most");
            };
            if (!first || !rank || containsAny(prose, List.of("largest payment", "biggest payment", "highest payment", "top payment"))) {
                return AiInsightReason.UNSUPPORTED_CLAIM;
            }
        }
        boolean oneCategory = question == InsightsQuestion.MOST_GO && categories(sheet).size() == 1;
        if (!oneCategory && containsAny(words(String.join(" ", prose).replace("in all", " ")), TOTALITY)) return AiInsightReason.UNSUPPORTED_CLAIM;
        if (containsAny(prose, NEGATIONS)) return AiInsightReason.UNSUPPORTED_CLAIM;
        boolean noPayments = containsAny(prose, List.of("no payments", "no payment", "no spending"));
        if (prose.contains("no") && !(noPayments && question == InsightsQuestion.NEW && named.contains(InsightAnswerFacts.EARLIER_ID))) {
            return AiInsightReason.UNSUPPORTED_CLAIM;
        }
        if (question == InsightsQuestion.NEW && named.contains(InsightAnswerFacts.EARLIER_ID) && !noPayments) return AiInsightReason.UNSUPPORTED_CLAIM;
        boolean back = containsAny(prose, BACK);
        if (question == InsightsQuestion.MONEY_BACK ? !facts.isEmpty() && !back : back) return AiInsightReason.UNSUPPORTED_CLAIM;
        if (containsAny(prose, FULLY) && sheet.facts().stream().anyMatch(f -> f.metric().equals(InsightAnswerFacts.PAID))) {
            return AiInsightReason.UNSUPPORTED_CLAIM;
        }
        return AiInsightReason.OK;
    }

    /** One placeholder, by the words around it. */
    private static AiInsightReason figure(List<Token> tokens, int i, FactSheet sheet, InsightsQuestion question) {
        String id = tokens.get(i).placeholder();
        String before = i == 0 ? null : tokens.get(i - 1).word();
        if (id.equals(InsightAnswerFacts.EARLIER_ID)) {
            boolean fits = question == InsightsQuestion.NEW ? "in".equals(before) : before != null
                    && (COMPARED_BY.contains(before) || (Set.of("to", "with").contains(before) && i > 1 && "compared".equals(tokens.get(i - 2).word())));
            return fits ? AiInsightReason.OK : AiInsightReason.PERIOD_MISMATCH;
        }
        if (!id.contains(".")) return AiInsightReason.OK;
        Fact f = sheet.fact(id);
        List<String> near = wordsSinceLastPlaceholder(tokens, i);
        if (f.period() == Period.EARLIER && containsAny(near, AiInsightChecker.THIS_MONTH_PHRASES)) return AiInsightReason.PERIOD_MISMATCH;
        if (f.metric().equals(InsightAnswerFacts.CHANGE)) {
            // "Food came to 1,590" would give the change as the amount.
            List<String> around = new ArrayList<>(near.subList(Math.max(0, near.size() - 3), near.size()));
            if (i + 1 < tokens.size() && tokens.get(i + 1).word() != null) around.add(tokens.get(i + 1).word());
            if (!containsAny(around, AiInsightChecker.UP_WORDS) && !containsAny(around, AiInsightChecker.DOWN_WORDS)) {
                return AiInsightReason.UNSUPPORTED_CLAIM;
            }
        }
        if (f.metric().equals(InsightAnswerFacts.EACH) || f.metric().equals(InsightAnswerFacts.EACH_BEFORE)) {
            List<String> all = tokens.stream().filter(k -> k.word() != null).map(Token::word).toList();
            if (!containsAny(all, List.of("each", "per payment"))) return AiInsightReason.UNSUPPORTED_CLAIM;
        }
        // The month's total is never a category's own figure: "Food, 1,000 of 3,000", or a sentence naming none.
        if (f.subjectId().equals(AiInsightFacts.MONTH.id()) && categories(sheet).size() > 1) {
            boolean names = tokens.stream().anyMatch(k -> k.placeholder() != null && !k.placeholder().startsWith(AiInsightFacts.MONTH.id()));
            if (names && !partOf(tokens, i)) return AiInsightReason.FACT_BINDING;
        }
        // What was paid is not what came back.
        if (f.metric().equals(InsightAnswerFacts.PAID) && !partOf(tokens, i)) return AiInsightReason.UNSUPPORTED_CLAIM;
        return AiInsightReason.OK;
    }

    /** "{a figure} of {this}", or "out of". */
    private static boolean partOf(List<Token> tokens, int i) {
        if (i < 2 || !"of".equals(tokens.get(i - 1).word())) return false;
        Token ahead = "out".equals(tokens.get(i - 2).word()) && i > 2 ? tokens.get(i - 3) : tokens.get(i - 2);
        return ahead.placeholder() != null && ahead.placeholder().contains(".");
    }

    /** Categories first named in the order they were sent, largest first: "after that came ..." is only true then. */
    private static boolean inOrder(AiInsightTemplate t, FactSheet sheet) {
        List<String> all = categories(sheet);
        List<String> met = t.sentences().stream().flatMap(s -> tokens(s.template()).stream()).map(Token::placeholder)
                .filter(all::contains).distinct().toList();
        return met.equals(all.stream().filter(met::contains).toList());
    }

    /** Which ways the figures of a sentence moved: its names' changes, and any pair it compares. */
    private static Set<Integer> signs(FactSheet sheet, List<String> named, List<Fact> facts) {
        Set<Integer> signs = new HashSet<>();
        Set<String> subjects = new HashSet<>(named);
        facts.forEach(f -> subjects.add(f.subjectId()));
        for (String s : subjects) {
            Fact change = sheet.fact(s + "." + InsightAnswerFacts.CHANGE);
            if (change != null) signs.add(change.value().signum());
        }
        for (Fact f : facts) {
            if (f.metric().equals(InsightAnswerFacts.EACH_BEFORE)) signs.add(moved(sheet, f.subjectId(), InsightAnswerFacts.EACH, f.metric()));
            if (f.metric().equals(InsightAnswerFacts.PAYMENTS_BEFORE)) signs.add(moved(sheet, f.subjectId(), InsightAnswerFacts.PAYMENTS, f.metric()));
        }
        return signs;
    }

    /** 1, -1 or 0; 0 too when the sheet does not have both. */
    private static int moved(FactSheet sheet, String subject, String now, String before) {
        Fact a = sheet.fact(subject + "." + now), b = sheet.fact(subject + "." + before);
        return a == null || b == null ? 0 : Integer.signum(a.value().compareTo(b.value()));
    }

    /** Each payment about what it was before, by the same measure the check uses. */
    static boolean sameSize(FactSheet sheet) {
        return clearly(sheet, firstCategory(sheet), InsightAnswerFacts.EACH, InsightAnswerFacts.EACH_BEFORE) == 0;
    }

    static boolean sameNumber(FactSheet sheet) {
        return clearly(sheet, firstCategory(sheet), InsightAnswerFacts.PAYMENTS, InsightAnswerFacts.PAYMENTS_BEFORE) == 0;
    }

    /** {@link #moved}, but 0 when the two are about the same. */
    private static int clearly(FactSheet sheet, String subject, String now, String before) {
        int way = moved(sheet, subject, now, before);
        if (way == 0) return 0;
        double ratio = sheet.fact(subject + "." + now).value().doubleValue() / sheet.fact(subject + "." + before).value().doubleValue();
        return ratio >= CLEARLY_MORE ? 1 : ratio <= CLEARLY_LESS ? -1 : 0;
    }

    /** Everyone the rules answer names, each with a figure; and every change. */
    private static boolean isWhole(FactSheet sheet, Set<String> used) {
        for (Subject s : sheet.subjects()) {
            if (s.equals(AiInsightFacts.MONTH)) continue;
            if (!used.contains(s.id())) return false;
            List<Fact> own = sheet.facts().stream().filter(f -> f.subjectId().equals(s.id())).toList();
            if (!own.isEmpty() && own.stream().noneMatch(f -> used.contains(f.id()))) return false;
        }
        for (Fact f : sheet.facts()) {
            if (Set.of(InsightAnswerFacts.CHANGE, InsightAnswerFacts.PAID, InsightAnswerFacts.LARGEST, "came_back").contains(f.metric())
                    && !used.contains(f.id())) return false;
        }
        return true;
    }

    /** The reason the rules answer gives for a rise, in words and with its figures: figures alone leave the reader to work it out. */
    private static boolean saysWhy(AiInsightTemplate t, FactSheet sheet, Set<String> used) {
        InsightAnswerFacts.Rise rise = InsightAnswerFacts.rise(sheet);
        List<String> said = t.sentences().stream().flatMap(s -> tokens(s.template()).stream())
                .map(k -> k.word() == null ? "{}" : k.word()).toList();
        boolean often = containsAny(said, OFTEN_UP), larger = containsAny(said, SIZE_UP);
        return switch (rise) {
            case NOT_CLEAR -> true;
            case ONE_LARGE -> containsAny(said, List.of(MADE_THE_DIFFERENCE));
            case MORE_OFTEN -> often && gives(sheet, used, InsightAnswerFacts.PAYMENTS, InsightAnswerFacts.PAYMENTS_BEFORE, InsightAnswerFacts.EACH);
            case LARGER -> larger && gives(sheet, used, InsightAnswerFacts.EACH, InsightAnswerFacts.EACH_BEFORE, InsightAnswerFacts.PAYMENTS);
            case BOTH -> often && larger && gives(sheet, used, InsightAnswerFacts.PAYMENTS, InsightAnswerFacts.PAYMENTS_BEFORE,
                    InsightAnswerFacts.EACH, InsightAnswerFacts.EACH_BEFORE);
        };
    }

    private static boolean gives(FactSheet sheet, Set<String> used, String... metrics) {
        return sheet.facts().stream().filter(f -> List.of(metrics).contains(f.metric())).allMatch(f -> used.contains(f.id()));
    }

    private static List<String> categories(FactSheet sheet) {
        return sheet.subjects().stream().map(Subject::id).filter(id -> !id.equals(AiInsightFacts.MONTH.id())
                && !id.equals(InsightAnswerFacts.EARLIER_ID) && !id.startsWith(InsightAnswerFacts.PAYEE_PREFIX)).toList();
    }

    private static String firstCategory(FactSheet sheet) {
        return categories(sheet).stream().findFirst().orElse(null);
    }

    private static String shown(Token placeholder, FactSheet sheet) {
        String id = placeholder.placeholder();
        return id.contains(".") ? sheet.fact(id).display() : sheet.subject(id).displayName();
    }

    private static boolean startsWell(String name) {
        return !name.isBlank() && !Character.isLowerCase(name.strip().charAt(0));
    }

    private static List<String> wordsSinceLastPlaceholder(List<Token> tokens, int i) {
        List<String> out = new ArrayList<>();
        for (int k = i - 1; k >= 0 && tokens.get(k).word() != null; k--) out.add(0, tokens.get(k).word());
        return out;
    }
}
