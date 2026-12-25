package com.finora.service;

import com.finora.dto.FynAskDtos.Lookup;
import com.finora.integrations.anthropic.LlmClient.LlmTool;
import com.finora.integrations.anthropic.LlmClient.ToolUse;
import com.finora.service.FynMonths.Range;

import java.time.YearMonth;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.BiFunction;
import java.util.function.Function;

/**
 * What the AI may choose for a typed question, and what its choice comes to. Nothing it passes on is trusted: a
 * category has to be one of the person's own and a month has to be a month, and what is not is said to be unclear,
 * never repeated.
 */
final class FynLookupTools {

    static final String SPENDING = "LOOK_UP_SPENDING";
    static final String BUDGETS = "LOOK_UP_BUDGETS";
    static final String BALANCE = "LOOK_UP_BALANCE";
    static final String NO_LOOKUP = "NO_LOOKUP";
    static final int MAX_LOOKUPS = 3;

    private static final String NO_CATEGORY = "I could not match that to one of your categories.";
    private static final String NO_MONTH = "I could not tell which month you mean.";
    private static final String TOO_MANY = "I can look up three things at a time.";

    private static final Map<String, Object> CATEGORIES = Map.of("type", "array", "items", Map.of("type", "string"),
            "description", "Names from the user's list of categories, exactly as written there. Leave out for all spending.");
    private static final Map<String, Object> FROM = Map.of("type", "string",
            "description", "First month. YYYY-MM, or only MM when the user named a month without a year.");
    private static final Map<String, Object> TO = Map.of("type", "string",
            "description", "Last month, in the same form. The same as from for one month.");

    static final List<LlmTool> TOOLS = List.of(
            new LlmTool(SPENDING, "What the user spent in a month or a run of months: in total by category, or on up to five "
                    + "of their categories.", schema(ordered("categories", CATEGORIES, "from", FROM, "to", TO), List.of())),
            new LlmTool(BUDGETS, "How much of the user's monthly budgets is used this month.", schema(ordered("category",
                    Map.of("type", "string", "description", "One name from the list, for that budget only.")), List.of())),
            new LlmTool(BALANCE, "The user's balance now, in bank accounts and wallets.", schema(Map.of(), List.of())),
            new LlmTool(NO_LOOKUP, "Use when none of the lookups answers the question.", schema(ordered("reason",
                    Map.of("type", "string", "enum", List.of("GREETING", "THANKS", "HELP", "ADVICE", "WHICH_CATEGORY", "OTHER"),
                            "description", "ADVICE: asks what to do with money, or what will happen. WHICH_CATEGORY: two or more "
                                    + "categories fit equally well; name them. HELP: asks what you can do."),
                    "categories", CATEGORIES, "from", FROM, "to", TO), List.of("reason"))));

    private FynLookupTools() {}

    /** One lookup to run. Categories are the person's own names; the months are set for spending only. */
    record Wanted(Lookup lookup, List<String> categories, YearMonth from, YearMonth to) {}

    /**
     * @param lookups up to three, each once, in the order asked
     * @param unclear what could not be made out of the rest, as sentences
     * @param reason  why there is nothing to look up; null when there is something
     * @param options for WHICH_CATEGORY: a question for each
     */
    record Choice(List<Wanted> lookups, List<String> unclear, String reason, List<Wanted> options) {}

    /**
     * @param ownCategory what the AI called a category to the person's own name for it, or null
     * @param months      two months as the AI wrote them to the ones meant, or null
     */
    static Choice read(List<ToolUse> uses, Function<String, String> ownCategory, BiFunction<Object, Object, Range> months) {
        Set<Wanted> lookups = new LinkedHashSet<>();
        Set<String> unclear = new LinkedHashSet<>();
        String reason = null;
        List<Wanted> options = List.of();
        for (ToolUse use : uses) {
            Map<String, Object> input = use.input() == null ? Map.of() : use.input();
            switch (use.name()) {
                case BALANCE -> lookups.add(new Wanted(Lookup.BALANCE, List.of(), null, null));
                case BUDGETS -> {
                    List<String> category = own(input.get("category"), ownCategory);
                    if (category.contains(null)) unclear.add(NO_CATEGORY);
                    else lookups.add(new Wanted(Lookup.BUDGETS, category, null, null));
                }
                case SPENDING -> {
                    List<String> categories = own(input.get("categories"), ownCategory);
                    Range range = months.apply(input.get("from"), input.get("to"));
                    if (categories.contains(null)) unclear.add(NO_CATEGORY);
                    else if (range == null) unclear.add(NO_MONTH);
                    else lookups.add(new Wanted(Lookup.SPENDING, categories, range.from(), range.to()));
                }
                case NO_LOOKUP -> {
                    reason = String.valueOf(input.get("reason"));
                    if (reason.equals("WHICH_CATEGORY")) {
                        Range range = months.apply(input.get("from"), input.get("to"));
                        options = range == null ? List.of() : own(input.get("categories"), ownCategory).stream()
                                .filter(Objects::nonNull)
                                .map(c -> new Wanted(Lookup.SPENDING, List.of(c), range.from(), range.to())).toList();
                    }
                }
                default -> reason = "OTHER";
            }
        }
        // One category that fits is not a choice to put to the person.
        if (options.size() == 1 && lookups.isEmpty()) lookups.add(options.get(0));
        if (lookups.size() > MAX_LOOKUPS) unclear.add(TOO_MANY);
        boolean some = !lookups.isEmpty() || !unclear.isEmpty();
        if (!some && (reason == null || reason.equals("WHICH_CATEGORY") && options.isEmpty())) reason = "OTHER";
        return new Choice(lookups.stream().limit(MAX_LOOKUPS).toList(), List.copyOf(unclear), some ? null : reason,
                some ? List.of() : options);
    }

    /** The call that asks for this, to tell the AI later what was looked up. */
    static FynReplay.Call call(Lookup lookup, List<String> categories, YearMonth from, YearMonth to) {
        Map<String, Object> input = new LinkedHashMap<>();
        if (lookup == Lookup.SPENDING) {
            if (!categories.isEmpty()) input.put("categories", categories);
            input.put("from", from.toString());
            input.put("to", to.toString());
        } else if (lookup == Lookup.BUDGETS && !categories.isEmpty()) {
            input.put("category", categories.get(0));
        }
        return new FynReplay.Call(switch (lookup) {
            case SPENDING -> SPENDING;
            case BUDGETS -> BUDGETS;
            case BALANCE -> BALANCE;
        }, input);
    }

    /** Each name once; a null in the list for any that is not the person's. */
    private static List<String> own(Object named, Function<String, String> ownCategory) {
        List<?> names = named instanceof List<?> list ? list : named == null || named.toString().isBlank() ? List.of() : List.of(named);
        List<String> own = new ArrayList<>();
        for (Object name : names) {
            String found = name instanceof String text ? ownCategory.apply(text) : null;
            if (!own.contains(found)) own.add(found);
        }
        return own;
    }

    private static Map<String, Object> schema(Map<String, Object> properties, List<String> required) {
        return Map.of("type", "object", "properties", properties, "required", required);
    }

    /** In this order every time, so that the request does not change from one start of the server to the next. */
    private static Map<String, Object> ordered(Object... keysAndValues) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i < keysAndValues.length; i += 2) map.put((String) keysAndValues[i], keysAndValues[i + 1]);
        return map;
    }
}
