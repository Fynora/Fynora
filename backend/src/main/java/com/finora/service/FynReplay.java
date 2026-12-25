package com.finora.service;

import com.finora.integrations.anthropic.LlmClient.LlmMessage;
import com.finora.integrations.anthropic.LlmClient.ToolResult;
import com.finora.integrations.anthropic.LlmClient.ToolUse;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.UnaryOperator;

/**
 * What a later question in the same chat tells the AI about an earlier answer ({@code chat_messages.ai_replay}):
 * the lookups, and a fixed sentence, never the figures and never what the AI wrote. The names in it are hidden as it goes
 * out, not as it is kept: the number a name is hidden under is good for one request only.
 */
final class FynReplay {

    /** Said in place of the answer, which can name shops and accounts. */
    static final String ANSWERED = "Answered with the figures.";

    private FynReplay() {}

    record Call(String name, Map<String, Object> input) {}

    static Map<String, Object> of(List<Call> calls, String said) {
        List<Map<String, Object>> kept = calls.stream().map(c -> Map.of("name", (Object) c.name(), "input", c.input())).toList();
        return Map.of("calls", kept, "said", said);
    }

    /** The messages after the question, or none when it was kept in a form this version cannot read. */
    static List<LlmMessage> messages(Map<String, Object> replay, String idPrefix, UnaryOperator<String> hideNames) {
        if (!(replay.get("calls") instanceof List<?> calls) || !(replay.get("said") instanceof String said)) return List.of();
        List<ToolUse> uses = new ArrayList<>();
        for (Object call : calls) {
            if (!(call instanceof Map<?, ?> c) || !(c.get("name") instanceof String name)
                    || !(c.get("input") instanceof Map<?, ?> input)) {
                return List.of();
            }
            Map<String, Object> hidden = new LinkedHashMap<>();
            input.forEach((key, value) -> hidden.put(String.valueOf(key), hide(value, hideNames)));
            uses.add(new ToolUse(idPrefix + "_" + uses.size(), name, hidden));
        }
        if (uses.isEmpty()) return List.of(LlmMessage.assistant(hideNames.apply(said)));
        return List.of(LlmMessage.assistantToolUse(uses),
                LlmMessage.toolResults(uses.stream()
                        .map(u -> new ToolResult(u.id(), "Shown to the user.")).toList()),
                LlmMessage.assistant(hideNames.apply(said)));
    }

    private static Object hide(Object value, UnaryOperator<String> hideNames) {
        if (value instanceof String text) return hideNames.apply(text);
        if (value instanceof List<?> list) return list.stream().map(v -> hide(v, hideNames)).toList();
        return value;
    }
}
